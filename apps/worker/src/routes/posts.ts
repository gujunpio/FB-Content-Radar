import {
  FEED_WINDOW_DAYS,
  FEED_WINDOW_HOURS,
  FeedWindowSchema,
  PatchPostSchema,
  PostTypeSchema,
  TvTopLimitSchema,
  type FeedWindow,
  type TvTopLimit,
} from '@group-trend-radar/shared';
import { Hono } from 'hono';
import {
  extractTokenFromRequest,
  getSessionUser,
  requireUser,
  verifyApiToken,
  type AppEnv,
} from '../lib/auth.js';
import { resolveScopeAndProgress } from '../lib/scope.js';
import { getSettingJson } from '../lib/settings.js';

interface RankedPostRow {
  id: string;
  fb_post_id: string;
  group_id: string;
  group_name: string;
  group_fb_url?: string;
  group_tags: string;
  url: string;
  author_name: string | null;
  text: string;
  text_hash: string | null;
  type: string;
  posted_at: string | null;
  reactions: number | null;
  comments: number | null;
  shares: number | null;
  hot_score: number;
  prev_total_engagement?: number | null;
  engagement_growth?: number;
  first_seen_at: string;
  last_seen_at: string;
  pinned: number;
  hidden: number;
}

interface ImageRow {
  post_id: string;
  r2_key: string;
  position: number;
}

export interface SerializedRankedPost {
  id: string;
  fbPostId: string;
  groupId: string;
  groupName: string;
  groupTags: string[];
  url: string;
  authorName: string | null;
  text: string;
  textHash: string | null;
  type: string;
  postedAt: string | null;
  reactions: number | null;
  comments: number | null;
  shares: number | null;
  hotScore: number;
  totalEngagement: number;
  engagementGrowth: number;
  firstSeenAt: string;
  lastSeenAt: string;
  pinned: boolean;
  hidden: boolean;
  repostGroupCount: number;
  images: string[];
}

const DEFAULT_MAX_POSTS_PER_GROUP_TOP_20 = 3;

/**
 * Collapse reposts sharing the same normalized text_hash (showing distinct group count)
 * and enforce per-group diversity cap in Top 20 when viewing multi-group feeds.
 */
function collapseAndCapRankedPosts(
  rows: readonly RankedPostRow[],
  imagesByPost: Map<string, string[]>,
  options: {
    hideAuthorName: boolean;
    applyTop20GroupCap: boolean;
    maxPerGroupInTop20?: number;
    limit: number;
  },
): SerializedRankedPost[] {
  const groupsByTextHash = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.text_hash) {
      continue;
    }
    const set = groupsByTextHash.get(row.text_hash) ?? new Set<string>();
    set.add(row.group_id);
    groupsByTextHash.set(row.text_hash, set);
  }

  const seenTextHashes = new Set<string>();
  const countPerGroupInTop20 = new Map<string, number>();
  const maxPerGroup = options.maxPerGroupInTop20 ?? DEFAULT_MAX_POSTS_PER_GROUP_TOP_20;
  const out: SerializedRankedPost[] = [];

  for (const row of rows) {
    if (out.length >= options.limit) {
      break;
    }

    if (row.text_hash) {
      if (seenTextHashes.has(row.text_hash)) {
        continue;
      }
      seenTextHashes.add(row.text_hash);
    }

    if (options.applyTop20GroupCap && out.length < 20) {
      const currentGroupCount = countPerGroupInTop20.get(row.group_id) ?? 0;
      if (currentGroupCount >= maxPerGroup) {
        continue;
      }
      countPerGroupInTop20.set(row.group_id, currentGroupCount + 1);
    }

    let groupTags: string[] = [];
    try {
      groupTags = JSON.parse(row.group_tags) as string[];
    } catch {
      groupTags = [];
    }

    const repostGroupCount = row.text_hash ? (groupsByTextHash.get(row.text_hash)?.size ?? 1) : 1;

    const totalEngagement =
      Math.max(0, row.reactions ?? 0) +
      Math.max(0, row.comments ?? 0) +
      Math.max(0, row.shares ?? 0);

    out.push({
      id: row.id,
      fbPostId: row.fb_post_id,
      groupId: row.group_id,
      groupName: row.group_name,
      groupTags,
      url: row.url,
      authorName: options.hideAuthorName ? null : row.author_name,
      text: row.text,
      textHash: row.text_hash,
      type: row.type,
      postedAt: row.posted_at,
      reactions: row.reactions,
      comments: row.comments,
      shares: row.shares,
      hotScore: totalEngagement,
      totalEngagement,
      engagementGrowth: Number(row.engagement_growth ?? 0),
      firstSeenAt: row.first_seen_at,
      lastSeenAt: row.last_seen_at,
      pinned: row.pinned === 1,
      hidden: row.hidden === 1,
      repostGroupCount,
      images: imagesByPost.get(row.id) ?? [],
    });
  }

  return out;
}

/**
 * Normalize Vietnamese text for accent-insensitive and case-insensitive search.
 * Solves SQLite LIKE's ASCII-only case folding (where 'Ả' != 'ả' and 'Đ' != 'đ').
 */
function normalizeSearchVi(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const D1_MAX_IN_PARAMS = 50;

async function loadImagesByPostIds(
  db: D1Database,
  postIds: readonly string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (postIds.length === 0) {
    return map;
  }

  // Cloudflare D1 enforces a 100 bound-parameter limit per SQL query; chunk safely in slices of 50.
  for (let i = 0; i < postIds.length; i += D1_MAX_IN_PARAMS) {
    const chunk = postIds.slice(i, i + D1_MAX_IN_PARAMS);
    const placeholders = chunk.map(() => '?').join(',');
    const { results } = await db
      .prepare(
        `SELECT post_id, r2_key, position
         FROM post_images
         WHERE post_id IN (${placeholders})
         ORDER BY position ASC`,
      )
      .bind(...chunk)
      .all<ImageRow>();

    for (const row of results) {
      const list = map.get(row.post_id) ?? [];
      list.push(`/api/images/${row.r2_key}`);
      map.set(row.post_id, list);
    }
  }
  return map;
}

export function createPostAndFeedRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  /**
   * GET /api/images/:key
   * Streams cached R2 post images without buffering.
   */
  app.get('/images/*', async (c) => {
    const prefix = '/api/images/';
    const pathname = new URL(c.req.url).pathname;
    const key = pathname.startsWith(prefix) ? decodeURIComponent(pathname.slice(prefix.length)) : '';
    if (!key || key.includes('..') || !key.startsWith('posts/')) {
      return c.json({ error: 'Invalid image key' }, 400);
    }

    const object = await c.env.IMAGES.get(key);
    if (!object || !object.body) {
      return c.json({ error: 'Image not found' }, 404);
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('etag', object.httpEtag);
    if (!headers.has('cache-control')) {
      headers.set('cache-control', 'public, max-age=2592000, immutable');
    }

    return new Response(object.body, { headers });
  });

  /**
   * GET /api/tv/feed (Public read-only TV feed; optional ?token= validated if supplied)
   * Respects active_scope (all / saved group list / single group), supports Top 10/20/30/50
   * and 24h/3d/7d/14d/30d windows, hides author names, and returns live scan progress & group list.
   */
  app.get('/tv/feed', async (c) => {
    const providedToken = extractTokenFromRequest(c, true);
    if (providedToken) {
      const verified = await verifyApiToken(c.env.DB, providedToken, 'tv');
      if (!verified) {
        return c.json({ error: 'Invalid or revoked tv token' }, 401);
      }
    }

    const tvSettings = await getSettingJson<{
      window?: string;
      intervalSeconds?: number;
      topLimit?: number;
    }>(c.env.DB, 'tv');

    const requestedWindow = c.req.query('window') ?? tvSettings?.window ?? '30d';
    const windowParsed = FeedWindowSchema.safeParse(requestedWindow);
    const windowKey: FeedWindow = windowParsed.success ? windowParsed.data : '30d';

    const requestedLimitRaw = Number.parseInt(
      c.req.query('limit') ?? String(tvSettings?.topLimit ?? 20),
      10,
    );
    const limitParsed = TvTopLimitSchema.safeParse(requestedLimitRaw);
    const topLimit: TvTopLimit = limitParsed.success ? limitParsed.data : 20;

    const queryListId = c.req.query('listId')?.trim() || null;
    const queryGroupId = c.req.query('groupId')?.trim() || null;
    const override = queryGroupId
      ? { mode: 'group' as const, groupId: queryGroupId }
      : queryListId
        ? { mode: 'list' as const, listId: queryListId }
        : undefined;

    const { scope, progress } = await resolveScopeAndProgress(c.env.DB, override);

    const cutoffIso = new Date(
      Date.now() - FEED_WINDOW_HOURS[windowKey] * 3_600_000,
    ).toISOString();

    let scopeJoin = '';
    let scopeWhere = '';
    const bindings: unknown[] = [cutoffIso];

    if (scope.mode === 'list' && scope.listId) {
      scopeJoin = 'INNER JOIN group_list_members m ON m.group_id = p.group_id';
      scopeWhere = 'AND m.list_id = ?';
      bindings.push(scope.listId);
    } else if (scope.mode === 'group' && scope.groupId) {
      scopeWhere = 'AND p.group_id = ?';
      bindings.push(scope.groupId);
    }

    const { results } = await c.env.DB.prepare(
      `SELECT p.*, g.name AS group_name, g.tags AS group_tags
       FROM posts p
       INNER JOIN groups g ON g.id = p.group_id
       ${scopeJoin}
       WHERE p.hidden = 0
         AND COALESCE(p.posted_at, p.first_seen_at) >= ?
         ${scopeWhere}
       ORDER BY p.pinned DESC, (COALESCE(p.reactions, 0) + COALESCE(p.comments, 0) + COALESCE(p.shares, 0)) DESC, COALESCE(p.posted_at, p.first_seen_at) DESC
       LIMIT 250`,
    )
      .bind(...bindings)
      .all<RankedPostRow>();

    // Only enforce 3-posts-per-group diversity cap when multiple groups are present
    const distinctGroupCount = new Set(results.map((r) => r.group_id)).size;
    const applyGroupCap = scope.mode !== 'group' && distinctGroupCount > 1;
    const collapsed = collapseAndCapRankedPosts(results, new Map(), {
      hideAuthorName: true,
      applyTop20GroupCap: applyGroupCap,
      maxPerGroupInTop20: DEFAULT_MAX_POSTS_PER_GROUP_TOP_20,
      limit: topLimit,
    });

    const imagesByPost = await loadImagesByPostIds(
      c.env.DB,
      collapsed.map((p) => p.id),
    );
    const posts = collapsed.map((p) => ({ ...p, images: imagesByPost.get(p.id) ?? [] }));

    const collector = await c.env.DB.prepare(
      `SELECT last_heartbeat_at, mode, status, stop_reason FROM collector_state WHERE id = 'primary'`,
    ).first<{
      last_heartbeat_at: string;
      mode: string;
      status: string;
      stop_reason: string | null;
    }>();

    return c.json({
      window: windowKey,
      windowDays: FEED_WINDOW_DAYS[windowKey],
      topLimit,
      intervalSeconds: tvSettings?.intervalSeconds ?? 20,
      updatedAt: new Date().toISOString(),
      scope,
      progress,
      collector: collector
        ? {
            lastHeartbeatAt: collector.last_heartbeat_at,
            mode: collector.mode,
            status: collector.status,
            stopReason: collector.stop_reason,
          }
        : null,
      posts,
    });
  });

  /**
   * GET /api/posts?window&listId&tag&group&type&q&sort&includeHidden
   * Publicly accessible for external Explore visitors (unauthenticated visitors always see hidden=0).
   */
  app.get('/posts', async (c) => {
    const sessionUser = await getSessionUser(c);
    const hasBootstrap = Boolean(
      c.env.ADMIN_BOOTSTRAP_TOKEN &&
        c.req.header('Authorization') === `Bearer ${c.env.ADMIN_BOOTSTRAP_TOKEN}`,
    );
    const isAuthenticated = Boolean(sessionUser || hasBootstrap);

    const windowParsed = FeedWindowSchema.safeParse(c.req.query('window') ?? '7d');
    const windowKey: FeedWindow = windowParsed.success ? windowParsed.data : '7d';
    const listId = c.req.query('listId')?.trim();
    const tag = c.req.query('tag')?.trim();
    const groupId = c.req.query('group')?.trim();
    const typeRaw = c.req.query('type')?.trim();
    const q = c.req.query('q')?.trim();
    const sort = c.req.query('sort')?.trim() ?? 'hot';
    const includeHidden = isAuthenticated && c.req.query('includeHidden') === 'true';

    const cutoffIso = new Date(
      Date.now() - FEED_WINDOW_HOURS[windowKey] * 3_600_000,
    ).toISOString();

    let extraJoin = '';
    const conditions: string[] = ['COALESCE(p.posted_at, p.first_seen_at) >= ?'];
    const bindings: unknown[] = [cutoffIso];

    if (!includeHidden) {
      conditions.push('p.hidden = 0');
    }
    if (listId && !groupId) {
      extraJoin = 'INNER JOIN group_list_members m ON m.group_id = p.group_id';
      conditions.push('m.list_id = ?');
      bindings.push(listId);
    }
    if (groupId) {
      conditions.push('p.group_id = ?');
      bindings.push(groupId);
    }
    if (typeRaw) {
      const typeParsed = PostTypeSchema.safeParse(typeRaw);
      if (!typeParsed.success) {
        return c.json({ error: 'Invalid post type filter' }, 400);
      }
      conditions.push('p.type = ?');
      bindings.push(typeParsed.data);
    }
    if (tag) {
      conditions.push('g.tags LIKE ?');
      bindings.push(`%"${tag}"%`);
    }

    let orderBy =
      'p.pinned DESC, (COALESCE(p.reactions, 0) + COALESCE(p.comments, 0) + COALESCE(p.shares, 0)) DESC, COALESCE(p.posted_at, p.first_seen_at) DESC';
    if (sort === 'newest') {
      orderBy = 'COALESCE(p.posted_at, p.first_seen_at) DESC';
    } else if (sort === 'growth') {
      orderBy =
        'p.pinned DESC, p.engagement_growth DESC, (COALESCE(p.reactions, 0) + COALESCE(p.comments, 0) + COALESCE(p.shares, 0)) DESC';
    }

    const sqlLimit = q ? 500 : 200;
    const { results: rawResults } = await c.env.DB.prepare(
      `SELECT p.*, g.name AS group_name, g.fb_url AS group_fb_url, g.tags AS group_tags
       FROM posts p
       INNER JOIN groups g ON g.id = p.group_id
       ${extraJoin}
       WHERE ${conditions.join(' AND ')}
       ORDER BY ${orderBy}
       LIMIT ${sqlLimit}`,
    )
      .bind(...bindings)
      .all<RankedPostRow>();

    // Accent- and case-insensitive Vietnamese search across scraped group names, post text, author, and URL
    const normalizedQ = q ? normalizeSearchVi(q) : '';
    const queryTerms = normalizedQ ? normalizedQ.split(' ').filter(Boolean) : [];
    const results =
      queryTerms.length === 0
        ? rawResults
        : rawResults.filter((row) => {
            const haystack = normalizeSearchVi(
              `${row.group_name} ${row.text} ${row.author_name ?? ''} ${row.group_fb_url ?? ''}`,
            );
            return queryTerms.every((term) => haystack.includes(term));
          });

    const distinctGroupCount = new Set(results.map((r) => r.group_id)).size;
    const collapsed = collapseAndCapRankedPosts(results, new Map(), {
      hideAuthorName: false,
      applyTop20GroupCap: sort === 'hot' && !groupId && distinctGroupCount > 1,
      limit: 60,
    });

    const imagesByPost = await loadImagesByPostIds(
      c.env.DB,
      collapsed.map((p) => p.id),
    );
    const posts = collapsed.map((p) => ({ ...p, images: imagesByPost.get(p.id) ?? [] }));

    const scopeOverride = groupId
      ? { mode: 'group' as const, groupId }
      : listId
        ? { mode: 'list' as const, listId }
        : undefined;
    const { scope, progress } = await resolveScopeAndProgress(c.env.DB, scopeOverride);

    return c.json({
      window: windowKey,
      windowDays: FEED_WINDOW_DAYS[windowKey],
      sort,
      updatedAt: new Date().toISOString(),
      scope,
      progress,
      posts,
    });
  });

  /**
   * GET /api/posts/:id (public read for Explore drawer)
   */
  app.get('/posts/:id', async (c) => {
    const id = c.req.param('id');
    const row = await c.env.DB.prepare(
      `SELECT p.*, g.name AS group_name, g.tags AS group_tags
       FROM posts p
       INNER JOIN groups g ON g.id = p.group_id
       WHERE p.id = ? AND p.hidden = 0`,
    )
      .bind(id)
      .first<RankedPostRow>();

    if (!row) {
      return c.json({ error: 'Post not found' }, 404);
    }

    const imagesByPost = await loadImagesByPostIds(c.env.DB, [row.id]);
    const snapshots = await c.env.DB.prepare(
      `SELECT captured_at, reactions, comments, shares
       FROM metric_snapshots
       WHERE post_id = ?
       ORDER BY captured_at DESC
       LIMIT 20`,
    )
      .bind(row.id)
      .all<{ captured_at: string; reactions: number | null; comments: number | null; shares: number | null }>();

    const [serialized] = collapseAndCapRankedPosts([row], imagesByPost, {
      hideAuthorName: false,
      applyTop20GroupCap: false,
      limit: 1,
    });

    return c.json({
      post: serialized,
      snapshots: snapshots.results,
    });
  });

  /**
   * PATCH /api/posts/:id { pinned?, hidden? } (authenticated)
   */
  app.patch('/posts/:id', requireUser(), async (c) => {
    const id = c.req.param('id');
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = PatchPostSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const existing = await c.env.DB.prepare('SELECT id, pinned, hidden FROM posts WHERE id = ?')
      .bind(id)
      .first<{ id: string; pinned: number; hidden: number }>();

    if (!existing) {
      return c.json({ error: 'Post not found' }, 404);
    }

    const nextPinned =
      parsed.data.pinned !== undefined ? (parsed.data.pinned ? 1 : 0) : existing.pinned;
    const nextHidden =
      parsed.data.hidden !== undefined ? (parsed.data.hidden ? 1 : 0) : existing.hidden;

    await c.env.DB.prepare('UPDATE posts SET pinned = ?, hidden = ? WHERE id = ?')
      .bind(nextPinned, nextHidden, id)
      .run();

    return c.json({ ok: true, id, pinned: nextPinned === 1, hidden: nextHidden === 1 });
  });

  return app;
}
