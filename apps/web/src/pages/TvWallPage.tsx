import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { QrCodeSvg } from '../components/QrCodeSvg.js';
import { api, type RankedPostItem } from '../lib/api.js';
import { formatMetric, formatRelativeAgeVi, formatVnTime } from '../lib/format.js';
import { VI } from '../vi.js';

const TV_TOKEN_STORAGE_KEY = 'gtr_tv_token';
const REFRESH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes (Section 10)
const PIXEL_SHIFT_INTERVAL_MS = 2 * 60 * 1000; // subtle burn-in protection every 2 minutes
const DAILY_RELOAD_MS = 24 * 60 * 60 * 1000; // daily reload (Section 10)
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

export function TvWallPage() {
  const [tvToken, setTvToken] = useState<string>(() => getInitialTvToken());
  const [tokenInput, setTokenInput] = useState('');
  const [posts, setPosts] = useState<RankedPostItem[]>([]);
  const [intervalSeconds, setIntervalSeconds] = useState(20);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [offlineError, setOfflineError] = useState(false);
  const [shiftIdx, setShiftIdx] = useState(0);

  const activePostIdRef = useRef<string | null>(null);
  const elapsedMsRef = useRef<number>(0);

  const top10 = posts.slice(0, 10);
  const currentPost = top10[activeIndex] ?? top10[0] ?? null;

  useEffect(() => {
    activePostIdRef.current = currentPost?.fbPostId ?? null;
  }, [currentPost?.fbPostId]);

  const fetchFeed = useCallback(
    async (signal?: AbortSignal) => {
      if (!tvToken) return;
      try {
        const res = await api.getTvFeed(tvToken, signal);
        const nextTop10 = res.posts.slice(0, 10);
        setPosts(nextTop10);
        setIntervalSeconds(Math.min(120, Math.max(5, res.intervalSeconds || 20)));
        setLastUpdated(res.updatedAt);
        setOfflineError(false);

        setActiveIndex((prevIdx) => {
          if (nextTop10.length === 0) return 0;
          const prevId = activePostIdRef.current;
          if (prevId) {
            const found = nextTop10.findIndex((p) => p.fbPostId === prevId);
            if (found >= 0) return found;
          }
          return prevIdx % nextTop10.length;
        });
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setOfflineError(true);
      }
    },
    [tvToken],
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
    if (paused || top10.length <= 1) {
      return;
    }

    const totalMs = intervalSeconds * 1000;
    const tickMs = 200;

    const timerId = window.setInterval(() => {
      elapsedMsRef.current += tickMs;
      if (elapsedMsRef.current >= totalMs) {
        elapsedMsRef.current = 0;
        setProgressPct(0);
        setActiveIndex((prev) => (prev + 1) % top10.length);
      } else {
        setProgressPct(Math.min(100, (elapsedMsRef.current / totalMs) * 100));
      }
    }, tickMs);

    return () => window.clearInterval(timerId);
  }, [paused, intervalSeconds, top10.length]);

  const navigate = useCallback(
    (delta: number) => {
      if (top10.length === 0) return;
      elapsedMsRef.current = 0;
      setProgressPct(0);
      setActiveIndex((prev) => (prev + delta + top10.length) % top10.length);
    },
    [top10.length],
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
        e.target instanceof HTMLTextAreaElement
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
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, toggleFullscreen]);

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

  if (!tvToken) {
    return (
      <main className="tv-wall-root flex items-center justify-center p-8">
        <form
          onSubmit={handleSaveToken}
          className="w-full max-w-lg space-y-5 rounded-[32px] border border-meta-charcoal bg-meta-ink p-8"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-meta-primary text-xl font-bold text-white">
              G
            </span>
            <div>
              <h1 className="text-[24px] font-medium text-meta-canvas">{VI.tv.tokenTitle}</h1>
              <p className="text-[12px] text-meta-stone">{VI.brand}</p>
            </div>
          </div>
          <p className="text-[14px] text-meta-hairline">{VI.tv.tokenPrompt}</p>
          <div>
            <label htmlFor="tv-token-input" className="block text-[14px] font-bold text-meta-canvas">
              {VI.tv.tokenLabel}
            </label>
            <input
              id="tv-token-input"
              type="password"
              required
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              className="mt-2 h-11 w-full rounded-[8px] border border-meta-charcoal bg-meta-ink-deep px-4 text-[16px] text-meta-canvas"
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

  return (
    <div
      className="tv-wall-root flex flex-col"
      style={{ transform: `translate3d(${shiftX}px, ${shiftY}px, 0)` }}
    >
      {/* Top Meta Dark Promo Header */}
      <header className="flex shrink-0 items-center justify-between border-b border-meta-charcoal/70 bg-meta-ink px-6 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-meta-primary text-lg font-bold text-white"
          >
            G
          </span>
          <span className="truncate text-[20px] font-bold tracking-[-0.2px] text-meta-canvas">
            {VI.brand}
          </span>
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-[100px] px-3 py-1 text-[12px] font-bold ${
              paused
                ? 'bg-meta-warning text-meta-ink-deep'
                : 'bg-meta-success text-meta-canvas'
            }`}
          >
            {paused ? VI.tv.paused : VI.tv.live}
          </span>
          {offlineError && (
            <span
              role="status"
              className="truncate rounded-[100px] bg-meta-critical px-3 py-1 text-[12px] font-bold text-meta-canvas"
            >
              {VI.tv.offlineBanner}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-4 tv-meta-text text-meta-stone">
          <span>{VI.tv.lastUpdated(lastUpdated ? formatVnTime(lastUpdated) : '--:--')}</span>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="min-h-9 rounded-[100px] border border-meta-charcoal bg-meta-ink-deep px-4 py-1.5 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas hover:border-meta-primary-soft hover:bg-meta-primary transition-colors cursor-pointer"
          >
            {VI.tv.fullscreen}
          </button>
        </div>
      </header>

      {/* Main 16:9 split: Left 1/3 Top 10 (strictly clipped), Right 2/3 Meta Spotlight Card */}
      <main className="grid min-h-0 flex-1 grid-cols-12 overflow-hidden">
        {/* Left 1/3 (4 cols): Top 10 */}
        <aside
          aria-label={VI.tv.top10Heading}
          className="col-span-4 flex min-h-0 min-w-0 flex-col overflow-hidden border-r border-meta-charcoal/70 bg-meta-ink-deep p-4"
        >
          <div className="mb-3 flex shrink-0 items-center justify-between px-1">
            <h1 className="text-[12px] font-bold tracking-widest text-meta-stone uppercase">
              {VI.tv.top10Heading}
            </h1>
            <span className="text-[12px] font-bold text-meta-stone">
              {top10.length > 0 ? `${activeIndex + 1} / ${top10.length}` : '0 / 0'}
            </span>
          </div>

          <ol className="grid min-h-0 min-w-0 flex-1 grid-rows-10 gap-1.5 overflow-hidden">
            {top10.map((post, idx) => {
              const isActive = idx === activeIndex;
              return (
                <li key={post.id} className="min-h-0 min-w-0 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => {
                      elapsedMsRef.current = 0;
                      setProgressPct(0);
                      setActiveIndex(idx);
                    }}
                    className={`flex h-full w-full min-w-0 items-center gap-3 overflow-hidden rounded-[16px] border px-3 py-1.5 text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'border-meta-primary-soft bg-meta-primary/25'
                        : 'border-meta-charcoal/50 bg-meta-ink hover:border-meta-steel'
                    }`}
                  >
                    <span
                      className={`flex h-7 w-8 shrink-0 items-center justify-center rounded-[100px] text-[12px] font-bold ${
                        isActive
                          ? 'bg-meta-primary text-meta-canvas'
                          : 'bg-meta-charcoal/70 text-meta-hairline'
                      }`}
                    >
                      #{idx + 1}
                    </span>

                    {post.images[0] ? (
                      <img
                        src={post.images[0]}
                        alt=""
                        className="h-11 w-11 shrink-0 rounded-[8px] bg-meta-ink-deep object-cover"
                      />
                    ) : (
                      <div
                        aria-hidden="true"
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] bg-meta-charcoal/60 text-[12px] font-bold text-meta-stone"
                      >
                        {post.type === 'video' ? '▶' : 'Aa'}
                      </div>
                    )}

                    <div className="min-w-0 flex-1 overflow-hidden">
                      <p className="truncate font-bold text-meta-canvas tv-rank-title">
                        {post.text.trim() || post.groupName}
                      </p>
                      <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2 text-[12px] text-meta-stone">
                        <span className="min-w-0 truncate font-semibold text-meta-primary-soft">
                          {post.groupName}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-meta-hairline">
                          👍 {formatMetric(post.reactions)} · 💬 {formatMetric(post.comments)}
                        </span>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-[100px] px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                        isActive
                          ? 'bg-meta-warning text-meta-ink-deep'
                          : 'bg-meta-charcoal/80 text-meta-warning'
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

        {/* Right 2/3 (8 cols): Meta rounded-[32px] Spotlight Card */}
        <section className="col-span-8 flex min-h-0 min-w-0 flex-col justify-between overflow-hidden bg-meta-ink-deep p-6">
          {!currentPost ? (
            <div className="flex flex-1 items-center justify-center rounded-[32px] border border-meta-charcoal/70 bg-meta-ink p-8">
              <p className="tv-spotlight-body text-meta-stone">{VI.tv.empty}</p>
            </div>
          ) : (
            <>
              <article className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[32px] border border-meta-charcoal/70 bg-meta-ink p-7">
                {/* Post Header (Author names intentionally hidden per spec) */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-meta-charcoal/70 pb-4">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <span className="flex h-12 min-w-12 shrink-0 items-center justify-center rounded-[100px] bg-meta-primary px-4 text-[22px] font-bold text-meta-canvas">
                      #{activeIndex + 1}
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-[24px] font-medium text-meta-canvas xl:text-[30px]">
                        {currentPost.groupName}
                      </h2>
                      <p className="tv-meta-text mt-0.5 text-meta-stone">
                        {formatRelativeAgeVi(currentPost.postedAt ?? currentPost.firstSeenAt)}
                        {currentPost.repostGroupCount > 1
                          ? ` · ${VI.tv.repostCount(currentPost.repostGroupCount)}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {/* Pill engagement metrics */}
                  <div className="flex shrink-0 items-center gap-2.5 text-[20px] font-bold text-meta-canvas">
                    <span className="inline-flex items-center gap-2 rounded-[100px] bg-meta-ink-deep border border-meta-charcoal px-4 py-2">
                      <span>👍</span>
                      <span>{formatMetric(currentPost.reactions)}</span>
                    </span>
                    <span className="inline-flex items-center gap-2 rounded-[100px] bg-meta-ink-deep border border-meta-charcoal px-4 py-2">
                      <span>💬</span>
                      <span>{formatMetric(currentPost.comments)}</span>
                    </span>
                    <span className="inline-flex items-center gap-2 rounded-[100px] bg-meta-ink-deep border border-meta-charcoal px-4 py-2">
                      <span>↗</span>
                      <span>{formatMetric(currentPost.shares)}</span>
                    </span>
                  </div>
                </div>

                {/* Spotlight Content: Photography-first rounded-[24px] frame + >=28px Vietnamese body */}
                <div className="grid min-h-0 min-w-0 flex-1 grid-cols-12 gap-6 overflow-hidden pt-5">
                  {currentPost.images.length > 0 && (
                    <div className="col-span-5 flex min-h-0 min-w-0 items-center justify-center overflow-hidden rounded-[24px] bg-meta-ink-deep p-3">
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
                    } flex min-h-0 min-w-0 flex-col justify-center overflow-hidden rounded-[24px] bg-meta-ink-deep/60 px-6 py-5`}
                  >
                    <p className="tv-spotlight-body line-clamp-7 break-words whitespace-pre-wrap font-normal text-meta-canvas">
                      {currentPost.text.trim() || VI.explore.drawer.noText}
                    </p>
                  </div>
                </div>
              </article>

              {/* Compact Bottom Strip: Hints + QR Card + Meta Cobalt Progress Bar */}
              <footer className="mt-4 shrink-0 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <p className="tv-meta-text truncate text-meta-stone">
                    {VI.tv.controlsHint}
                  </p>
                  <div className="flex shrink-0 items-center gap-4 rounded-[24px] border border-meta-charcoal/70 bg-meta-ink px-5 py-2.5">
                    <div className="text-right">
                      <p className="text-[16px] font-bold text-meta-canvas">{VI.tv.scanQr}</p>
                      <p className="mt-0.5 inline-block rounded-[100px] bg-meta-warning px-2.5 py-0.5 text-[12px] font-bold text-meta-ink-deep">
                        Điểm nóng: {currentPost.hotScore.toFixed(1)}
                      </p>
                    </div>
                    <QrCodeSvg
                      value={currentPost.url}
                      label={VI.tv.scanQr}
                      className="h-20 w-20 shrink-0 overflow-hidden rounded-[16px] bg-meta-canvas p-1.5"
                    />
                  </div>
                </div>

                <div
                  role="progressbar"
                  aria-valuenow={Math.round(progressPct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-1.5 w-full overflow-hidden rounded-[100px] bg-meta-charcoal"
                >
                  <div
                    className="h-full rounded-[100px] bg-meta-primary transition-[width] duration-200 ease-linear"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </footer>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
