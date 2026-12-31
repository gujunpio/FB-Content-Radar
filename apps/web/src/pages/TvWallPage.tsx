import type { FeedWindow, TvTopLimit } from '@group-trend-radar/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type RankedPostItem, type ScopeProgressInfo } from '../lib/api.js';
import { formatEtaVi, formatMetric, formatRelativeAgeVi, formatVnTime } from '../lib/format.js';
import { VI } from '../vi.js';

const TV_TOKEN_STORAGE_KEY = 'gtr_tv_token';
const TV_THEME_STORAGE_KEY = 'gtr_tv_theme';
const TV_LIMIT_STORAGE_KEY = 'gtr_tv_top_limit';
const TV_WINDOW_STORAGE_KEY = 'gtr_tv_window';
const REFRESH_INTERVAL_MS = 60 * 1000; // 60 seconds so newly scanned progress & posts appear fast
const PIXEL_SHIFT_INTERVAL_MS = 2 * 60 * 1000; // subtle burn-in protection every 2 minutes
const DAILY_RELOAD_MS = 24 * 60 * 60 * 1000;
const ROWS_PER_PAGE = 10;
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

function getInitialTopLimit(): TvTopLimit {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = Number(params.get('limit'));
  if (fromUrl === 20 || fromUrl === 30 || fromUrl === 50 || fromUrl === 10) {
    return fromUrl;
  }
  try {
    const saved = Number(window.localStorage.getItem(TV_LIMIT_STORAGE_KEY));
    if (saved === 20 || saved === 30 || saved === 50) {
      return saved;
    }
  } catch {
    // ignore
  }
  return 20;
}

function getInitialTvWindow(): FeedWindow {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('window')?.trim() as FeedWindow | undefined;
  if (fromUrl && WINDOW_OPTIONS.includes(fromUrl)) {
    return fromUrl;
  }
  try {
    const saved = window.localStorage.getItem(TV_WINDOW_STORAGE_KEY) as FeedWindow | null;
    if (saved && WINDOW_OPTIONS.includes(saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  return '7d';
}

export function TvWallPage() {
  const [tvToken, setTvToken] = useState<string>(() => getInitialTvToken());
  const [theme, setTheme] = useState<TvTheme>(() => getInitialTvTheme());
  const [topLimit, setTopLimit] = useState<TvTopLimit>(() => getInitialTopLimit());
  const [windowKey, setWindowKey] = useState<FeedWindow>(() => getInitialTvWindow());
  const [tokenInput, setTokenInput] = useState('');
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

  // Sliding 10-row page in Left column so Top 20/30/50 fits 16:9 cleanly without overflow
  const totalPages = Math.max(1, Math.ceil(rankedPosts.length / ROWS_PER_PAGE));
  const currentPage = Math.floor(activeIndex / ROWS_PER_PAGE);
  const pageStart = currentPage * ROWS_PER_PAGE;
  const visibleRows = rankedPosts.slice(pageStart, pageStart + ROWS_PER_PAGE);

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
    setTopLimit(limit);
    try {
      window.localStorage.setItem(TV_LIMIT_STORAGE_KEY, String(limit));
    } catch {
      // ignore
    }
  };

  const handleSelectWindow = (nextWindow: FeedWindow) => {
    setWindowKey(nextWindow);
    try {
      window.localStorage.setItem(TV_WINDOW_STORAGE_KEY, nextWindow);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    activePostIdRef.current = currentPost?.fbPostId ?? null;
  }, [currentPost?.fbPostId]);

  const fetchFeed = useCallback(
    async (signal?: AbortSignal) => {
      if (!tvToken) return;
      try {
        const res = await api.getTvFeed(tvToken, {
          limit: topLimit,
          window: windowKey,
          signal,
        });
        const nextPosts = res.posts.slice(0, topLimit);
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
        setOfflineError(true);
      }
    },
    [tvToken, topLimit, windowKey],
  );

  useEffect(() => {
    if (!tvToken) return;
    const controller = new AbortController();
    void fetchFeed(controller.signal);

    const refreshId = window.setInterval(() => {
      void fetchFeed();
    }, REFRESH_INTERVAL_MS);

    return () => {
      controller.abort();
      window.clearInterval(refreshId);
    };
  }, [tvToken, fetchFeed]);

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

  const handleSaveToken = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    try {
      window.localStorage.setItem(TV_TOKEN_STORAGE_KEY, trimmed);
    } catch {
      // ignore
    }
    setTvToken(trimmed);
  };

  const rootThemeClass = isDark ? 'tv-wall-dark' : 'tv-wall-light';

  if (!tvToken) {
    return (
      <main className={`tv-wall-root ${rootThemeClass} flex items-center justify-center p-8`}>
        <form
          onSubmit={handleSaveToken}
          className={`w-full max-w-lg space-y-5 rounded-[32px] border p-8 ${
            isDark
              ? 'border-meta-charcoal bg-meta-ink text-meta-canvas'
              : 'border-meta-hairline-soft bg-meta-canvas text-meta-ink'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-meta-primary text-xl font-bold text-white">
                G
              </span>
              <div>
                <h1 className="text-[24px] font-medium">{VI.tv.tokenTitle}</h1>
                <p className={`text-[12px] ${isDark ? 'text-meta-stone' : 'text-meta-steel'}`}>
                  {VI.brand}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              className={`min-h-9 rounded-[100px] border px-3.5 py-1 text-[12px] font-bold cursor-pointer ${
                isDark
                  ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas'
                  : 'border-meta-hairline bg-meta-surface-soft text-meta-ink'
              }`}
            >
              {isDark ? VI.tv.switchToLight : VI.tv.switchToDark}
            </button>
          </div>
          <p className={`text-[14px] ${isDark ? 'text-meta-hairline' : 'text-meta-charcoal'}`}>
            {VI.tv.tokenPrompt}
          </p>
          <div>
            <label htmlFor="tv-token-input" className="block text-[14px] font-bold">
              {VI.tv.tokenLabel}
            </label>
            <input
              id="tv-token-input"
              type="password"
              required
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              className={`mt-2 h-11 w-full rounded-[8px] border px-4 text-[16px] ${
                isDark
                  ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas'
                  : 'border-meta-hairline bg-meta-canvas text-meta-ink'
              }`}
            />
          </div>
          <button
            type="submit"
            className="min-h-11 w-full rounded-[100px] bg-meta-primary px-6 py-3 text-[14px] font-bold tracking-[-0.14px] text-white hover:bg-meta-primary-deep cursor-pointer"
          >
            {VI.tv.tokenSubmit}
          </button>
        </form>
      </main>
    );
  }

  const [shiftX, shiftY] = PIXEL_SHIFTS[shiftIdx] ?? [0, 0];
  const monitoredGroups = progress?.groups ?? [];
  const shouldLoopMarquee = monitoredGroups.length > 3;
  const marqueeDurationSec = Math.max(12, monitoredGroups.length * 3);

  return (
    <div
      data-tv-theme={theme}
      className={`tv-wall-root ${rootThemeClass} flex flex-col`}
      style={{ transform: `translate3d(${shiftX}px, ${shiftY}px, 0)` }}
    >
      {/* Top Bar */}
      <header
        className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5 ${
          isDark
            ? 'border-meta-charcoal/70 bg-meta-ink'
            : 'border-meta-hairline-soft bg-meta-canvas'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-meta-primary text-base font-bold text-white"
          >
            G
          </span>
          <span
            className={`truncate text-[18px] font-bold tracking-[-0.2px] ${
              isDark ? 'text-meta-canvas' : 'text-meta-ink-deep'
            }`}
          >
            {VI.brand}
          </span>
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-[100px] px-2.5 py-0.5 text-[11px] font-bold ${
              paused
                ? 'bg-meta-warning text-meta-ink-deep'
                : 'bg-meta-success text-meta-canvas'
            }`}
          >
            {paused ? VI.tv.paused : VI.tv.live}
          </span>
          {progress && (
            <span
              className={`hidden truncate rounded-[100px] px-3 py-0.5 text-[12px] font-bold lg:inline-flex ${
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
              className="truncate rounded-[100px] bg-meta-critical px-3 py-0.5 text-[11px] font-bold text-meta-canvas"
            >
              {VI.tv.offlineBanner}
            </span>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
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
                className={`rounded-[100px] px-2.5 py-1 text-[12px] font-bold transition-colors cursor-pointer ${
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
            className={`h-8 rounded-[100px] border px-3 text-[12px] font-bold cursor-pointer ${
              isDark
                ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas'
                : 'border-meta-hairline bg-meta-surface-soft text-meta-ink-deep'
            }`}
          >
            {WINDOW_OPTIONS.map((w) => (
              <option key={w} value={w}>
                Khung: {VI.explore.windows[w]}
              </option>
            ))}
          </select>

          <span
            className={`hidden text-[12px] font-medium xl:inline ${
              isDark ? 'text-meta-stone' : 'text-meta-steel'
            }`}
          >
            {VI.tv.lastUpdated(lastUpdated ? formatVnTime(lastUpdated) : '--:--')}
          </span>

          <button
            type="button"
            onClick={toggleTheme}
            className={`min-h-8 rounded-[100px] border px-3 py-1 text-[12px] font-bold tracking-[-0.14px] transition-colors cursor-pointer ${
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
            className={`min-h-8 rounded-[100px] border px-3 py-1 text-[12px] font-bold tracking-[-0.14px] transition-colors cursor-pointer ${
              isDark
                ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas hover:border-meta-primary-soft hover:bg-meta-primary'
                : 'border-meta-ink-deep bg-meta-ink-deep text-meta-canvas hover:bg-meta-charcoal'
            }`}
          >
            {VI.tv.fullscreen}
          </button>
        </div>
      </header>

      {/* Compact Scan Progress & New-List ETA Strip */}
      {progress && progress.totalGroups > 0 && (
        <div
          className={`flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-5 py-1.5 text-[12px] ${
            progress.isInitialLoading
              ? isDark
                ? 'border-meta-warning/40 bg-meta-warning/15 text-meta-warning'
                : 'border-meta-warning/60 bg-meta-warning/20 text-meta-ink-deep'
              : isDark
                ? 'border-meta-charcoal/50 bg-meta-ink-deep text-meta-stone'
                : 'border-meta-hairline-soft bg-meta-surface-soft text-meta-steel'
          }`}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {progress.isInitialLoading ? (
              <span className="font-bold">
                ⏳ {VI.tv.newListLoading(formatEtaVi(progress.etaSeconds))}
              </span>
            ) : (
              <span className="font-bold">
                Quét lượt {progress.currentRound} · {progress.scannedInCurrentRound}/{progress.totalGroups} nhóm ({progress.progressPct}%)
              </span>
            )}
            <span className="hidden sm:inline">
              · Khung hiển thị: <strong>{VI.explore.windows[windowKey]}</strong> (thu thập tới{' '}
              {progress.maxPostAgeDays} ngày)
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

          <div className="flex shrink-0 items-center gap-2">
            <div
              role="progressbar"
              aria-label="Tiến độ lượt quét"
              aria-valuenow={progress.progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              className={`h-1.5 w-28 overflow-hidden rounded-[100px] ${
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

      {/* Main 16:9 split: Left 1/3 Top 20/30/50 (paged 10 rows), Right 2/3 Spotlight + Bottom-right Monitored Groups */}
      <main className="grid min-h-0 flex-1 grid-cols-12 overflow-hidden">
        {/* Left 1/3 (4 cols): Ranked List */}
        <aside
          aria-label={VI.tv.topHeading(topLimit)}
          className={`col-span-4 flex min-h-0 min-w-0 flex-col overflow-hidden border-r p-3.5 ${
            isDark
              ? 'border-meta-charcoal/70 bg-meta-ink-deep'
              : 'border-meta-hairline-soft bg-meta-surface-soft'
          }`}
        >
          <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2 px-1">
            <h1
              className={`text-[12px] font-bold tracking-widest uppercase ${
                isDark ? 'text-meta-stone' : 'text-meta-steel'
              }`}
            >
              {VI.tv.topHeading(topLimit)}
            </h1>
            <div className="flex items-center gap-2">
              {totalPages > 1 && (
                <span
                  className={`rounded-[100px] px-2 py-0.5 text-[11px] font-bold ${
                    isDark
                      ? 'bg-meta-charcoal/70 text-meta-hairline'
                      : 'bg-meta-canvas text-meta-steel'
                  }`}
                >
                  Trang {currentPage + 1}/{totalPages}
                </span>
              )}
              <span
                className={`text-[12px] font-bold ${
                  isDark ? 'text-meta-stone' : 'text-meta-steel'
                }`}
              >
                {rankedPosts.length > 0 ? `${activeIndex + 1} / ${rankedPosts.length}` : '0 / 0'}
              </span>
            </div>
          </div>

          <ol className="grid min-h-0 min-w-0 flex-1 grid-rows-10 gap-1.5 overflow-hidden">
            {visibleRows.map((post, rowIdx) => {
              const globalIdx = pageStart + rowIdx;
              const isActive = globalIdx === activeIndex;
              return (
                <li key={post.id} className="min-h-0 min-w-0 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => {
                      elapsedMsRef.current = 0;
                      setProgressPct(0);
                      setActiveIndex(globalIdx);
                    }}
                    className={`flex h-full w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-[16px] border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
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
                      className={`flex h-7 w-9 shrink-0 items-center justify-center rounded-[100px] text-[12px] font-bold ${
                        isActive
                          ? 'bg-meta-primary text-meta-canvas'
                          : isDark
                            ? 'bg-meta-charcoal/70 text-meta-hairline'
                            : 'bg-meta-surface-soft text-meta-charcoal'
                      }`}
                    >
                      #{globalIdx + 1}
                    </span>

                    {post.images[0] ? (
                      <img
                        src={post.images[0]}
                        alt=""
                        className={`h-10 w-10 shrink-0 rounded-[8px] object-cover ${
                          isDark ? 'bg-meta-ink-deep' : 'bg-meta-surface-soft'
                        }`}
                      />
                    ) : (
                      <div
                        aria-hidden="true"
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] text-[12px] font-bold ${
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
                        className={`mt-0.5 flex min-w-0 items-center justify-between gap-2 text-[11px] ${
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
                          className={`shrink-0 font-mono text-[11px] ${
                            isDark ? 'text-meta-hairline' : 'text-meta-charcoal'
                          }`}
                        >
                          👍 {formatMetric(post.reactions)} · 💬 {formatMetric(post.comments)}
                        </span>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-[100px] px-2 py-0.5 font-mono text-[11px] font-bold ${
                        isActive
                          ? 'bg-meta-warning text-meta-ink-deep'
                          : isDark
                            ? 'bg-meta-charcoal/80 text-meta-warning'
                            : 'bg-meta-surface-soft text-meta-primary'
                      }`}
                    >
                      {post.hotScore.toFixed(1)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </aside>

        {/* Right 2/3 (8 cols): Spotlight Card + Bottom Footer with Bottom-Right Monitored Groups Window */}
        <section
          className={`col-span-8 flex min-h-0 min-w-0 flex-col justify-between overflow-hidden p-5 ${
            isDark ? 'bg-meta-ink-deep' : 'bg-meta-surface-soft'
          }`}
        >
          {!currentPost ? (
            <div
              className={`flex flex-1 items-center justify-center rounded-[32px] border p-8 ${
                isDark
                  ? 'border-meta-charcoal/70 bg-meta-ink text-meta-stone'
                  : 'border-meta-hairline-soft bg-meta-canvas text-meta-steel'
              }`}
            >
              <p className="tv-spotlight-body text-center">{VI.tv.empty}</p>
            </div>
          ) : (
            <article
              className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[32px] border p-6 ${
                isDark
                  ? 'border-meta-charcoal/70 bg-meta-ink'
                  : 'border-meta-hairline-soft bg-meta-canvas'
              }`}
            >
              {/* Post Header */}
              <div
                className={`flex shrink-0 flex-wrap items-center justify-between gap-3 border-b pb-3.5 ${
                  isDark ? 'border-meta-charcoal/70' : 'border-meta-hairline-soft'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-[100px] bg-meta-primary px-3.5 text-[20px] font-bold text-meta-canvas">
                    #{activeIndex + 1}
                  </span>
                  <div className="min-w-0">
                    <h2
                      className={`truncate text-[22px] font-medium xl:text-[28px] ${
                        isDark ? 'text-meta-canvas' : 'text-meta-ink-deep'
                      }`}
                    >
                      {currentPost.groupName}
                    </h2>
                    <p
                      className={`tv-meta-text mt-0.5 ${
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

                <div className="flex shrink-0 flex-wrap items-center gap-2 text-[18px] font-bold">
                  <span className="inline-flex items-center gap-1.5 rounded-[100px] bg-meta-warning px-3.5 py-1.5 text-meta-ink-deep">
                    <span>🔥</span>
                    <span>{currentPost.hotScore.toFixed(1)}</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-[100px] border px-3.5 py-1.5 ${
                      isDark
                        ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas'
                        : 'border-meta-hairline-soft bg-meta-surface-soft text-meta-ink-deep'
                    }`}
                  >
                    <span>👍</span>
                    <span>{formatMetric(currentPost.reactions)}</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-[100px] border px-3.5 py-1.5 ${
                      isDark
                        ? 'border-meta-charcoal bg-meta-ink-deep text-meta-canvas'
                        : 'border-meta-hairline-soft bg-meta-surface-soft text-meta-ink-deep'
                    }`}
                  >
                    <span>💬</span>
                    <span>{formatMetric(currentPost.comments)}</span>
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-[100px] border px-3.5 py-1.5 ${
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

              {/* Spotlight Content */}
              <div className="grid min-h-0 min-w-0 flex-1 grid-cols-12 gap-5 overflow-hidden pt-5">
                {currentPost.images.length > 0 && (
                  <div
                    className={`col-span-5 flex min-h-0 min-w-0 items-center justify-center overflow-hidden rounded-[24px] p-3 ${
                      isDark ? 'bg-meta-ink-deep' : 'bg-meta-surface-soft'
                    }`}
                  >
                    <img
                      src={currentPost.images[0]}
                      alt={currentPost.groupName}
                      className="max-h-full max-w-full rounded-[16px] object-contain"
                    />
                  </div>
                )}

                <div
                  className={`${
                    currentPost.images.length > 0 ? 'col-span-7' : 'col-span-12'
                  } flex min-h-0 min-w-0 flex-col justify-center overflow-hidden rounded-[24px] px-6 py-5 ${
                    isDark ? 'bg-meta-ink-deep/60' : 'bg-meta-surface-soft'
                  }`}
                >
                  <p
                    className={`tv-spotlight-body line-clamp-7 break-words whitespace-pre-wrap font-normal ${
                      isDark ? 'text-meta-canvas' : 'text-meta-ink-deep'
                    }`}
                  >
                    {currentPost.text.trim() || VI.explore.drawer.noText}
                  </p>
                </div>
              </div>
            </article>
          )}

          {/* Footer: Left Progress & Controls + Bottom-Right Monitored Groups Looping Window */}
          <footer className="mt-3.5 flex shrink-0 items-end justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p
                  className={`truncate text-[13px] ${
                    isDark ? 'text-meta-stone' : 'text-meta-steel'
                  }`}
                >
                  {VI.tv.controlsHint}
                </p>
                <span
                  className={`shrink-0 text-[13px] font-bold ${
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
                className={`flex h-[108px] w-[300px] shrink-0 flex-col overflow-hidden rounded-[20px] border px-3.5 py-2.5 xl:w-[350px] ${
                  isDark
                    ? 'border-meta-charcoal bg-meta-ink'
                    : 'border-meta-hairline-soft bg-meta-canvas'
                }`}
              >
                <div
                  className={`mb-1.5 flex shrink-0 items-center justify-between gap-2 border-b pb-1 text-[11px] font-bold ${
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
                    {progress.scannedGroups}/{progress.totalGroups} nhóm
                  </span>
                </div>

                <div className="min-h-0 flex-1 overflow-hidden">
                  {monitoredGroups.length === 0 ? (
                    <p
                      className={`text-[11px] ${
                        isDark ? 'text-meta-stone' : 'text-meta-steel'
                      }`}
                    >
                      Chưa có nhóm nào
                    </p>
                  ) : (
                    <div
                      className={shouldLoopMarquee ? 'tv-group-marquee space-y-1' : 'space-y-1'}
                      style={
                        shouldLoopMarquee
                          ? ({ '--marquee-duration': `${marqueeDurationSec}s` } as React.CSSProperties)
                          : undefined
                      }
                    >
                      {(shouldLoopMarquee
                        ? [...monitoredGroups, ...monitoredGroups]
                        : monitoredGroups
                      ).map((g, idx) => (
                        <div
                          key={`${g.id}-${idx}`}
                          className="flex items-center justify-between gap-2 text-[11px] leading-[1.35]"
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
                          <span
                            className={`shrink-0 font-mono text-[10px] ${
                              isDark ? 'text-meta-stone' : 'text-meta-steel'
                            }`}
                          >
                            {g.isScanning ? 'Đang quét' : g.scanned ? `L${g.scanCount}` : 'Chờ'}
                          </span>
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
