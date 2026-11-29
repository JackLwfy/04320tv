'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { buildImageCandidates, compactPosterUrl } from '@/lib/utils';

interface SmartImageProps {
  /** 原始图片地址（未经代理加工，降级链由本组件按加载方式生成） */
  url?: string;
  mode: 'direct' | 'proxy' | 'custom';
  customProxy?: string;
  alt: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  fetchPriority?: 'high' | 'low' | 'auto';
  /** 仅海报网格启用；手机双列选用原生小图，详情等位置保留原图。 */
  compactOnMobile?: boolean;
  /** 候选链耗尽后回调，调用方切换占位图等兜底 UI */
  onExhausted?: () => void;
}

/**
 * 每次换图同步重置候选状态，避免旧图片的失败事件跳过新图的首选地址。
 */
export function SmartImage(props: SmartImageProps) {
  return <ImageWithFallback key={JSON.stringify([props.url, props.mode, props.customProxy, props.compactOnMobile])} {...props} />;
}

const IMAGE_ATTEMPT_TIMEOUT_MS = 8000;

function ImageWithFallback({
  url,
  mode,
  customProxy = '',
  alt,
  className,
  loading = 'lazy',
  fetchPriority,
  compactOnMobile = false,
  onExhausted,
}: SmartImageProps) {
  const candidates = buildImageCandidates(url, mode, customProxy);
  const smallUrl = compactOnMobile && mode !== 'custom' ? compactPosterUrl(url) : undefined;
  const smallCandidates = smallUrl ? buildImageCandidates(smallUrl, mode, customProxy) : [];
  const [idx, setIdx] = useState(0);
  const [nearViewport, setNearViewport] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  const exhausted = useRef(false);
  const src = candidates[idx];
  const fail = useCallback(() => setIdx(current => current === idx ? current + 1 : current), [idx]);

  // 懒加载图片进入视口附近才开始计时，不让屏幕外尚未请求的海报提前耗尽候选。
  useEffect(() => {
    const img = ref.current;
    if (!img || nearViewport || loading === 'eager') return;
    if (!('IntersectionObserver' in window)) { setNearViewport(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: '300px' });
    observer.observe(img);
    return () => observer.disconnect();
  }, [src, nearViewport, loading]);

  useEffect(() => {
    const img = ref.current;
    if (!img || !src || (!nearViewport && loading !== 'eager') || candidates.length < 2) return;
    if (img.complete && img.naturalWidth > 0) return;
    const timer = window.setTimeout(fail, IMAGE_ATTEMPT_TIMEOUT_MS);
    const loaded = () => window.clearTimeout(timer);
    img.addEventListener('load', loaded);
    return () => { window.clearTimeout(timer); img.removeEventListener('load', loaded); };
  }, [src, idx, nearViewport, loading, candidates.length, fail]);

  useEffect(() => {
    if (idx >= candidates.length && !exhausted.current) {
      exhausted.current = true;
      onExhausted?.();
    }
  }, [idx, candidates.length, onExhausted]);

  if (!src) return null;
  // 整组切换，避免只移除 img 时旧 picture 短暂退回桌面大图，产生额外请求。
  return (
    <picture key={src} className="contents">
      {smallCandidates[idx] && <source media="(max-width: 480px)" srcSet={smallCandidates[idx]} />}
      <img
        ref={ref}
        src={src}
        alt={alt}
        className={className}
        loading={loading}
        fetchPriority={fetchPriority}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={fail}
      />
    </picture>
  );
}
