import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { isLiveEnabled } from '@/lib/env-live-enabled';

export const dynamic = 'force-dynamic';

export default function LiveLayout({ children }: { children: ReactNode }) {
  if (!isLiveEnabled()) redirect('/');
  return (
    <>
      {/* 与页面脚本并行准备状态；同源匿名 CORS 仍携带同源会话，原 API 保持 no-store。 */}
      <link rel="preload" href="/api/status" as="fetch" crossOrigin="anonymous" />
      {children}
    </>
  );
}
