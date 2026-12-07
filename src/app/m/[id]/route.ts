import { catalogWatchUrl } from '@/lib/newsletter-catalog';
import { preserveWatchIssue } from '@/lib/watch-cards';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  try {
    const url = await catalogWatchUrl((await context.params).id);
    return url ? new Response(null, { status: 302, headers: { ...headers, Location: preserveWatchIssue(req.url, new URL(url)).href } }) : new Response('无效的观影链接', { status: 404, headers });
  } catch { return new Response('暂时无法打开观影链接', { status: 503, headers }); }
}
