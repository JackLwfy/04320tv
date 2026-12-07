import { normalizeTitle } from './cms-parser';

export interface WatchCard {
  title: string;
  href: string;
  poster: string;
  reason: string;
}

export interface WatchMovie {
  title: string;
  source: string;
  id: string;
  poster: string;
  genre?: string;
  director?: string;
  actors?: string;
  year?: string;
  doubanId?: string;
}

export const watchSourcePattern = /^env_[0-9]{1,6}$/;
export const watchIdPattern = /^[A-Za-z0-9_-]{1,100}$/;
export const issuePattern = /^d[1-9][0-9]{0,9}-[0-9]{8}$/;

export function preserveWatchIssue(requestUrl: string, target: URL) {
  const issue = new URL(requestUrl).searchParams.get('issue');
  if (issue && issuePattern.test(issue)) target.searchParams.set('issue', issue);
  return target;
}

export function watchCard(movie: WatchMovie, reason: string, issue?: string): WatchCard {
  const params = new URLSearchParams({ source: movie.source, id: movie.id, index: '0' });
  if (issue) params.set('issue', issue);
  return { title: movie.title, poster: movie.poster, reason, href: '/watch?' + params };
}

function words(value = '') {
  return value.split(/[、,，\/|;；]+/).map(word => word.trim().replace(/片$/, '')).filter(word => word && !['未知', '其他', '暂无', '电影', '电视剧'].includes(word));
}

function seriesPart(title: string) {
  const head = title.split(/[:：]/)[0].trim();
  const part = /\d{4}$/.test(head) ? null : /(?:第?([1-9]\d?|[一二三四五六七八九十])[部季]?|\s+(II|III|IV|V))$/i.exec(head);
  const word = part?.[1] || part?.[2]?.toUpperCase() || '';
  const names: Record<string, number> = { 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, II: 2, III: 3, IV: 4, V: 5 };
  return { stem: part ? head.slice(0, part.index).trim() : head, number: Number(word) || names[word] || 1 };
}

export function seriesSearchTerm(title: string) {
  const { stem } = seriesPart(title);
  return stem.length >= 2 && stem.length <= 40 ? stem : '';
}

export function sameWatchSeries(first: string, second: string) {
  const a = seriesPart(first), b = seriesPart(second);
  return a.number !== b.number && normalizeTitle(a.stem).length >= 2 && normalizeTitle(a.stem) === normalizeTitle(b.stem);
}

export function rankWatchMovies(current: WatchMovie, candidates: WatchMovie[]) {
  const currentName = normalizeTitle(current.title);
  const genres = words(current.genre);
  const directors = words(current.director);
  const actors = words(current.actors);
  const ranked = candidates.flatMap(movie => {
    const name = normalizeTitle(movie.title);
    if (!name || name === currentName || movie.source === current.source && movie.id === current.id) return [];
    const isSeries = sameWatchSeries(current.title, movie.title);
    const director = words(movie.director).find(person => directors.includes(person));
    const actor = words(movie.actors).find(person => actors.includes(person));
    const common = words(movie.genre).filter(genre => genres.includes(genre));
    const distance = seriesPart(movie.title).number - seriesPart(current.title).number;
    const seriesScore = isSeries ? 200 + (distance > 0 ? 50 : 0) - Math.min(40, Math.abs(distance)) : 0;
    const score = seriesScore + (director ? 25 : 0) + (actor ? 6 : 0) + common.length * 4;
    const reason = isSeries ? '同系列' : director ? '同导演 · ' + director : actor ? '同演员 · ' + actor : '同类型 · ' + common.join(' / ');
    return score ? [{ movie, score, reason }] : [];
  }).sort((a,b) => b.score - a.score);
  const seen = new Set<string>();
  return ranked.filter(({ movie }) => {
    const key = normalizeTitle(movie.title);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 10).map(({ movie, reason }) => watchCard(movie, reason));
}
