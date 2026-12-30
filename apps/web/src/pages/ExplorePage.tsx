import type { FeedWindow } from '@group-trend-radar/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PostDetailDialog } from '../components/PostDetailDialog.js';
import { api, type GroupItem, type RankedPostItem } from '../lib/api.js';
import { formatMetric, formatRelativeAgeVi } from '../lib/format.js';
import { VI } from '../vi.js';

export function ExplorePage() {
  const [windowKey, setWindowKey] = useState<FeedWindow>('3d');
  const [groupId, setGroupId] = useState('');
  const [tag, setTag] = useState('');
  const [type, setType] = useState('');
  const [sort, setSort] = useState('hot');
  const [q, setQ] = useState('');
  const [includeHidden, setIncludeHidden] = useState(false);

  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [posts, setPosts] = useState<RankedPostItem[]>([]);
  const [selectedPost, setSelectedPost] = useState<RankedPostItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const g of groups) {
      for (const t of g.tags) {
        set.add(t);
      }
    }
    return Array.from(set).sort();
  }, [groups]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await api.getGroups();
        setGroups(res.groups);
      } catch {
        // non-fatal for filter options
      }
    })();
  }, []);

  const loadPosts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPosts({
        window: windowKey,
        group: groupId || undefined,
        tag: tag || undefined,
        type: type || undefined,
        sort,
        q: q.trim() || undefined,
        includeHidden,
      });
      setPosts(res.posts);
    } catch {
      setError(VI.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [windowKey, groupId, tag, type, sort, q, includeHidden]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPosts();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadPosts]);

  const handleTogglePin = async (post: RankedPostItem) => {
    const updated = await api.patchPost(post.id, { pinned: !post.pinned });
    setPosts((prev) =>
      prev.map((p) => (p.id === post.id ? { ...p, pinned: updated.pinned } : p)),
    );
    setSelectedPost((prev) => (prev?.id === post.id ? { ...prev, pinned: updated.pinned } : prev));
  };

  const handleToggleHide = async (post: RankedPostItem) => {
    const updated = await api.patchPost(post.id, { hidden: !post.hidden });
    setPosts((prev) =>
      includeHidden
        ? prev.map((p) => (p.id === post.id ? { ...p, hidden: updated.hidden } : p))
        : prev.filter((p) => p.id !== post.id),
    );
    setSelectedPost((prev) => (prev?.id === post.id ? { ...prev, hidden: updated.hidden } : prev));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-medium leading-[1.21] text-meta-ink-deep">
          {VI.explore.title}
        </h1>
        <button
          type="button"
          onClick={() => void loadPosts()}
          className="min-h-10 rounded-[100px] border-2 border-[rgba(10,19,23,0.12)] bg-meta-canvas px-5 py-2 text-[14px] font-bold tracking-[-0.14px] text-meta-ink-deep hover:border-meta-ink-deep cursor-pointer"
        >
          {VI.common.refresh}
        </button>
      </div>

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
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="filter-tag" className="block text-[12px] font-bold text-meta-steel">
            {VI.explore.tagLabel}
          </label>
          <select
            id="filter-tag"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            className="mt-1.5 h-11 w-full rounded-[8px] border border-meta-hairline bg-meta-canvas px-3 text-[14px] text-meta-ink"
          >
            <option value="">{VI.explore.allTags}</option>
            {allTags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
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
            <option value="newest">{VI.explore.sorts.newest}</option>
            <option value="engagement">{VI.explore.sorts.engagement}</option>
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

          <label
            htmlFor="filter-hidden"
            className="inline-flex items-center gap-2 text-[13px] font-medium text-meta-charcoal cursor-pointer"
          >
            <input
              id="filter-hidden"
              type="checkbox"
              checked={includeHidden}
              onChange={(e) => setIncludeHidden(e.target.checked)}
              className="h-4 w-4 accent-meta-fb-blue"
            />
            {VI.explore.showHidden}
          </label>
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
                  <span className="shrink-0 rounded-[100px] bg-meta-surface-soft px-2.5 py-1 text-[12px] font-bold text-meta-primary">
                    {post.hotScore.toFixed(1)}
                  </span>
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
        onClose={() => setSelectedPost(null)}
        onTogglePin={handleTogglePin}
        onToggleHide={handleToggleHide}
      />
    </div>
  );
}
