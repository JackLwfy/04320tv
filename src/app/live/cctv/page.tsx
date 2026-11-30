'use client';

import Link from 'next/link';
import { Header } from '@/components/header';
import { useAuth } from '@/components/auth';

const names = [
  '综合', '财经', '综艺', '中文国际（亚洲）', '体育', '电影', '国防军事',
  '电视剧', '纪录', '科教', '戏曲', '社会与法', '新闻', '少儿',
  '音乐', '奥林匹克', '农业农村',
];

const channels = names.map((name, index) => {
  const number = index + 1;
  const slug = number === 9 ? 'cctvjilu' : number === 14 ? 'cctvchild' : `cctv${number}`;
  return { number, name, url: `https://tv.cctv.com/live/${slug}/` };
});

export default function CctvOfficialPage() {
  const { verified } = useAuth();

  return (
    <div className="min-h-screen flex flex-col">
      <Header showSearch />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        {!verified ? (
          <p className="py-16 text-center text-sm text-faint">等待访问验证...</p>
        ) : (
          <>
            <Link href="/live" className="text-sm text-muted hover:text-content focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">← 返回直播</Link>
            <div className="mt-6 mb-6">
              <p className="text-sm font-medium text-accent">央视网 · 官方直播</p>
              <h1 className="mt-2 text-2xl font-semibold text-content sm:text-3xl">CCTV-1 至 CCTV-17</h1>
              <p className="mt-2 text-sm text-muted">选择频道后在央视网打开官方直播页面。播放体验和节目可用性由央视网提供。</p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {channels.map(channel => (
                <a key={channel.number} href={channel.url} target="_blank" rel="noopener noreferrer"
                  aria-label={`在央视网观看 CCTV-${channel.number} ${channel.name}（新窗口）`}
                  className="group flex min-h-24 flex-col justify-between rounded-xl border border-line bg-surface-raised p-4 transition-colors hover:border-accent/50 hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                  <span className="text-base font-semibold text-content">CCTV-{channel.number}</span>
                  <span className="flex items-end justify-between gap-2 text-sm text-muted">
                    <span>{channel.name}</span><span aria-hidden="true" className="text-accent">↗</span>
                  </span>
                </a>
              ))}
            </div>
            <p className="mt-6 text-xs text-faint">官方频道入口：<a href="https://tv.cctv.com/live/" target="_blank" rel="noopener noreferrer" className="underline hover:text-content">央视网直播大全</a></p>
          </>
        )}
      </main>
    </div>
  );
}
