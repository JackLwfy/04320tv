import { guardRequest } from '@/lib/api-guard';
import { getEnvSources } from '@/lib/env-sources';
import { sourceMovies, watchCatalog } from '@/lib/watch-catalog';
import { rankWatchMovies, sameWatchSeries, seriesSearchTerm, watchIdPattern } from '@/lib/watch-cards';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = guardRequest(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const source = params.get('source') || '';
  const id = params.get('id') || '';
  if (source.length > 100 || !watchIdPattern.test(id)) return Response.json([]);
  const title = (params.get('title') || '').slice(0, 256);
  const genre = (params.get('genre') || '').slice(0, 150);
  const config = getEnvSources().find(item => item.key === source && !item.isAdult);
  if (params.get('series') === '1') {
    const term = seriesSearchTerm(title);
    if (!config || !term) return Response.json([]);
    const candidates = await sourceMovies(config, 'wd', term).catch(() => []);
    return Response.json(rankWatchMovies({ source, id, title, genre, poster: '' },
      candidates.filter(movie => sameWatchSeries(title, movie.title))));
  }
  const catalog = await watchCatalog().catch(() => []);
  const current = catalog.find(movie => movie.source === source && movie.id === id) ||
    { source, id, title, genre, director: (params.get('director') || '').slice(0, 200), poster: '' };
  let cards = rankWatchMovies(current, catalog);
  const typeId = params.get('typeId') || '';
  if (cards.length < 3 && config && /^[1-9]\d{0,6}$/.test(typeId)) {
    const movies = await sourceMovies(config, 't', typeId).catch(() => []);
    // CMS category labels can be region-based; retain the current page's label when ranking that source.
    const fromCategory = rankWatchMovies({ ...current, genre }, movies);
    cards = [...cards, ...fromCategory.filter(card => !cards.some(other => other.title === card.title))];
  }
  return Response.json(cards.slice(0, 10));
}
