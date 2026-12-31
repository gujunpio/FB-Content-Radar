import type { FeedWindow } from '@group-trend-radar/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PostDetailDialog } from '../components/PostDetailDialog.js';
import {
  api,
  type AuthUser,
  type GroupItem,
  type GroupListItem,
  type RankedPostItem,
  type ScopeProgressInfo,
} from '../lib/api.js';
import { formatEtaVi, formatMetric, formatRelativeAgeVi, formatVnTime } from '../lib/format.js';
import { VI } from '../vi.js';

const AUTO_REFRESH_MS = 60_000; // 60 seconds silent auto-refresh for Explore visitors

interface ExplorePageProps {
  user: AuthUser | null;
}

export function ExplorePage({ user }: ExplorePageProps) {
  const [windowKey, setWindowKey] = useState<FeedWindow>('7d');
  const [listId, setListId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [tag, setTag] = useState('');
  const [type, setType] = useState('');
  const [sort, setSort] = useState('hot');
  const [q, setQ] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [groupLists, setGroupLists] = useState<GroupListItem[]>([]);
  const [progress, setProgress] = useState<ScopeProgressInfo | null>(null);
  const [posts, setPosts] = useState<RankedPostItem[]>([]);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [selectedPost, setSelectedPost] = useState<RankedPostItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const visibleGroups = useMemo(() => {
    if (!listId) return groups;
    const chosenList = groupLists.find((l) => l.id === listId);
    if (!chosenList) return groups;
    const memberSet = new Set(chosenList.groupIds);
    return groups.filter((g) => memberSet.has(g.id));
  }, [groups, groupLists, listId]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const g of visibleGroups) {
      for (const t of g.tags) {
        set.add(t);
      }
    }
    return Array.from(set).sort();
  }, [visibleGroups]);

  useEffect(() => {
    void (async () => {
      try {
        const [groupsRes, listsRes] = await Promise.all([
          api.getGroups(),
          api.getGroupLists(),
        ]);
        setGroups(groupsRes.groups);
        setGroupLists(listsRes.lists);
        setProgress(listsRes.progress);
      } catch {
        // non-fatal for filter options
      }
    })();
  }, []);

  const loadPosts = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await api.getPosts({
          window: windowKey,
          listId: listId || undefined,
          group: groupId || undefined,
          tag: tag || undefined,
          type: type || undefined,
          sort,
          q: q.trim() || undefined,
        });
        setPosts(res.posts);
        setLastRefreshedAt(res.updatedAt);
        if (res.progress) {
          setProgress(res.progress);
        }
      } catch {
        if (!silent) {
          setError(VI.common.errorGeneric);
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [windowKey, listId, groupId, tag, type, sort, q],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPosts(false);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadPosts]);

  // Periodic silent auto-refresh so visitors never miss freshly scraped posts
  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadPosts(true);
      }
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [autoRefresh, loadPosts]);

  const handleListChange = (nextListId: string) => {
    setListId(nextListId);
    if (nextListId && groupId) {
      const target = groupLists.find((l) => l.id === nextListId);
      if (target && !target.groupIds.includes(groupId)) {
        setGroupId('');
      }
    }
  };

  const handleTogglePin = async (post: RankedPostItem) => {
    if (!user) return;
    const updated = await api.patchPost(post.id, { pinned: !post.pinned });
    setPosts((prev) =>
      prev.map((p) => (p.id === post.id ? { ...p, pinned: updated.pinned } : p)),
    );
    setSelectedPost((prev) => (prev?.id === post.id ? { ...prev, pinned: updated.pinned } : prev));
  };

  const handleToggleHide = async (post: RankedPostItem) => {
    if (!user) return;
    const updated = await api.patchPost(post.id, { hidden: !post.hidden });
    setPosts((prev) => prev.filter((p) => p.id !== post.id));
    setSelectedPost((prev) => (prev?.id === post.id ? { ...prev, hidden: updated.hidden } : prev));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-medium leading-[1.21] text-meta-ink-deep">
            {VI.explore.title}
          </h1>
          {lastRefreshedAt && (
            <p className="mt-0.5 text-[12px] text-meta-steel">
              {VI.explore.lastRefreshed(formatVnTime(lastRefreshedAt))} · {posts.length} bài viết trong{' '}
              {VI.explore.windows[windowKey]}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`min-h-10 rounded-[100px] border px-4 py-2 text-[13px] font-bold tracking-[-0.14px] transition-colors cursor-pointer ${
              autoRefresh
                ? 'border-meta-success/40 bg-meta-success/10 text-meta-success'
                : 'border-meta-hairline bg-meta-canvas text-meta-steel'
            }`}
          >
            {autoRefresh ? `● ${VI.explore.autoRefreshOn}` : VI.explore.autoRefreshOff}
          </button>
          <button
            type="button"
            onClick={() => void loadPosts(false)}
            className="min-h-10 rounded-[100px] border-2 border-[rgba(10,19,23,0.12)] bg-meta-canvas px-5 py-2 text-[14px] font-bold tracking-[-0.14px] text-meta-ink-deep hover:border-meta-ink-deep cursor-pointer"
          >
            {VI.common.refresh}
          </button>
        </div>
      </div>

      {/* Live Scan Status & Progress Strip */}
      {progress && progress.totalGroups > 0 && (
        <section
          aria-label="Tiến độ quét hiện tại"
          className="rounded-[20px] border border-meta-hairline-soft bg-meta-canvas px-5 py-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-[100px] bg-meta-surface-soft px-3 py-0.5 text-[12px] font-bold text-meta-ink-deep">
                Đang nạp trên hệ thống: {progress.scopeName}
              </span>
              <span className="font-bold text-meta-primary">
                Lượt {progress.currentRound} · {progress.scannedInCurrentRound}/{progress.totalGroups} nhóm ({progress.progressPct}%)
              </span>
              {progress.currentGroupName && (
                <span className="text-meta-steel">
                  · Đang quét:{' '}
                  <strong className="text-meta-ink">{progress.currentGroupName}</strong>
                  {typeof progress.currentGroupPostsCount === 'number'
                    ? ` (đã tìm thấy ${progress.currentGroupPostsCount} bài trong ${progress.maxPostAgeDays} ngày)`
                    : ''}
                </span>
              )}
            </div>
            <span className="text-[12px] text-meta-steel">
              Phạm vi quét: {progress.maxPostAgeDays} ngày · Tổng kho:{' '}
              <strong className="text-meta-ink">
                {progress.postsInScanWindow ?? posts.length} bài
              </strong>
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={progress.progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-2 h-1.5 w-full overflow-hidden rounded-[100px] bg-meta-surface-soft"
          >
            <div
              className="h-full rounded-[100px] bg-meta-primary transition-[width] duration-300"
              style={{ width: `${progress.progressPct}%` }}
            />
          </div>

          {progress.isInitialLoading && (
            <p className="mt-2 text-[12px] font-bold text-meta-attention">
              {VI.tv.newListLoading(formatEtaVi(progress.etaSeconds))}
            </p>
          )}
        </section>
      )}

      {/* DESIGN.md filter card + search-pill */}
      <section
        aria-label="Bộ lọc bài viết"
        className="grid grid-cols-1 gap-3.5 rounded-[24px] border border-meta-hairline-soft bg-meta-canvas p-5 sm:grid-cols-2 lg:grid-cols-6"
      >
        <div className="lg:col-span-2">
          <label htmlFor="filter-q" className="block text-[12px] font-bold text-meta-steel">
            {VI.explore.searchLabel}
          </label>
          <input
            id="filter-q"
            type="search"
            value={q}
            placeholder={VI.explore.searchPlaceholder}
            onChange={(e) => setQ(e.target.value)}
            className="mt-1.5 h-10 w-full rounded-[100px] border border-transparent bg-meta-surface-soft px-5 text-[14px] text-meta-ink placeholder:text-meta-steel focus:bg-meta-canvas"
          />
        </div>

        <div>
          <label htmlFor="filter-list" className="block text-[12px] font-bold text-meta-steel">
            {VI.explore.listLabel}
          </label>
          <select
            id="filter-list"
            value={listId}
            onChange={(e) => handleListChange(e.target.value)}
            className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
          >
            <option value="">{VI.explore.allLists}</option>
            {groupLists.map((list) => (
              <option key={list.id} value={list.id}>
                {list.name} ({list.memberCount})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="filter-group" className="block text-[12px] font-bold text-meta-steel">
            {VI.explore.groupLabel}
          </label>
          <select
            id="filter-group"
            value={groupId}
            onChange={(e) => setGroupId(e.target.value)}
            className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
          >
            <option value="">{VI.explore.allGroups}</option>
            {visibleGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="filter-window" className="block text-[12px] font-bold text-meta-steel">
            {VI.explore.windowLabel}
          </label>
          <select
            id="filter-window"
            value={windowKey}
            onChange={(e) => setWindowKey(e.target.value as FeedWindow)}
            className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
          >
            <option value="24h">{VI.explore.windows['24h']}</option>
            <option value="3d">{VI.explore.windows['3d']}</option>
            <option value="7d">{VI.explore.windows['7d']}</option>
            <option value="14d">{VI.explore.windows['14d']}</option>
            <option value="30d">{VI.explore.windows['30d']}</option>
          </select>
        </div>

        <div>
          <label htmlFor="filter-sort" className="block text-[12px] font-bold text-meta-steel">
            {VI.explore.sortLabel}
          </label>
          <select
            id="filter-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
          >
            <option value="hot">{VI.explore.sorts.hot}</option>
            <option value="growth">{VI.explore.sorts.growth}</option>
            <option value="newest">{VI.explore.sorts.newest}</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-4 border-t border-meta-hairline-soft pt-3.5 sm:col-span-2 lg:col-span-6">
          <div className="flex items-center gap-2">
            <label htmlFor="filter-type" className="text-[12px] font-bold text-meta-steel">
              {VI.explore.typeLabel}:
            </label>
            <select
              id="filter-type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="h-9 rounded-[8px] border border-meta-hairline bg-meta-canvas px-2.5 text-[13px] text-meta-ink"
            >
              <option value="">{VI.explore.allTypes}</option>
              <option value="text">{VI.explore.types.text}</option>
              <option value="image">{VI.explore.types.image}</option>
              <option value="video">{VI.explore.types.video}</option>
              <option value="link">{VI.explore.types.link}</option>
            </select>
          </div>

          {allTags.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor="filter-tag" className="text-[12px] font-bold text-meta-steel">
                {VI.explore.tagLabel}:
              </label>
              <select
                id="filter-tag"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                className="h-9 rounded-[8px] border border-meta-hairline bg-meta-canvas px-2.5 text-[13px] text-meta-ink"
              >
                <option value="">{VI.explore.allTags}</option>
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </section>

      {error && (
        <div role="alert" className="rounded-[16px] border border-meta-critical/30 bg-meta-critical/10 p-4 text-[14px] font-bold text-meta-critical">
          {error}
        </div>
      )}

      {loading ? (
        <p className="py-10 text-center text-[14px] text-meta-steel">{VI.explore.loading}</p>
      ) : posts.length === 0 ? (
        <p className="rounded-[24px] border border-meta-hairline-soft bg-meta-canvas py-12 text-center text-[14px] text-meta-steel">
          {VI.explore.empty}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {posts.map((post, idx) => (
            <article
              key={post.id}
              className="flex flex-col justify-between rounded-[24px] border border-meta-hairline-soft bg-meta-canvas p-5 transition-colors hover:border-meta-hairline"
            >
              <div className="space-y-3.5">
                {/* Post card header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-meta-ink-deep text-[12px] font-bold text-meta-canvas">
                      #{idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-bold tracking-[-0.14px] text-meta-ink-deep">
                        {post.groupName}
                      </p>
                      <p className="truncate text-[12px] text-meta-steel">
                        {post.authorName ? `${post.authorName} · ` : ''}
                        {formatRelativeAgeVi(post.postedAt ?? post.firstSeenAt)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span
                      title="Tổng tương tác (Cảm xúc + Bình luận + Chia sẻ)"
                      className="rounded-[100px] bg-meta-surface-soft px-2.5 py-1 text-[12px] font-bold text-meta-primary"
                    >
                      Tổng {formatMetric(post.totalEngagement ?? Math.round(post.hotScore))}
                    </span>
                    {(post.engagementGrowth ?? 0) > 0 && (
                      <span
                        title="Tăng trưởng tương tác so với lần quét trước"
                        className="inline-flex items-center gap-0.5 rounded-[100px] bg-meta-success/15 px-2 py-0.5 text-[11px] font-bold text-meta-success"
                      >
                        ▲ +{formatMetric(post.engagementGrowth ?? 0)}
                      </span>
                    )}
                  </div>
                </div>

                {post.images[0] && (
                  <img
                    src={post.images[0]}
                    alt={post.groupName}
                    className="h-48 w-full rounded-[16px] bg-meta-surface-soft object-cover"
                    loading="lazy"
                  />
                )}

                <p className="line-clamp-4 text-[15px] leading-[1.5] tracking-[-0.15px] text-meta-ink">
                  {post.text.trim() || VI.explore.drawer.noText}
                </p>

                {(post.pinned || post.hidden || post.repostGroupCount > 1) && (
                  <div className="flex flex-wrap gap-1.5 text-[12px]">
                    {post.pinned && (
                      <span className="rounded-[100px] bg-meta-warning px-2.5 py-0.5 font-bold text-meta-ink-deep">
                        {VI.explore.pinnedBadge}
                      </span>
                    )}
                    {post.hidden && (
                      <span className="rounded-[100px] bg-meta-critical px-2.5 py-0.5 font-bold text-meta-canvas">
                        {VI.explore.hiddenBadge}
                      </span>
                    )}
                    {post.repostGroupCount > 1 && (
                      <span className="rounded-[100px] bg-meta-primary-soft/15 px-2.5 py-0.5 font-bold text-meta-primary">
                        {VI.explore.repostBadge(post.repostGroupCount)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-meta-hairline-soft pt-3.5 text-[13px] text-meta-charcoal">
                <div className="flex items-center gap-3 font-medium">
                  <span title={VI.explore.metrics.reactions}>👍 {formatMetric(post.reactions)}</span>
                  <span title={VI.explore.metrics.comments}>💬 {formatMetric(post.comments)}</span>
                  <span title={VI.explore.metrics.shares}>↗ {formatMetric(post.shares)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPost(post)}
                  className="min-h-9 rounded-[100px] bg-meta-ink-button px-4 py-1.5 text-[13px] font-bold tracking-[-0.14px] text-meta-canvas hover:bg-meta-charcoal transition-colors cursor-pointer"
                >
                  Chi tiết
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <PostDetailDialog
        post={selectedPost}
        canManage={Boolean(user)}
        onClose={() => setSelectedPost(null)}
        onTogglePin={handleTogglePin}
        onToggleHide={handleToggleHide}
      />
    </div>
  );
}
