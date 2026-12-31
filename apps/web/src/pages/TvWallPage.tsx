import type { FeedWindow, TvTopLimit } from '@group-trend-radar/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type RankedPostItem, type ScopeProgressInfo } from '../lib/api.js';
import { formatEtaVi, formatMetric, formatRelativeAgeVi, formatVnTime } from '../lib/format.js';
import { VI } from '../vi.js';

const TV_TOKEN_STORAGE_KEY = 'gtr_tv_token';
const TV_THEME_STORAGE_KEY = 'gtr_tv_theme';
const REFRESH_INTERVAL_MS = 60 * 1000; // 60 seconds so newly scanned progress & Settings updates appear live
const PIXEL_SHIFT_INTERVAL_MS = 2 * 60 * 1000; // subtle burn-in protection every 2 minutes
const DAILY_RELOAD_MS = 24 * 60 * 60 * 1000;
const PIXEL_SHIFTS: ReadonlyArray<[number, number]> = [
  [0, 0],
  [2, 0],
  [2, 2],
  [0, 2],
  [-2, 2],
  [-2, 0],
  [-2, -2],
  [0, -2],
];

type TvTheme = 'dark' | 'light';
const TOP_LIMIT_OPTIONS: ReadonlyArray<TvTopLimit> = [20, 30, 50];
const WINDOW_OPTIONS: ReadonlyArray<FeedWindow> = ['24h', '3d', '7d', '14d', '30d'];

function getInitialTvToken(): string {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('token')?.trim();
  if (fromUrl) {
    try {
      window.localStorage.setItem(TV_TOKEN_STORAGE_KEY, fromUrl);
    } catch {
      // ignore storage failure
    }
    return fromUrl;
  }
  try {
    return window.localStorage.getItem(TV_TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function getInitialTvTheme(): TvTheme {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('theme')?.trim().toLowerCase();
  if (fromUrl === 'light' || fromUrl === 'dark') {
    try {
      window.localStorage.setItem(TV_THEME_STORAGE_KEY, fromUrl);
    } catch {
      // ignore
    }
    return fromUrl;
  }
  try {
    const saved = window.localStorage.getItem(TV_THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'dark';
}

function getUrlTopLimitOverride(): TvTopLimit | null {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = Number(params.get('limit'));
  if (fromUrl === 10 || fromUrl === 20 || fromUrl === 30 || fromUrl === 50) {
    return fromUrl;
  }
  return null;
}

function getUrlWindowOverride(): FeedWindow | null {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('window')?.trim() as FeedWindow | undefined;
  if (fromUrl && WINDOW_OPTIONS.includes(fromUrl)) {
    return fromUrl;
  }
  return null;
}

export function TvWallPage() {
  const [tvToken, setTvToken] = useState<string>(() => getInitialTvToken());
  const [theme, setTheme] = useState<TvTheme>(() => getInitialTvTheme());

  // By default (null override), TV follows whatever Admin saved in Settings (topLimit & window).
  // Clicking Top 20/30/50 or Window on the TV sets a live override for this TV view.
  const [overrideTopLimit, setOverrideTopLimit] = useState<TvTopLimit | null>(() =>
    getUrlTopLimitOverride(),
  );
  const [overrideWindow, setOverrideWindow] = useState<FeedWindow | null>(() =>
    getUrlWindowOverride(),
  );

  const [topLimit, setTopLimit] = useState<TvTopLimit>(() => getUrlTopLimitOverride() ?? 20);
  const [windowKey, setWindowKey] = useState<FeedWindow>(() => getUrlWindowOverride() ?? '30d');
  const [posts, setPosts] = useState<RankedPostItem[]>([]);
  const [progress, setProgress] = useState<ScopeProgressInfo | null>(null);
  const [intervalSeconds, setIntervalSeconds] = useState(20);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [offlineError, setOfflineError] = useState(false);
  const [shiftIdx, setShiftIdx] = useState(0);

  const activePostIdRef = useRef<string | null>(null);
  const elapsedMsRef = useRef<number>(0);

  const rankedPosts = posts.slice(0, topLimit);
  const currentPost = rankedPosts[activeIndex] ?? rankedPosts[0] ?? null;
  const isDark = theme === 'dark';

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: TvTheme = prev === 'dark' ? 'light' : 'dark';
      try {
        window.localStorage.setItem(TV_THEME_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleSelectTopLimit = (limit: TvTopLimit) => {
    setOverrideTopLimit(limit);
    setTopLimit(limit);
  };

  const handleSelectWindow = (nextWindow: FeedWindow) => {
    setOverrideWindow(nextWindow);
    setWindowKey(nextWindow);
  };

  useEffect(() => {
    activePostIdRef.current = currentPost?.fbPostId ?? null;
  }, [currentPost?.fbPostId]);

  const fetchFeed = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await api.getTvFeed(tvToken || undefined, {
          limit: overrideTopLimit ?? undefined,
          window: overrideWindow ?? undefined,
          signal,
        });
        const effectiveLimit = (res.topLimit ?? overrideTopLimit ?? 20) as TvTopLimit;
        const effectiveWindow = (res.window ?? overrideWindow ?? '30d') as FeedWindow;
        setTopLimit(effectiveLimit);
        setWindowKey(effectiveWindow);

        const nextPosts = res.posts.slice(0, effectiveLimit);
        setPosts(nextPosts);
        setIntervalSeconds(Math.min(120, Math.max(5, res.intervalSeconds || 20)));
        setLastUpdated(res.updatedAt);
        if (res.progress) {
          setProgress(res.progress);
        }
        setOfflineError(false);

        setActiveIndex((prevIdx) => {
          if (nextPosts.length === 0) return 0;
          const prevId = activePostIdRef.current;
          if (prevId) {
            const found = nextPosts.findIndex((p) => p.fbPostId === prevId);
            if (found >= 0) return found;
          }
          return prevIdx % nextPosts.length;
        });
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        // If a stale/revoked TV token was saved in localStorage, drop it and fall back cleanly to public TV feed
        if (tvToken && err instanceof Error && /401|token/i.test(err.message)) {
          try {
            window.localStorage.removeItem(TV_TOKEN_STORAGE_KEY);
          } catch {
            // ignore
          }
          setTvToken('');
          return;
        }
        setOfflineError(true);
      }
    },
    [tvToken, overrideTopLimit, overrideWindow],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchFeed(controller.signal);

    const refreshId = window.setInterval(() => {
      void fetchFeed();
    }, REFRESH_INTERVAL_MS);

    return () => {
      controller.abort();
      window.clearInterval(refreshId);
    };
  }, [fetchFeed]);

  useEffect(() => {
    if (paused || rankedPosts.length <= 1) {
      return;
    }

    const totalMs = intervalSeconds * 1000;
    const tickMs = 200;

    const timerId = window.setInterval(() => {
      elapsedMsRef.current += tickMs;
      if (elapsedMsRef.current >= totalMs) {
        elapsedMsRef.current = 0;
        setProgressPct(0);
        setActiveIndex((prev) => (prev + 1) % rankedPosts.length);
      } else {
        setProgressPct(Math.min(100, (elapsedMsRef.current / totalMs) * 100));
      }
    }, tickMs);

    return () => window.clearInterval(timerId);
  }, [paused, intervalSeconds, rankedPosts.length]);

  const navigate = useCallback(
    (delta: number) => {
      if (rankedPosts.length === 0) return;
      elapsedMsRef.current = 0;
      setProgressPct(0);
      setActiveIndex((prev) => (prev + delta + rankedPosts.length) % rankedPosts.length);
    },
    [rankedPosts.length],
  );

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => undefined);
    } else {
      void document.exitFullscreen?.().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        navigate(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        navigate(-1);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        toggleTheme();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, toggleFullscreen, toggleTheme]);

  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null;

    const acquire = async () => {
      try {
        if ('wakeLock' in navigator && navigator.wakeLock) {
          sentinel = await navigator.wakeLock.request('screen');
        }
      } catch {
        // Wake Lock unavailable
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void acquire();
      }
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void sentinel?.release().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    const shiftTimer = window.setInterval(() => {
      setShiftIdx((i) => (i + 1) % PIXEL_SHIFTS.length);
    }, PIXEL_SHIFT_INTERVAL_MS);

    const reloadTimer = window.setTimeout(() => {
      window.location.reload();
    }, DAILY_RELOAD_MS);

    return () => {
      window.clearInterval(shiftTimer);
      window.clearTimeout(reloadTimer);
    };
  }, []);

  const rootThemeClass = isDark ? 'tv-wall-dark' : 'tv-wall-light';
  const [shiftX, shiftY] = PIXEL_SHIFTS[shiftIdx] ?? [0, 0];
  const monitoredGroups = progress?.groups ?? [];
  const shouldLoopGroups = monitoredGroups.length > 2;
  const groupsMarqueeDurationSec = Math.max(24, monitoredGroups.length * 4.2);

  // Relaxed, easy-to-read continuous vertical loop for Left Column Top 20 / 30 / 50 list (~5s per post)
  const shouldLoopPosts = rankedPosts.length > 6;
  const postsMarqueeDurationSec = Math.max(60, rankedPosts.length * 5.0);
  const loopPostItems = shouldLoopPosts
    ? [
        ...rankedPosts.map((post, idx) => ({ post, rankIdx: idx, copy: 0 })),
        ...rankedPosts.map((post, idx) => ({ post, rankIdx: idx, copy: 1 })),
      ]
    : rankedPosts.map((post, idx) => ({ post, rankIdx: idx, copy: 0 }));

  return (
    <div
      data-tv-theme={theme}
      className={`tv-wall-root ${rootThemeClass} flex flex-col`}
      style={{ transform: `translate3d(${shiftX}px, ${shiftY}px, 0)` }}
    >
      {/* Compact Single-Line Top Bar (fits 960x540 Android TV & 1920x1080 monitors without wrapping) */}
      <header
        className={`flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 xl:px-5 xl:py-2.5 ${
          isDark
            ? 'border-meta-charcoal/70 bg-meta-ink'
            : 'border-meta-hairline-soft bg-meta-canvas'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-meta-primary text-[12px] font-bold text-white xl:h-8 xl:w-8 xl:text-base"
          >
            G
          </span>
          <span
            className={`truncate text-[13px] font-bold tracking-[-0.2px] xl:text-[18px] ${
              isDark ? 'text-meta-canvas' : 'text-meta-ink-deep'
            }`}
          >
            {VI.brand}
          </span>
          <span
            className={`inline-flex shrink-0 items-center rounded-[100px] px-2 py-0.5 text-[10px] font-bold xl:px-2.5 xl:text-[11px] ${
              paused
                ? 'bg-meta-warning text-meta-ink-deep'
                : 'bg-meta-success text-meta-canvas'
            }`}
          >
            {paused ? VI.tv.paused : VI.tv.live}
          </span>
          {progress && (
            <span
              className={`hidden truncate rounded-[100px] px-2.5 py-0.5 text-[11px] font-bold xl:inline-flex ${
                isDark
                  ? 'bg-meta-charcoal/80 text-meta-primary-soft'
                  : 'bg-meta-surface-soft text-meta-primary'
              }`}
            >
              {progress.scopeName}
            </span>
          )}
          {offlineError && (
            <span
              role="status"
              className="truncate rounded-[100px] bg-meta-critical px-2.5 py-0.5 text-[10px] font-bold text-meta-canvas"
            >
              {VI.tv.offlineBanner}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 xl:gap-2">
          {/* Top 20 / 30 / 50 selector */}
          <div
            role="group"
            aria-label="Chọn số lượng Top hiển thị"
            className={`inline-flex items-center rounded-[100px] border p-0.5 ${
              isDark
                ? 'border-meta-charcoal bg-meta-ink-deep'
                : 'border-meta-hairline-soft bg-meta-surface-soft'
            }`}
          >
            {TOP_LIMIT_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => handleSelectTopLimit(opt)}
                className={`rounded-[100px] px-2 py-0.5 text-[10px] font-bold transition-colors cursor-pointer xl:px-2.5 xl:py-1 xl:text-[12px] ${
                  topLimit === opt
                    ? 'bg-meta-primary text-meta-canvas'
                    : isDark
                      ? 'text-meta-stone hover:text-meta-canvas'
                      : 'text-meta-steel hover:text-meta-ink-deep'
                }`}
              >
                Top {opt}
              </button>
            ))}
          </div>

          {/* Time Window Selector (24h / 3d / 7d / 14d / 30d) */}
          <label htmlFor="tv-window-select" className="sr-only">
            {VI.explore.windowLabel}
          </label>
          <select
            id="tv-window-select"
            value={windowKey}
            onChange={(e) => handleSelectWindow(e.target.value as FeedWindow)}
            className={`h-6 rounded-[100px] border px-2 text-[10px] font-bold cursor-pointer xl:h-8 xl:px-3 xl:text-[12px] ${
              isDark
                ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas'
                : 'border-meta-hairline bg-meta-surface-soft text-meta-ink-deep'
            }`}
          >
            {WINDOW_OPTIONS.map((w) => (
              <option key={w} value={w}>
                {VI.explore.windows[w]}
              </option>
            ))}
          </select>

          <span
            className={`hidden text-[12px] font-medium 2xl:inline ${
              isDark ? 'text-meta-stone' : 'text-meta-steel'
            }`}
          >
            {VI.tv.lastUpdated(lastUpdated ? formatVnTime(lastUpdated) : '--:--')}
          </span>

          <a
            href="/"
            className={`inline-flex h-6 items-center rounded-[100px] border px-2.5 text-[10px] font-bold tracking-[-0.12px] transition-colors xl:h-8 xl:px-3 xl:text-[12px] ${
              isDark
                ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas hover:border-meta-primary-soft'
                : 'border-meta-hairline bg-meta-surface-soft text-meta-ink-deep hover:border-meta-ink-deep'
            }`}
          >
            {VI.nav.explore}
          </a>
          <button
            type="button"
            onClick={toggleTheme}
            className={`h-6 rounded-[100px] border px-2.5 text-[10px] font-bold tracking-[-0.12px] transition-colors cursor-pointer xl:h-8 xl:px-3 xl:text-[12px] ${
              isDark
                ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas hover:border-meta-primary-soft'
                : 'border-meta-hairline bg-meta-surface-soft text-meta-ink-deep hover:border-meta-ink-deep'
            }`}
          >
            {isDark ? VI.tv.switchToLight : VI.tv.switchToDark}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className={`h-6 rounded-[100px] border px-2.5 text-[10px] font-bold tracking-[-0.12px] transition-colors cursor-pointer xl:h-8 xl:px-3 xl:text-[12px] ${
              isDark
                ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas hover:border-meta-primary-soft hover:bg-meta-primary'
                : 'border-meta-ink-deep bg-meta-ink-deep text-meta-canvas hover:bg-meta-charcoal'
            }`}
          >
            {VI.tv.fullscreen}
          </button>
        </div>
      </header>

      {/* Ultra-Slim Scan Progress & New-List ETA Strip */}
      {progress && progress.totalGroups > 0 && (
        <div
          className={`flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1 text-[10px] xl:px-5 xl:py-1.5 xl:text-[12px] ${
            progress.isInitialLoading
              ? isDark
                ? 'border-meta-warning/40 bg-meta-warning/15 text-meta-warning'
                : 'border-meta-warning/60 bg-meta-warning/20 text-meta-ink-deep'
              : isDark
                ? 'border-meta-charcoal/50 bg-meta-ink-deep text-meta-stone'
                : 'border-meta-hairline-soft bg-meta-surface-soft text-meta-steel'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2 truncate">
            {progress.isInitialLoading ? (
              <span className="truncate font-bold">
                ⏳ {VI.tv.newListLoading(formatEtaVi(progress.etaSeconds))}
              </span>
            ) : (
              <span className="shrink-0 font-bold">
                Lượt {progress.currentRound} · {progress.scannedInCurrentRound}/{progress.totalGroups} nhóm ({progress.progressPct}%)
              </span>
            )}
            <span className="hidden shrink-0 lg:inline">
              · Khung: <strong>{VI.explore.windows[windowKey]}</strong>
            </span>
            {progress.currentGroupName && (
              <span className="truncate">
                · Đang quét:{' '}
                <strong className={isDark ? 'text-meta-canvas' : 'text-meta-ink-deep'}>
                  {progress.currentGroupName}
                </strong>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div
              role="progressbar"
              aria-label="Tiến độ lượt quét"
              aria-valuenow={progress.progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              className={`h-1.5 w-20 overflow-hidden rounded-[100px] xl:w-28 ${
                isDark ? 'bg-meta-charcoal' : 'bg-meta-hairline'
              }`}
            >
              <div
                className="h-full rounded-[100px] bg-meta-primary transition-[width] duration-300"
                style={{ width: `${progress.progressPct}%` }}
              />
            </div>
            <span className="font-mono font-bold">{progress.progressPct}%</span>
          </div>
        </div>
      )}

      {/* Main 16:9 split: Left 1/3 Looping Top 20/30/50 List, Right 2/3 Spotlight + Compact Bottom-right Monitored Groups */}
      <main className="grid min-h-0 flex-1 grid-cols-12 overflow-hidden">
        {/* Left 1/3 (4 cols): Slow, comfortable continuous vertical loop showing all Top 20 / 30 / 50 posts */}
        <aside
          aria-label={VI.tv.topHeading(topLimit)}
          className={`col-span-4 flex min-h-0 min-w-0 flex-col overflow-hidden border-r p-2.5 xl:p-3.5 ${
            isDark
              ? 'border-meta-charcoal/70 bg-meta-ink-deep'
              : 'border-meta-hairline-soft bg-meta-surface-soft'
          }`}
        >
          <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2 px-1 xl:mb-2.5">
            <h1
              className={`text-[10px] font-bold tracking-widest uppercase xl:text-[12px] ${
                isDark ? 'text-meta-stone' : 'text-meta-steel'
              }`}
            >
              {VI.tv.topHeading(topLimit)}
            </h1>
            <span
              className={`text-[10px] font-bold xl:text-[12px] ${
                isDark ? 'text-meta-stone' : 'text-meta-steel'
              }`}
            >
              {rankedPosts.length > 0 ? `${activeIndex + 1} / ${rankedPosts.length}` : '0 / 0'}
            </span>
          </div>

          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            <ol
              className={shouldLoopPosts ? 'tv-posts-marquee flex flex-col gap-1.5 xl:gap-2' : 'flex flex-col gap-1.5 xl:gap-2'}
              style={
                shouldLoopPosts
                  ? ({ '--posts-marquee-duration': `${postsMarqueeDurationSec}s` } as React.CSSProperties)
                  : undefined
              }
            >
              {loopPostItems.map(({ post, rankIdx, copy }) => {
                const isActive = rankIdx === activeIndex;
                return (
                  <li
                    key={`${post.id}-${copy}`}
                    aria-hidden={copy === 1 ? true : undefined}
                    className="h-[52px] shrink-0 min-w-0 overflow-hidden xl:h-[68px]"
                  >
                    <button
                      type="button"
                      tabIndex={copy === 1 ? -1 : 0}
                      onClick={() => {
                        elapsedMsRef.current = 0;
                        setProgressPct(0);
                        setActiveIndex(rankIdx);
                      }}
                      className={`flex h-full w-full min-w-0 items-center gap-2 overflow-hidden rounded-[12px] border px-2 py-1 text-left transition-colors cursor-pointer xl:gap-2.5 xl:rounded-[16px] xl:px-3 xl:py-1.5 ${
                        isActive
                          ? isDark
                            ? 'border-meta-primary-soft bg-meta-primary/25'
                            : 'border-meta-primary bg-meta-primary-soft/12'
                          : isDark
                            ? 'border-meta-charcoal/50 bg-meta-ink hover:border-meta-steel'
                            : 'border-meta-hairline-soft bg-meta-canvas hover:border-meta-hairline'
                      }`}
                    >
                      <span
                        className={`flex h-5 w-7 shrink-0 items-center justify-center rounded-[100px] text-[10px] font-bold xl:h-7 xl:w-9 xl:text-[12px] ${
                          isActive
                            ? 'bg-meta-primary text-meta-canvas'
                            : isDark
                              ? 'bg-meta-charcoal/70 text-meta-hairline'
                              : 'bg-meta-surface-soft text-meta-charcoal'
                        }`}
                      >
                        #{rankIdx + 1}
                      </span>

                      {post.images[0] ? (
                        <img
                          src={post.images[0]}
                          alt=""
                          className={`h-8 w-8 shrink-0 rounded-[6px] object-cover xl:h-11 xl:w-11 xl:rounded-[8px] ${
                            isDark ? 'bg-meta-ink-deep' : 'bg-meta-surface-soft'
                          }`}
                        />
                      ) : (
                        <div
                          aria-hidden="true"
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-[10px] font-bold xl:h-11 xl:w-11 xl:rounded-[8px] xl:text-[12px] ${
                            isDark
                              ? 'bg-meta-charcoal/60 text-meta-stone'
                              : 'bg-meta-surface-soft text-meta-steel'
                          }`}
                        >
                          {post.type === 'video' ? '▶' : 'Aa'}
                        </div>
                      )}

                      <div className="min-w-0 flex-1 overflow-hidden">
                        <p
                          className={`truncate font-bold tv-rank-title ${
                            isDark ? 'text-meta-canvas' : 'text-meta-ink-deep'
                          }`}
                        >
                          {post.text.trim() || post.groupName}
                        </p>
                        <div
                          className={`mt-0.5 flex min-w-0 items-center justify-between gap-1.5 text-[10px] xl:text-[11px] ${
                            isDark ? 'text-meta-stone' : 'text-meta-steel'
                          }`}
                        >
                          <span
                            className={`min-w-0 truncate font-semibold ${
                              isDark ? 'text-meta-primary-soft' : 'text-meta-primary'
                            }`}
                          >
                            {post.groupName}
                          </span>
                          <span
                            className={`shrink-0 font-mono text-[10px] ${
                              isDark ? 'text-meta-hairline' : 'text-meta-charcoal'
                            }`}
                          >
                            👍 {formatMetric(post.reactions)} · 💬 {formatMetric(post.comments)}
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-0.5">
                        <span
                          className={`rounded-[100px] px-1.5 py-0.5 font-mono text-[10px] font-bold xl:px-2 xl:text-[11px] ${
                            isActive
                              ? 'bg-meta-warning text-meta-ink-deep'
                              : isDark
                                ? 'bg-meta-charcoal/80 text-meta-warning'
                                : 'bg-meta-surface-soft text-meta-primary'
                          }`}
                        >
                          {formatMetric(post.totalEngagement ?? Math.round(post.hotScore))}
                        </span>
                        {(post.engagementGrowth ?? 0) > 0 && (
                          <span className="font-mono text-[9px] font-bold text-meta-success xl:text-[10px]">
                            ▲ +{formatMetric(post.engagementGrowth ?? 0)}
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        </aside>

        {/* Right 2/3 (8 cols): Full-space Spotlight Card + Compact Bottom Footer */}
        <section
          className={`col-span-8 flex min-h-0 min-w-0 flex-col justify-between overflow-hidden p-3 xl:p-5 ${
            isDark ? 'bg-meta-ink-deep' : 'bg-meta-surface-soft'
          }`}
        >
          {!currentPost ? (
            <div
              className={`flex flex-1 items-center justify-center rounded-[24px] border p-6 xl:rounded-[32px] ${
                isDark
                  ? 'border-meta-charcoal/70 bg-meta-ink text-meta-stone'
                  : 'border-meta-hairline-soft bg-meta-canvas text-meta-steel'
              }`}
            >
              <p className="tv-spotlight-body text-center">{VI.tv.empty}</p>
            </div>
          ) : (
            <article
              className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[20px] border p-3.5 xl:rounded-[32px] xl:p-6 ${
                isDark
                  ? 'border-meta-charcoal/70 bg-meta-ink'
                  : 'border-meta-hairline-soft bg-meta-canvas'
              }`}
            >
              {/* Compact Single-Row Post Header so maximum vertical height goes to Post Photo + Text */}
              <div
                className={`flex shrink-0 items-center justify-between gap-2 border-b pb-2 xl:pb-3.5 ${
                  isDark ? 'border-meta-charcoal/70' : 'border-meta-hairline-soft'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2 xl:gap-3">
                  <span className="flex h-8 min-w-8 shrink-0 items-center justify-center rounded-[100px] bg-meta-primary px-2.5 text-[14px] font-bold text-meta-canvas xl:h-11 xl:min-w-11 xl:px-3.5 xl:text-[20px]">
                    #{activeIndex + 1}
                  </span>
                  <div className="min-w-0">
                    <h2
                      className={`truncate text-[15px] font-bold xl:text-[26px] xl:font-medium ${
                        isDark ? 'text-meta-canvas' : 'text-meta-ink-deep'
                      }`}
                    >
                      {currentPost.groupName}
                    </h2>
                    <p
                      className={`tv-meta-text leading-tight ${
                        isDark ? 'text-meta-stone' : 'text-meta-steel'
                      }`}
                    >
                      {formatRelativeAgeVi(currentPost.postedAt ?? currentPost.firstSeenAt)}
                      {currentPost.repostGroupCount > 1
                        ? ` · ${VI.tv.repostCount(currentPost.repostGroupCount)}`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 text-[12px] font-bold xl:gap-2 xl:text-[17px]">
                  <span
                    title="Tổng tương tác (Cảm xúc + Bình luận + Chia sẻ)"
                    className="inline-flex items-center gap-1 rounded-[100px] bg-meta-warning px-2.5 py-1 text-meta-ink-deep xl:px-3.5 xl:py-1.5"
                  >
                    <span>Tổng</span>
                    <span>
                      {formatMetric(
                        currentPost.totalEngagement ?? Math.round(currentPost.hotScore),
                      )}
                    </span>
                  </span>
                  {(currentPost.engagementGrowth ?? 0) > 0 && (
                    <span
                      title="Tăng trưởng so với lần quét trước"
                      className="inline-flex items-center gap-0.5 rounded-[100px] bg-meta-success px-2.5 py-1 text-meta-canvas xl:px-3.5 xl:py-1.5"
                    >
                      <span>▲</span>
                      <span>+{formatMetric(currentPost.engagementGrowth ?? 0)}</span>
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 rounded-[100px] border px-2 py-1 xl:px-3 xl:py-1.5 ${
                      isDark
                        ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas'
                        : 'border-meta-hairline-soft bg-meta-surface-soft text-meta-ink-deep'
                    }`}
                  >
                    <span>👍</span>
                    <span>{formatMetric(currentPost.reactions)}</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-[100px] border px-2 py-1 xl:px-3 xl:py-1.5 ${
                      isDark
                        ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas'
                        : 'border-meta-hairline-soft bg-meta-surface-soft text-meta-ink-deep'
                    }`}
                  >
                    <span>💬</span>
                    <span>{formatMetric(currentPost.comments)}</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-[100px] border px-2 py-1 xl:px-3 xl:py-1.5 ${
                      isDark
                        ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas'
                        : 'border-meta-hairline-soft bg-meta-surface-soft text-meta-ink-deep'
                    }`}
                  >
                    <span>↗</span>
                    <span>{formatMetric(currentPost.shares)}</span>
                  </span>
                </div>
              </div>

              {/* Spotlight Content: Generous room for Image + Full Multi-Line Vietnamese Post Body */}
              <div className="grid min-h-0 min-w-0 flex-1 grid-cols-12 gap-3 overflow-hidden pt-2.5 xl:gap-5 xl:pt-5">
                {currentPost.images.length > 0 && (
                  <div
                    className={`col-span-5 flex min-h-0 min-w-0 items-center justify-center overflow-hidden rounded-[16px] p-2 xl:rounded-[24px] xl:p-3 ${
                      isDark ? 'bg-meta-ink-deep' : 'bg-meta-surface-soft'
                    }`}
                  >
                    <img
                      src={currentPost.images[0]}
                      alt={currentPost.groupName}
                      className="max-h-full max-w-full rounded-[10px] object-contain xl:rounded-[16px]"
                    />
                  </div>
                )}

                <div
                  className={`${
                    currentPost.images.length > 0 ? 'col-span-7' : 'col-span-12'
                  } flex min-h-0 min-w-0 flex-col justify-start overflow-hidden rounded-[16px] px-4 py-3 xl:rounded-[24px] xl:px-6 xl:py-5 ${
                    isDark ? 'bg-meta-ink-deep/60' : 'bg-meta-surface-soft'
                  }`}
                >
                  <p
                    className={`tv-spotlight-body line-clamp-8 break-words whitespace-pre-wrap font-normal ${
                      isDark ? 'text-meta-canvas' : 'text-meta-ink-deep'
                    }`}
                  >
                    {currentPost.text.trim() || VI.explore.drawer.noText}
                  </p>
                </div>
              </div>
            </article>
          )}

          {/* Compact Footer: Left Progress & Controls + Compact Bottom-Right Monitored Groups Window */}
          <footer className="mt-2 flex shrink-0 items-end justify-between gap-3 xl:mt-3.5 xl:gap-4">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p
                  className={`truncate text-[10px] xl:text-[13px] ${
                    isDark ? 'text-meta-stone' : 'text-meta-steel'
                  }`}
                >
                  {VI.tv.controlsHint}
                </p>
                <span
                  className={`shrink-0 text-[10px] font-bold xl:text-[13px] ${
                    isDark ? 'text-meta-stone' : 'text-meta-steel'
                  }`}
                >
                  {rankedPosts.length > 0 ? `${activeIndex + 1} / ${rankedPosts.length}` : '0 / 0'}
                </span>
              </div>

              <div
                role="progressbar"
                aria-label="Tiến độ chuyển bài"
                aria-valuenow={Math.round(progressPct)}
                aria-valuemin={0}
                aria-valuemax={100}
                className={`h-1.5 w-full overflow-hidden rounded-[100px] ${
                  isDark ? 'bg-meta-charcoal' : 'bg-meta-hairline-soft'
                }`}
              >
                <div
                  className="h-full rounded-[100px] bg-meta-primary transition-[width] duration-200 ease-linear"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Bottom-Right Compact Looping Group Ticker Window */}
            {progress && (
              <aside
                aria-label={VI.tv.tickerHeading}
                className={`flex h-[74px] w-[230px] shrink-0 flex-col overflow-hidden rounded-[14px] border px-2.5 py-1.5 xl:h-[96px] xl:w-[320px] xl:rounded-[20px] xl:px-3.5 xl:py-2 ${
                  isDark
                    ? 'border-meta-charcoal bg-meta-ink'
                    : 'border-meta-hairline-soft bg-meta-canvas'
                }`}
              >
                <div
                  className={`mb-1 flex shrink-0 items-center justify-between gap-2 border-b pb-0.5 text-[10px] font-bold xl:text-[11px] ${
                    isDark
                      ? 'border-meta-charcoal/70 text-meta-primary-soft'
                      : 'border-meta-hairline-soft text-meta-primary'
                  }`}
                >
                  <span className="truncate">{progress.scopeName}</span>
                  <span
                    className={`shrink-0 font-mono ${
                      isDark ? 'text-meta-stone' : 'text-meta-steel'
                    }`}
                  >
                    {progress.totalGroups} nhóm
                  </span>
                </div>

                <div className="min-h-0 flex-1 overflow-hidden">
                  {monitoredGroups.length === 0 ? (
                    <p
                      className={`text-[10px] ${
                        isDark ? 'text-meta-stone' : 'text-meta-steel'
                      }`}
                    >
                      Chưa có nhóm nào
                    </p>
                  ) : (
                    <div
                      className={shouldLoopGroups ? 'tv-group-marquee space-y-0.5' : 'space-y-0.5'}
                      style={
                        shouldLoopGroups
                          ? ({ '--marquee-duration': `${groupsMarqueeDurationSec}s` } as React.CSSProperties)
                          : undefined
                      }
                    >
                      {(shouldLoopGroups
                        ? [...monitoredGroups, ...monitoredGroups]
                        : monitoredGroups
                      ).map((g, idx) => (
                        <div
                          key={`${g.id}-${idx}`}
                          className="flex items-center justify-between gap-1.5 text-[10px] leading-[1.3] xl:text-[11px]"
                        >
                          <span
                            className={`flex min-w-0 items-center gap-1.5 truncate ${
                              g.isScanning
                                ? 'font-bold text-meta-success'
                                : isDark
                                  ? 'text-meta-hairline'
                                  : 'text-meta-charcoal'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                g.isScanning
                                  ? 'bg-meta-success'
                                  : g.scanned
                                    ? 'bg-meta-primary'
                                    : 'bg-meta-stone'
                              }`}
                            />
                            <span className="truncate">{g.name}</span>
                          </span>
                          {g.isScanning && (
                            <span className="shrink-0 font-bold text-[9px] text-meta-success xl:text-[10px]">
                              Đang quét
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </aside>
            )}
          </footer>
        </section>
      </main>
    </div>
  );
}
