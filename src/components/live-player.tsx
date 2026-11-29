'use client';

import { brandPath } from '@/lib/brand';
import { attachPlaybackAnalytics, type PlaybackMetadata } from '@/lib/analytics-playback';

import { useEffect, useRef, useState } from 'react';
import Artplayer from 'artplayer';
import Hls, { type HlsConfig } from 'hls.js';
import { Spinner } from './states';
import { LivePlaybackGuard } from '@/lib/live-playback-guard';

/**
 * 直播播放器：与点播 player-shell 完全独立。
 * - 引擎分发：.m3u8 → hls.js（直播参数）；.flv → mpegts.js（动态加载，按需 ~150KB）；
 *   mp4/webm 等原生容器 → <video> 直接播放；
 * - 无扩展名的地址（如 /channel/xxx?token=...）默认按 HLS 处理，
 *   HLS 直连与代理均失败后**回退原生播放**一次（覆盖"内容是 MP4 却无 .m3u8 后缀"的源）；
 * - 每级直连失败自动切换到 /api/live/stream 代理通道重试一次；
 * - 直播态 UI：无进度条、无倍速、无截图、无连播。
 */

/** 代理地址前缀（新旧形式 /api/live/stream/… 与 /api/live/stream?url=… 的共同前缀，用于防二次代理） */
const STREAM_PROXY_PREFIX = '/api/live/stream';
/** 代理地址（查询串形式：路径里的 %2F 会被 EdgeOne 等网关归一化，查询串不受影响） */
const STREAM_PROXY_BASE = '/api/live/stream?url=';

export function isFlvUrl(url: string): boolean {
  return /\.flv(\?|$)/i.test(url);
}

/** 浏览器原生可播的直链容器（非 HLS/FLV） */
const NATIVE_MEDIA_RE = /\.(mp4|m4v|webm|ogv|ogg|mov)(\?|$)/i;

type Engine = 'hls' | 'flv' | 'native';

function engineOf(url: string): Engine {
  if (isFlvUrl(url)) return 'flv';
  if (NATIVE_MEDIA_RE.test(url)) return 'native';
  return 'hls';
}

function proxyUrl(url: string): string {
  return STREAM_PROXY_BASE + encodeURIComponent(url);
}

interface LivePlayerProps {
  analytics?: PlaybackMetadata;
  /** 上游直播流地址（直连优先，失败自动走代理） */
  url: string;
  title: string;
  /** 上一台/下一台：传入时注册为播放器控制条按钮（全屏内也可操作） */
  onPrevChannel?: () => void;
  onNextChannel?: () => void;
  onFailure?: (url: string, reason: string) => void;
  onStarted?: (url: string) => void;
  /** Built-in streams have been verified direct; custom streams retain proxy fallback. */
  allowProxyFallback?: boolean;
}


export function LivePlayer({ url, title, analytics, onPrevChannel, onNextChannel, onFailure, onStarted, allowProxyFallback = true }: LivePlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const artRef = useRef<any>(null);
  const hlsRef = useRef<Hls | null>(null);
  const analyticsRef = useRef<ReturnType<typeof attachPlaybackAnalytics> | null>(null);
  const metadataRef = useRef(analytics);
  metadataRef.current = analytics;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mpegtsRef = useRef<any>(null);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const [needsInteraction, setNeedsInteraction] = useState(false);
  const [muted, setMuted] = useState(true);
  const mutedRef = useRef(true);
  const callbacksRef = useRef({ onFailure, onStarted });
  callbacksRef.current = { onFailure, onStarted };
  const playRef = useRef<(() => void) | null>(null);
  const [loading, setLoading] = useState(true);
  // 手动重试计数：变化时重建整个播放器实例（比 location.reload() 轻得多）
  const [retryNonce, setRetryNonce] = useState(0);
  // 起播前的品牌占位图（与点播 player-shell 共用品牌加载图），实际开始播放后隐藏
  const [showPoster, setShowPoster] = useState(true);
  // 换台 OSD：切台后短暂显示频道名（键盘换台/控制条换台时的视觉反馈，全屏内同样可见）
  const [osdTitle, setOsdTitle] = useState('');
  const osdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // url 变化即换台：显示频道名 2.5s
  useEffect(() => {
    if (!url) return;
    setOsdTitle(title);
    if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    osdTimerRef.current = setTimeout(() => setOsdTitle(''), 2500);
    return () => {
      if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    };
  }, [url, title]);

  useEffect(() => { if (error) analyticsRef.current?.fail(error.includes('超时') ? 'startup_timeout' : 'live_playback_error'); }, [error]);

  const showHint = (text: string) => {
    setHint(text);
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    hintTimerRef.current = setTimeout(() => setHint(''), 2500);
  };

  useEffect(() => {
    if (!containerRef.current || !url) return;
    setError('');
    setHint('');
    setLoading(true);
    setShowPoster(true);
    setNeedsInteraction(false);

    let playbackStarted = false;
    let disposed = false;
    let destroyed = false;
    let failed = false;
    let blocked = false;
    let userPaused = false;
    const guard = new LivePlaybackGuard(performance.now(), allowProxyFallback ? 15000 : 8000);
    const fail = (message: string) => {
      if (disposed || destroyed || failed) return;
      failed = true;
      setLoading(false);
      setError(message);
      cleanupEngines();
      const video = artRef.current?.video;
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      callbacksRef.current.onFailure?.(url, message);
    };
    const requestPlay = (video: HTMLVideoElement) => {
      if (disposed || destroyed || failed) return;
      userPaused = false;
      void video.play().catch((error: unknown) => {
        if (disposed || destroyed || failed) return;
        if (error instanceof DOMException && error.name === 'NotAllowedError') {
          blocked = true;
          setNeedsInteraction(true);
          setLoading(false);
        }
      });
    };
    /** 原生播放注册的 error 监听清理函数（切台/销毁时调用） */
    let nativeCleanup: (() => void) | null = null;

    const cleanupEngines = () => {
      hlsRef.current?.destroy();
      hlsRef.current = null;
      if (mpegtsRef.current) {
        try { mpegtsRef.current.pause(); } catch { /* 忽略 */ }
        try { mpegtsRef.current.destroy(); } catch { /* 忽略 */ }
        mpegtsRef.current = null;
      }
      if (nativeCleanup) {
        try { nativeCleanup(); } catch { /* 忽略 */ }
        nativeCleanup = null;
      }
    };

    /**
     * 原生播放：mp4/webm 等容器交给 <video> 直接播放。
     * 也作为 HLS 两级都失败后的兜底——覆盖"地址没有 .m3u8 后缀但内容其实是 MP4"的源。
     * 直连失败（CORS/混合内容）时再走一次代理。
     */
    const setupNative = (
      video: HTMLVideoElement,
      mediaUrl: string,
      allowProxyFallback: boolean,
      failMessage?: string
    ) => {
      cleanupEngines();
      const onError = () => {
        video.removeEventListener('error', onError);
        nativeCleanup = null;
        if (disposed || destroyed || failed) return;
        if (allowProxyFallback && !mediaUrl.startsWith(STREAM_PROXY_PREFIX)) {
          showHint('直连失败，改用代理重试...');
          setupNative(video, proxyUrl(url), false, failMessage);
          return;
        }
        fail(failMessage || '该地址不是可播放的直播流（内容可能是文件或错误提示）');
      };
      video.addEventListener('error', onError);
      nativeCleanup = () => video.removeEventListener('error', onError);
      video.src = mediaUrl;
      video.load();
      requestPlay(video);
    };

    /** HLS 直播参数：小缓冲、快速追帧；与点播（大缓冲、进度恢复）刻意区分 */
    const setupHls = (video: HTMLVideoElement, mediaUrl: string, stage: 'direct' | 'proxy') => {
      cleanupEngines();
      let liveNetRetryCount = 0;
      let mediaRecoverCount = 0;
      const hlsConfig: Partial<HlsConfig> = {
        debug: false,
        enableWorker: true,
        liveSyncDurationCount: 3,
        lowLatencyMode: false,
        backBufferLength: 30,
        maxBufferLength: 20,
        maxMaxBufferLength: 40,
        manifestLoadingMaxRetry: 2,
        manifestLoadingRetryDelay: 1000,
        fragLoadingMaxRetry: 4,
        fragLoadingRetryDelay: 800,
      };
      const hls = new Hls(hlsConfig);
      hlsRef.current = hls;
      hls.loadSource(mediaUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, manifestData) => {
        // H.265 检测：大量国内 IPTV 源为 HEVC 编码，Chromium 内核通常无法软解
        const videoCodecs = (manifestData.levels || []).map((l) => l.videoCodec || '').join(',');
        if (/hvc1|hev1|hevc/i.test(videoCodecs)) {
          const support = video.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"');
          if (!support) {
            showHint('该频道为 H.265 编码，当前浏览器可能无法解码，建议用 Edge/Safari');
          }
        }
        requestPlay(video);
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (disposed || destroyed || failed) return;
        const httpCode = data.response?.code;
        const codeHint = httpCode ? `（HTTP ${httpCode}）` : '';
        if (!data.fatal) return;
        // 明确拒绝访问不是格式识别错误，不再用原生播放器重复请求同一地址。
        // 自定义源仍保留既有直连→代理机会；精选源直接交由页面的有界候选兜底。
        if (httpCode === 401 || httpCode === 403) {
          if (!playbackStarted && allowProxyFallback && stage === 'direct') {
            showHint('直连被拒绝，改用代理重试...');
            setupHls(video, proxyUrl(url), 'proxy');
          } else {
            fail(`直播源拒绝访问（HTTP ${httpCode}），请稍后重试或选择其他频道`);
          }
          return;
        }
        // 媒体错误：起播前后统一尝试恢复，次数受限防止无限 recover 循环
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          if (mediaRecoverCount < 2) {
            mediaRecoverCount++;
            hls.recoverMediaError();
            return;
          }
          fail('直播流解码失败，可能该频道编码不受当前浏览器支持，请尝试其他频道');
          return;
        }
        if (!playbackStarted) {
          if (
            allowProxyFallback && stage === 'direct' &&
            !mediaUrl.startsWith(STREAM_PROXY_PREFIX) &&
            (data.details === 'manifestLoadError' || data.type === Hls.ErrorTypes.NETWORK_ERROR)
          ) {
            showHint('直连失败，改用代理重试...');
            // 直播 manifest 重写需要本站前缀，交给代理通道
            setupHls(video, proxyUrl(url), 'proxy');
            return;
          }
          // HLS 直连与代理均失败：可能是"无 .m3u8 后缀但内容是 MP4"的源，回退原生播放
          showHint('HLS 解析失败，尝试原生播放...');
          setupNative(video, url, allowProxyFallback, `直播流加载失败${codeHint}，可能该频道已失效，请尝试其他频道`);
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // 播放中网络抖动：尝试恢复拉流；连续失败达到阈值则报错退出
          liveNetRetryCount++;
          if (liveNetRetryCount > 5) {
            fail(`直播流中断${codeHint}，该源可能已失效，请尝试其他频道`);
            return;
          }
          hls.startLoad();
        }
      });
    };

    const setupFlv = async (
      video: HTMLVideoElement,
      mediaUrl: string,
      allowProxyFallback: boolean
    ) => {
      cleanupEngines();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let Mpegts: any;
      try {
        Mpegts = (await import('mpegts.js')).default;
      } catch {
        fail('FLV 播放模块加载失败，请检查网络后重试');
        return;
      }
      if (disposed || destroyed || failed) return;
      if (!Mpegts.getFeatureList().mseLivePlayback) {
        fail('当前浏览器不支持 FLV 直播播放');
        return;
      }
      const player = Mpegts.createPlayer(
        {
          type: 'flv',
          isLive: true,
          url: mediaUrl,
        },
        {
          enableWorker: false,
          enableStashBuffer: false,
          stashInitialSize: 128,
          liveBufferLatencyChasing: true,
          lazyLoad: false,
        }
      );
      mpegtsRef.current = player;
      player.attachMediaElement(video);
      player.load();
      player.on(Mpegts.Events.ERROR, (errType: string) => {
        if (disposed || destroyed || failed) return;
        if (!playbackStarted && allowProxyFallback && !mediaUrl.startsWith(STREAM_PROXY_PREFIX)) {
          showHint('直连失败，改用代理重试...');
          void setupFlv(video, proxyUrl(url), false);
          return;
        }
        fail(`直播流加载失败（${errType}），请尝试其他频道`);
      });
      requestPlay(video);
    };

    const engine = engineOf(url);
    // 上一台/下一台：注册到播放器控制条（普通态与全屏均可见），未传不显示
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const controls: any[] = [];
    const channelBtnSvg = (path: string) =>
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px"><path d="${path}"/></svg>`;
    if (onPrevChannel) {
      controls.push({
        name: 'prev-channel',
        position: 'left',
        index: 0,
        html: channelBtnSvg('M11 19l-7-7 7-7m8 14l-7-7 7-7'),
        tooltip: '上一台',
        click: () => onPrevChannel(),
      });
    }
    if (onNextChannel) {
      controls.push({
        name: 'next-channel',
        position: 'left',
        index: 1,
        html: channelBtnSvg('M13 5l7 7-7 7M5 5l7 7-7 7'),
        tooltip: '下一台',
        click: () => onNextChannel(),
      });
    }
    const art = new Artplayer({
      container: containerRef.current,
      url,
      // 原生容器统一用 'mp4'（仅用于选择处理函数，实际容器由浏览器嗅探）
      type: engine === 'flv' ? 'flv' : engine === 'native' ? 'mp4' : 'm3u8',
      volume: 0.9,
      autoplay: true,
      muted: mutedRef.current,
      // —— 直播态：关闭点播专属能力 ——
      pip: true,
      screenshot: false,
      setting: false,
      playbackRate: false,
      aspectRatio: false,
      fullscreen: true,
      fullscreenWeb: true,
      miniProgressBar: false,
      hotkey: false,
      mutex: true,
      backdrop: true,
      playsInline: true,
      airplay: true,
      theme: '#2563eb',
      controls,
      lang: navigator.language.toLowerCase().startsWith('zh') ? 'zh-cn' : 'en',
      moreVideoAttr: { playsInline: true, muted: mutedRef.current },
      customType: {
        m3u8: (video: HTMLVideoElement) => {
          setupHls(video, url, 'direct');
        },
        flv: (video: HTMLVideoElement) => {
          void setupFlv(video, url, allowProxyFallback);
        },
        mp4: (video: HTMLVideoElement) => {
          setupNative(video, url, allowProxyFallback);
        },
      },
    });
    // Live engines and our watchdog own bounded recovery. ArtPlayer's built-in
    // video:error reconnect otherwise reloads a stream after we have stopped it.
    art.off('video:error');
    artRef.current = art;
    art.video.muted = mutedRef.current;
    playRef.current = () => {
      blocked = false;
      setNeedsInteraction(false);
      if (art.video.paused) setLoading(true);
      requestPlay(art.video);
    };
    const tracker = metadataRef.current ? attachPlaybackAnalytics(art.video, metadataRef.current) : null;
    analyticsRef.current = tracker;
    art.on('video:loadedmetadata', () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (art as any).title = title;
      } catch { /* 忽略 */ }
    });
    art.on('video:playing', () => {
      if (disposed || failed) return;
      if (!playbackStarted) callbacksRef.current.onStarted?.(url);
      playbackStarted = true;
      blocked = false;
      userPaused = false;
      setNeedsInteraction(false);
      setLoading(false);
      setShowPoster(false);
      setError('');
    });
    art.on('video:volumechange', () => {
      mutedRef.current = art.video.muted;
      setMuted(art.video.muted);
    });
    art.on('video:play', () => { userPaused = false; });
    art.on('video:pause', () => {
      if (!art.video.ended && !failed) userPaused = true;
    });
    art.on('video:ended', () => fail('直播已中断，请重新加载或选择其他频道'));
    art.on('video:error', () => {
      // mpegts 走自身 ERROR 事件；这里兜底其它未知错误
      if (!mpegtsRef.current && !hlsRef.current && !nativeCleanup) fail('视频播放失败，请重新加载或选择其他频道');
    });
    art.on('ready', () => {
      // 直播隐藏进度条（ArtPlayer 无原生 isLive 开关）
      try {
        const progress = art.controls?.progress as HTMLElement | undefined;
        if (progress) progress.style.display = 'none';
      } catch { /* 忽略 */ }
    });

    // A rejected autoplay or an intentional pause is not a failed stream.
    const watchTimer = setInterval(() => {
      if (disposed || failed) return;
      const video = art.video;
      const action = guard.tick({
        time: video.currentTime,
        paused: userPaused || (playbackStarted && video.paused),
        hidden: document.hidden,
        blocked,
      }, performance.now());
      if (action === 'recover') {
        showHint('连接中断，正在重试…');
        if (hlsRef.current) hlsRef.current.startLoad(-1);
        else if (mpegtsRef.current) {
          mpegtsRef.current.unload();
          mpegtsRef.current.load();
        } else video.load();
        requestPlay(video);
      } else if (action === 'fail') {
        fail(playbackStarted ? '直播持续卡顿，请重新加载或选择其他频道' : '频道加载超时，请重新加载或选择其他频道');
      }
    }, 500);
    const resetVisibilityBudget = () => {
      guard.tick({ time: art.video.currentTime, paused: true, hidden: true, blocked }, performance.now());
    };
    document.addEventListener('visibilitychange', resetVisibilityBudget);
    requestPlay(art.video);

    return () => {
      disposed = true;
      clearInterval(watchTimer);
      document.removeEventListener('visibilitychange', resetVisibilityBudget);
      playRef.current = null;
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      cleanupEngines();
      tracker?.dispose();
      analyticsRef.current = null;
      art.destroy();
      artRef.current = null;
      destroyed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, retryNonce, onPrevChannel, onNextChannel, allowProxyFallback]);

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="relative z-0 w-full h-full" />
      {/* 起播前的品牌占位图 */}
      {showPoster && !error && (
        <div
          className="absolute inset-0 bg-black pointer-events-none"
          style={{
            backgroundImage: `url(${brandPath}/poster.svg)`,
            backgroundSize: 'contain',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
          }}
        />
      )}
      {/* LIVE 呼吸标识 */}
      {!error && (
        <div className="absolute top-3 right-3 flex items-center gap-1.5 bg-black/60 px-2 py-1 rounded-full pointer-events-none">
          <span className="live-dot" />
          <span className="text-[10px] font-semibold text-white tracking-wider">LIVE</span>
        </div>
      )}
      {/* 换台 OSD：频道名（全屏内同样可见） */}
      {osdTitle && !error && (
        <div className="absolute top-3 left-3 flex items-center max-w-[70%] bg-black/60 px-3 py-1.5 rounded-full pointer-events-none animate-fade-in">
          <span className="text-sm font-medium text-white truncate">{osdTitle}</span>
        </div>
      )}
      {loading && !error && !needsInteraction && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/40 pointer-events-none">
          <Spinner size="lg" tone="onDark" />
        </div>
      )}
      {needsInteraction && !error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60">
          <p className="text-white text-sm">点击播放，开始观看直播</p>
          <button className="btn-primary" onClick={() => playRef.current?.()}>播放直播</button>
        </div>
      )}
      {muted && !loading && !error && !needsInteraction && (
        <button
          className="absolute bottom-14 right-3 rounded-full bg-black/75 px-4 py-2 text-sm text-white border border-white/30"
          onClick={() => {
            const video = artRef.current?.video as HTMLVideoElement | undefined;
            if (!video) return;
            video.muted = false;
            mutedRef.current = false;
            setMuted(false);
            playRef.current?.();
          }}
        >开启声音</button>
      )}
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80">
          <p className="text-danger text-sm px-4 text-center">{error}</p>
          <button
            className="btn-ghost text-xs !bg-white/10 !text-white !border-white/20"
            onClick={() => {
              // 重建播放器实例即可，无需整页刷新
              setError('');
              setHint('');
              setRetryNonce((n) => n + 1);
            }}
          >
            重新加载
          </button>
        </div>
      )}
      {hint && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-black/70 text-white text-sm px-3 py-1.5 rounded-full pointer-events-none animate-fade-in">
          {hint}
        </div>
      )}
    </div>
  );
}
