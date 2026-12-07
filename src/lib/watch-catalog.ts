import type { RowDataPacket } from 'mysql2/promise';
import { analyticsConfigured, analyticsPool } from './analytics-db';
import { getCache, setCache, fetchUpstreamJson } from './fetch-utils';
import { cmsRequestHeaders, extractEpisodesFromPlayUrl, isAdultContent, normalizeTitle } from './cms-parser';
import { getEnvSources } from './env-sources';
import { issuePattern, watchCard, watchIdPattern, sameWatchSeries, type WatchMovie } from './watch-cards';
import type { SourceConfig } from './types';

let catalogPending: Promise<WatchMovie[]> | undefined;

/** Cache only the small public metadata projection of already linked, ready titles. */
export async function watchCatalog(): Promise<WatchMovie[]> {
  if (!analyticsConfigured()) return [];
  const key = 'watch-linked-catalog';
  const cached = getCache<WatchMovie[]>(key);
  if (cached) return cached;
  if (!catalogPending) {
    catalogPending = analyticsPool().execute<RowDataPacket[]>({
      sql: `SELECT m.douban_id,m.title,m.poster,m.type,m.year,m.director,m.actors,l.source_key,l.vod_id
            FROM newsletter_movie_links l JOIN newsletter_movies m USING(douban_id)
            WHERE m.metadata_status='ready' ORDER BY m.sort_rank`, timeout: 3000,
    }).then(([rows]) => {
      const sources = new Set(getEnvSources().filter(source => !source.isAdult).map(source => source.key));
      const movies = rows.filter(row => sources.has(row.source_key) && watchIdPattern.test(row.vod_id) && row.title && !isAdultContent(row.type)).map(row => ({
        source: row.source_key, id: row.vod_id, doubanId: row.douban_id, title: row.title,
        poster: row.poster || '', genre: row.type || '', director: row.director || '', actors: row.actors || '', year: row.year || '',
      }));
      setCache(key, movies, 300_000);
      return movies;
    }).finally(() => { catalogPending = undefined; });
  }
  return catalogPending;
}

const field = (value: unknown) => typeof value === 'string' ? value.trim() : '';

export async function sourceMovies(source: SourceConfig, fieldName: 't' | 'wd', term: string): Promise<WatchMovie[]> {
  const key = ['watch-movies', source.url, fieldName, term].join(':');
  const cached = getCache<WatchMovie[]>(key);
  if (cached) return cached;
  const url = new URL(source.url);
  url.searchParams.set('ac', 'videolist');
  url.searchParams.set(fieldName, term);
  const data = await fetchUpstreamJson<{list?: Record<string, unknown>[]}>(url.href, { timeoutMs: 5000, headers: cmsRequestHeaders() });
  const movies = (Array.isArray(data.list) ? data.list : []).flatMap(row => {
    const id = String(row.vod_id ?? '');
    const title = field(row.vod_name), genre = field(row.type_name);
    if (!watchIdPattern.test(id) || !title || (fieldName === 't' && String(row.type_id) !== term) ||
        (fieldName === 'wd' && normalizeTitle(term) !== normalizeTitle(title) && !sameWatchSeries(term, title)) ||
        isAdultContent(genre) || /解说|预告|花絮/.test(genre) ||
        !extractEpisodesFromPlayUrl(field(row.vod_play_url)).length) return [];
    const poster = field(row.vod_pic);
    return [{ source: source.key, id, title, poster: /^https?:\/\//i.test(poster) ? poster : '', genre,
      director: field(row.vod_director), actors: field(row.vod_actor), year: field(row.vod_year) }];
  });
  setCache(key, movies, 900_000);
  return movies;
}

interface IssueMovie { source_key?: string; vod_id?: string; douban_id?: string; title?: string; poster?: string }
interface IssueFeed { issue: string; date: string; movies: IssueMovie[] }

export async function watchIssue(issue: string, source: string, id: string) {
  const empty = { issueDate: null, companions: [] };
  if (!issuePattern.test(issue)) return empty;
  const key = 'watch-issue:' + issue;
  let feed = getCache<IssueFeed>(key);
  if (!feed) {
    // Fixed, first-party public metadata endpoint. No subscriber or signed URL travels here.
    const res = await fetch('https://ip6.04320.com/public/newsletter_issue.php?issue=' + issue, {
      signal: AbortSignal.timeout(8000), redirect: 'error', cache: 'no-store',
    });
    if (res.status === 404) return empty;
    if (!res.ok) throw new Error('日报暂时无法读取');
    const payload = await res.json() as IssueFeed;
    if (payload.issue !== issue || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date) ||
        payload.date.replaceAll('-', '') !== issue.split('-')[1] || !Array.isArray(payload.movies)) return empty;
    feed = payload;
    setCache(key, feed, 300_000);
  }
  const sources = new Set(getEnvSources().filter(s => !s.isAdult).map(s => s.key));
  // /m links resolve against today's catalog. Keep the issue's original film identity even after a source remap.
  const catalog = feed.movies.some(row => row?.douban_id)
    ? await watchCatalog().catch(() => []) : [];
  const movies = feed.movies.flatMap(row => {
    if (!row) return [];
    const mapped = catalog.find(m => m.doubanId === row.douban_id);
    const movieSource = mapped?.source || field(row.source_key);
    const movieId = mapped?.id || field(row.vod_id);
    const title = field(row.title) || mapped?.title;
    if (!movieSource || !sources.has(movieSource) || !movieId || !watchIdPattern.test(movieId) || !title) return [];
    const poster = field(row.poster);
    return [{ source: movieSource, id: movieId, snapshotSource: row.source_key, snapshotId: row.vod_id,
      title, poster: /^https?:\/\//i.test(poster) ? poster : mapped?.poster || '' }];
  });
  const member = movies.find(m => m.source === source && m.id === id || m.snapshotSource === source && m.snapshotId === id);
  if (!member) return empty;
  const seen = new Set([normalizeTitle(member.title)]);
  const seenIds = new Set([member.source + ':' + member.id]);
  const companions = movies.flatMap(movie => {
    const title = normalizeTitle(movie.title), movieKey = movie.source + ':' + movie.id;
    if (seen.has(title) || seenIds.has(movieKey)) return [];
    seen.add(title);
    seenIds.add(movieKey);
    return [watchCard(movie, '', issue)];
  });
  return { issueDate: feed.date, companions };
}
