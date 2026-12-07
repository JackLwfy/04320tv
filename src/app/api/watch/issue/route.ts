import { guardRequest } from '@/lib/api-guard';
import { watchIssue } from '@/lib/watch-catalog';
import { issuePattern, watchIdPattern, watchSourcePattern } from '@/lib/watch-cards';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const denied = guardRequest(req);
  if (denied) return denied;
  const params = new URL(req.url).searchParams;
  const issue = params.get('issue') || '', source = params.get('source') || '', id = params.get('id') || '';
  const empty = { issueDate: null, companions: [] };
  if (!issuePattern.test(issue) || !watchSourcePattern.test(source) || !watchIdPattern.test(id)) return Response.json(empty);
  try {
    return Response.json(await watchIssue(issue, source, id), { headers: { 'Cache-Control': 'private, no-cache' } });
  } catch {
    return Response.json({ error: '日报暂时无法读取' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
