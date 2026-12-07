import { afterEach, expect, it, vi } from 'vitest';
import { rankWatchMovies, type WatchMovie } from './watch-cards';
import { watchIssue } from './watch-catalog';
import { GET as shortLink } from '@/app/v/[source]/[id]/route';
import { GET as catalogLink } from '@/app/m/[id]/route';
import { GET as related } from '@/app/api/watch/related/route';

const source = 'env_0';
const film = (id: string, title: string, genre = '犯罪'): WatchMovie => ({ source, id, title, genre, poster: '' });
const defaultSources = JSON.stringify([{ name: '普通源', url: 'https://example.com' }]);
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('ranks real series, director and genre matches and excludes aliases, current movie and unrelated movies', () => {
  const current = { ...film('1','教父'), director: '科波拉' };
  const result = rankWatchMovies(current, [current, film('2','教父 2'), film('3','教父2'), film('4','无关片','动画'), film('5','美国往事'), { ...film('6','对话','惊悚'), director: current.director }]);
  expect(result.map(card => card.title)).toEqual(['教父 2', '对话', '美国往事']);
  expect(result[0].href).toBe('/watch?source=env_0&id=2&index=0');
});

it('uses one current-source query for a franchise, puts the next part first, and filters commentary and unplayable entries', async () => {
  vi.stubEnv('DEFAULT_SOURCES', defaultSources);
  vi.stubEnv('PASSWORD', '');
  const network = vi.spyOn(await import('./fetch-utils'), 'fetchUpstreamJson');
  const entry = (id: number, name: string, category = '剧情片', play = '正片$https://test.example/movie.m3u8') =>
    ({ vod_id: id, vod_name: name, type_name: category, type_id: 26, vod_play_url: play });
  network.mockResolvedValue({list:[entry(3,'教父3'),entry(8,'教父8','电影解说'),entry(4,'教父4','剧情片',''),
    entry(7,'教父之父'),entry(2,'教父2'),entry(1,'教父')]});
  const req = new Request('https://04320.com/api/watch/related?' + new URLSearchParams({id:'1',source,title:'教父',series:'1'}));
  const result = await (await related(req)).json();
  expect(result.map((item: WatchMovie) => item.title)).toEqual(['教父2','教父3']);
  await related(req);
  expect(network).toHaveBeenCalledTimes(1);
  expect(network).toHaveBeenCalledWith('https://example.com/?ac=videolist&wd=%E6%95%99%E7%88%B6', expect.anything());
});

it('only shows companions for members, drops disabled sources and duplicates, links companions to the same issue', async () => {
  vi.stubEnv('DEFAULT_SOURCES', defaultSources);
  const issue = 'd2-20261207';
  const movies = [['1','教父'],['2','第二部'],['3','第二部'],['1','本片另一译名']].map(([id,title]) => ({source_key: source,vod_id: id,title}));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ issue,date:'2026-12-07',movies: [...movies, {source_key:'env_9',vod_id:'4',title:'失效源'}] })));
  expect(await watchIssue(issue,source,'99')).toEqual({ issueDate: null, companions: [] });
  expect(await watchIssue(issue,source,'1')).toEqual({ issueDate: '2026-12-07', companions: [{ title: '第二部', href: '/watch?source=env_0&id=2&index=0&issue='+issue,reason:'',poster:'' }] });
});

it('preserves date only for a single-title issue and treats invalid issue as ordinary traffic', async () => {
  vi.stubEnv('DEFAULT_SOURCES', defaultSources);
  const issue = 'd3-20261207';
  const fetcher = vi.fn().mockResolvedValue(Response.json({issue, date:'2026-12-07', movies: [{source_key: source,vod_id: '1',title:'教父'}]}));
  vi.stubGlobal('fetch', fetcher);
  expect(await watchIssue('invalid',source,'1')).toEqual({issueDate:null,companions:[]});
  expect(fetcher).not.toHaveBeenCalled();
  expect(await watchIssue(issue,source,'1')).toEqual({issueDate:'2026-12-07',companions:[]});
});

it('preserves valid issue only on both short-link redirects', async () => {
  const catalog = await import('./newsletter-catalog');
  vi.spyOn(catalog,'catalogWatchUrl').mockResolvedValue('https://04320.com/watch?source=env_0&id=1&index=0');
  for (const issue of ['d20-20261207','wrong']) {
    const req = new Request('https://04320.com/m/123?issue='+issue+'&unused=x');
    const m = await catalogLink(req, { params: Promise.resolve({id:'123'}) });
    const v = await shortLink(req, { params: Promise.resolve({source, id:'1'}) });
    expect(m.headers.get('location')).toBe(v.headers.get('location'));
    expect(m.headers.get('location')).toBe('https://04320.com/watch?source=env_0&id=1&index=0'+(issue==='wrong'?'':'&issue='+issue));
  }
});
