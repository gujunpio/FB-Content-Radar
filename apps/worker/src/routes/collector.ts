import {
  CollectorHeartbeatSchema,
  IngestBatchSchema,
  TIER_INTERVAL_HOURS,
  computeEngagement,
  computeHotScore,
  computeTextHash,
  type GroupTier,
} from '@group-trend-radar/shared';
import { Hono } from 'hono';
import { requireApiToken, type AppEnv } from '../lib/auth.js';
import { copyPostImagesToR2, type ImageFetcher } from '../lib/images.js';
import { resolveScopeAndProgress } from '../lib/scope.js';
import { getScoringConfig } from '../lib/settings.js';

interface GroupRow {
  id: string;
  fb_url: string;
  name: string;
  tier: GroupTier;
  median_engagement: number;
  last_scanned_at: string | null;
}

interface ExistingPostRow {
  id: string;
  fb_post_id: string;
  group_id: string;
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
  first_seen_at: string;
  last_seen_at: string;
}

interface SnapshotRow {
  captured_at: string;
  reactions: number | null;
  comments: number | null;
  shares: number | null;
}

export function createCollectorRoutes(options?: { imageFetcher?: ImageFetcher }): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('/collector/*', requireApiToken('ingest'));
  app.use('/ingest', requireApiToken('ingest'));

  /**
   * GET /api/collector/next
   * Respects active_scope (all / saved list / single group):
   * 1. Prioritizes never-scanned groups in scope, then due active groups (next_scan_at <= now).
   * 2. When ?continuous=1 is passed (default full-speed mode), if all groups in scope are scanned,
   *    round-robins to the active group in scope scanned longest ago.
   */
  app.get('/collector/next', async (c) => {
    const nowIso = new Date().toISOString();
    const continuous = c.req.query('continuous') === '1' || c.req.query('continuous') === 'true';

    const { scope, progress } = await resolveScopeAndProgress(c.env.DB);

    let scopeJoin = '';
    let scopeWhere = '';
    const scopeBindings: unknown[] = [];

    if (scope.mode === 'list' && scope.listId) {
      scopeJoin = 'INNER JOIN group_list_members m ON m.group_id = g.id';
      scopeWhere = 'AND m.list_id = ?';
      scopeBindings.push(scope.listId);
    } else if (scope.mode === 'group' && scope.groupId) {
      scopeWhere = 'AND g.id = ?';
      scopeBindings.push(scope.groupId);
    }

    type NextGroupRow = {
      id: string;
      fb_url: string;
      name: string;
      tags: string;
      tier: GroupTier;
      last_scanned_at: string | null;
      next_scan_at: string | null;
      fail_count: number;
    };

    let nextGroup = await c.env.DB.prepare(
      `SELECT g.id, g.fb_url, g.name, g.tags, g.tier, g.last_scanned_at, g.next_scan_at, g.fail_count
       FROM groups g
       ${scopeJoin}
       WHERE g.active = 1
         AND g.status = 'active'
         ${scopeWhere}
         AND (g.next_scan_at IS NULL OR g.next_scan_at <= ?)
       ORDER BY (g.last_scanned_at IS NOT NULL) ASC, (g.next_scan_at IS NOT NULL) ASC, g.next_scan_at ASC
       LIMIT 1`,
    )
      .bind(...scopeBindings, nowIso)
      .first<NextGroupRow>();

    const dueCountRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS count
       FROM groups g
       ${scopeJoin}
       WHERE g.active = 1
         AND g.status = 'active'
         ${scopeWhere}
         AND (g.next_scan_at IS NULL OR g.next_scan_at <= ?)`,
    )
      .bind(...scopeBindings, nowIso)
      .first<{ count: number }>();

    if (!nextGroup && continuous) {
      nextGroup = await c.env.DB.prepare(
        `SELECT g.id, g.fb_url, g.name, g.tags, g.tier, g.last_scanned_at, g.next_scan_at, g.fail_count
         FROM groups g
         ${scopeJoin}
         WHERE g.active = 1
           AND g.status = 'active'
           ${scopeWhere}
         ORDER BY (g.last_scanned_at IS NOT NULL) ASC, g.last_scanned_at ASC
         LIMIT 1`,
      )
        .bind(...scopeBindings)
        .first<NextGroupRow>();
    }

    const scopeProgress = {
      scopeName: progress.scopeName,
      totalGroups: progress.totalGroups,
      scannedGroups: progress.scannedGroups,
      scannedInCurrentRound: progress.scannedInCurrentRound,
      currentRound: progress.currentRound,
      progressPct: progress.progressPct,
      etaSeconds: progress.etaSeconds,
    };

    if (!nextGroup) {
      return c.json({ group: null, dueCount: 0, scopeProgress });
    }

    return c.json({
      group: {
        id: nextGroup.id,
        fbUrl: nextGroup.fb_url,
        name: nextGroup.name,
        tags: JSON.parse(nextGroup.tags) as string[],
        tier: nextGroup.tier,
        lastScannedAt: nextGroup.last_scanned_at,
        nextScanAt: nextGroup.next_scan_at,
        failCount: nextGroup.fail_count,
      },
      dueCount: dueCountRow?.count ?? 1,
      scopeProgress,
    });
  });

  /**
   * POST /api/collector/heartbeat
   * Persists collector mode, status, stopReason, and live scan progress telemetry.
   */
  app.post('/collector/heartbeat', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = CollectorHeartbeatSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const nowIso = new Date().toISOString();
    const stopReason = parsed.data.stopReason ?? null;
    const currentGroupId = parsed.data.currentGroupId ?? null;
    const currentGroupName = parsed.data.currentGroupName ?? null;
    const groupsScannedToday = parsed.data.groupsScannedToday ?? 0;
    const avgSecondsPerGroup = parsed.data.avgSecondsPerGroup ?? 30;
    const maxPostAgeDays = parsed.data.maxPostAgeDays ?? 14;

    await c.env.DB.prepare(
      `INSERT INTO collector_state (
         id, last_heartbeat_at, mode, status, stop_reason,
         current_group_id, current_group_name, groups_scanned_today,
         avg_seconds_per_group, max_post_age_days
       )
       VALUES ('primary', ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         last_heartbeat_at = excluded.last_heartbeat_at,
         mode = excluded.mode,
         status = excluded.status,
         stop_reason = excluded.stop_reason,
         current_group_id = excluded.current_group_id,
         current_group_name = excluded.current_group_name,
         groups_scanned_today = excluded.groups_scanned_today,
         avg_seconds_per_group = excluded.avg_seconds_per_group,
         max_post_age_days = excluded.max_post_age_days`,
    )
      .bind(
        nowIso,
        parsed.data.mode,
        parsed.data.status,
        stopReason,
        currentGroupId,
        currentGroupName,
        groupsScannedToday,
        avgSecondsPerGroup,
        maxPostAgeDays,
      )
      .run();

    console.log(
      JSON.stringify({
        event: 'collector_heartbeat',
        mode: parsed.data.mode,
        status: parsed.data.status,
        stopReason,
        currentGroupName,
        avgSecondsPerGroup,
      }),
    );

    return c.json({
      ok: true,
      lastHeartbeatAt: nowIso,
      mode: parsed.data.mode,
      status: parsed.data.status,
      stopReason,
    });
  });

  /**
   * POST /api/ingest
   * Strictly idempotent batch ingest (max 10 posts/request, Section 8).
   * Resending the same batch changes nothing in D1 or R2.
   */
  app.post('/ingest', async (c) => {
    const startedMs = Date.now();
    let d1RowsRead = 0;
    let d1RowsWritten = 0;
    let subrequests = 0;
    let r2BytesStored = 0;
    let imagesFetched = 0;
    let imagesStored = 0;
    let imagesSkipped = 0;
    const imageErrors: string[] = [];

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = IngestBatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const batch = parsed.data;
    const now = new Date();
    const nowIso = now.toISOString();

    // Look up group by ID or by matching Facebook URL suffix (e.g. groupKey)
    const groupQuery = await c.env.DB.prepare(
      'SELECT id, fb_url, name, tier, median_engagement, last_scanned_at FROM groups WHERE id = ? OR fb_url LIKE ? LIMIT 1',
    )
      .bind(batch.groupId, `%/groups/${batch.groupId}/%`)
      .all<GroupRow>();

    d1RowsRead += groupQuery.meta?.rows_read ?? 0;
    const group = groupQuery.results[0];
    if (!group) {
      return c.json({ error: `Unknown groupId: ${batch.groupId}` }, 404);
    }

    const scoringConfig = await getScoringConfig(c.env.DB);
    d1RowsRead += 1;

    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    for (const post of batch.posts) {
      const textHash = computeTextHash(post.text);

      const existingQuery = await c.env.DB.prepare(
        `SELECT id, fb_post_id, group_id, url, author_name, text, text_hash, type, posted_at,
                reactions, comments, shares, hot_score, first_seen_at, last_seen_at
         FROM posts
         WHERE fb_post_id = ?`,
      )
        .bind(post.fbPostId)
        .all<ExistingPostRow>();
      d1RowsRead += existingQuery.meta?.rows_read ?? 0;
      const existing = existingQuery.results[0];

      const postId = existing?.id ?? crypto.randomUUID();

      const latestSnapQuery = await c.env.DB.prepare(
        `SELECT captured_at, reactions, comments, shares
         FROM metric_snapshots
         WHERE post_id = ?
         ORDER BY captured_at DESC
         LIMIT 1`,
      )
        .bind(postId)
        .all<SnapshotRow>();
      d1RowsRead += latestSnapQuery.meta?.rows_read ?? 0;
      const latestSnap = latestSnapQuery.results[0];

      const fieldsUnchanged =
        existing !== undefined &&
        existing.url === post.url &&
        existing.author_name === post.authorName &&
        existing.text === post.text &&
        existing.text_hash === textHash &&
        existing.type === post.type &&
        existing.posted_at === post.postedAt &&
        existing.reactions === post.reactions &&
        existing.comments === post.comments &&
        existing.shares === post.shares;

      const metricsUnchanged =
        latestSnap !== undefined &&
        latestSnap.reactions === post.reactions &&
        latestSnap.comments === post.comments &&
        latestSnap.shares === post.shares;

      if (!fieldsUnchanged) {
        let prevE: number | null = null;
        let hoursBetween: number | null = null;
        if (latestSnap) {
          prevE = computeEngagement(
            {
              reactions: latestSnap.reactions,
              comments: latestSnap.comments,
              shares: latestSnap.shares,
            },
            scoringConfig,
          );
          const prevMs = Date.parse(latestSnap.captured_at);
          if (Number.isFinite(prevMs)) {
            hoursBetween = Math.max((now.getTime() - prevMs) / 3_600_000, 0);
          }
        }

        const firstSeenAt = existing?.first_seen_at ?? nowIso;
        const scoreResult = computeHotScore(
          {
            metrics: {
              reactions: post.reactions,
              comments: post.comments,
              shares: post.shares,
            },
            postedAt: post.postedAt,
            firstSeenAt,
            now,
            groupMedianE30d: group.median_engagement,
            previousEngagement: prevE,
            hoursBetweenSnapshots: hoursBetween,
          },
          scoringConfig,
        );

        if (!existing) {
          const insertRes = await c.env.DB.prepare(
            `INSERT INTO posts (
               id, fb_post_id, group_id, url, author_name, text, text_hash, type, posted_at,
               reactions, comments, shares, hot_score, first_seen_at, last_seen_at, pinned, hidden
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
          )
            .bind(
              postId,
              post.fbPostId,
              group.id,
              post.url,
              post.authorName,
              post.text,
              textHash,
              post.type,
              post.postedAt,
              post.reactions,
              post.comments,
              post.shares,
              scoreResult.score,
              firstSeenAt,
              nowIso,
            )
            .run();
          d1RowsWritten += insertRes.meta?.rows_written ?? 0;
          inserted += 1;
        } else {
          const updateRes = await c.env.DB.prepare(
            `UPDATE posts
             SET url = ?, author_name = ?, text = ?, text_hash = ?, type = ?, posted_at = ?,
                 reactions = ?, comments = ?, shares = ?, hot_score = ?, last_seen_at = ?
             WHERE id = ?`,
          )
            .bind(
              post.url,
              post.authorName,
              post.text,
              textHash,
              post.type,
              post.postedAt,
              post.reactions,
              post.comments,
              post.shares,
              scoreResult.score,
              nowIso,
              postId,
            )
            .run();
          d1RowsWritten += updateRes.meta?.rows_written ?? 0;
          updated += 1;
        }
      } else {
        skipped += 1;
      }

      // Insert a metric snapshot only on first sight or when at least one engagement metric changed
      if (!metricsUnchanged) {
        const snapRes = await c.env.DB.prepare(
          `INSERT OR IGNORE INTO metric_snapshots (post_id, captured_at, reactions, comments, shares)
           VALUES (?, ?, ?, ?, ?)`,
        )
          .bind(postId, nowIso, post.reactions, post.comments, post.shares)
          .run();
        d1RowsWritten += snapRes.meta?.rows_written ?? 0;
      }

      // Idempotently copy up to 2 images from Facebook CDN into R2
      if (post.imageUrls.length > 0) {
        const imgRes = await copyPostImagesToR2({
          db: c.env.DB,
          bucket: c.env.IMAGES,
          postId,
          imageUrls: post.imageUrls,
          fetcher: options?.imageFetcher,
        });
        imagesFetched += imgRes.fetched;
        imagesStored += imgRes.stored;
        imagesSkipped += imgRes.skipped;
        r2BytesStored += imgRes.bytesStored;
        subrequests += imgRes.fetched;
        d1RowsRead += imgRes.rowsRead;
        d1RowsWritten += imgRes.rowsWritten;
        imageErrors.push(...imgRes.errors);
      }
    }

    // Check existing scan_run to keep exact batch resends 100% write-free
    const existingScanQuery = await c.env.DB.prepare(
      'SELECT id, posts_count, parse_health FROM scan_runs WHERE id = ?',
    )
      .bind(batch.scanId)
      .all<{ id: string; posts_count: number; parse_health: number }>();
    d1RowsRead += existingScanQuery.meta?.rows_read ?? 0;
    const existingScan = existingScanQuery.results[0];

    const hasMutations = inserted > 0 || updated > 0 || imagesStored > 0;
    const idempotentReplay = existingScan !== undefined && !hasMutations;

    if (!existingScan) {
      const scanInsert = await c.env.DB.prepare(
        `INSERT INTO scan_runs (id, group_id, status, started_at, finished_at, posts_count, parse_health, error)
         VALUES (?, ?, 'completed', ?, ?, ?, ?, ?)`,
      )
        .bind(
          batch.scanId,
          group.id,
          nowIso,
          nowIso,
          batch.posts.length,
          batch.parseHealth,
          batch.posts.length === 0 ? (batch.emptyReason ?? 'empty_feed') : null,
        )
        .run();
      d1RowsWritten += scanInsert.meta?.rows_written ?? 0;

      const intervalHours = TIER_INTERVAL_HOURS[group.tier] ?? TIER_INTERVAL_HOURS.B;
      const nextScanIso = new Date(now.getTime() + intervalHours * 3_600_000).toISOString();

      // Treat already_seen / max_post_age empty scans as healthy (fail_count = 0),
      // while genuinely empty/private/failed scans increment fail_count AND still advance next_scan_at
      // so the collector queue never gets stuck repeating one broken group.
      const isBenignEmpty =
        batch.emptyReason === 'already_seen' || batch.emptyReason === 'max_post_age';
      const shouldIncrementFail = batch.posts.length === 0 && !isBenignEmpty;

      // Auto-upgrade fallback group names (numeric IDs or share-XXXX) when real Facebook title is available
      const isFallbackName =
        /^\d+$/.test(group.name.trim()) ||
        /^share-/i.test(group.name.trim()) ||
        group.fb_url.toLowerCase().includes(`/groups/${group.name.trim().toLowerCase()}/`);
      const nextGroupName =
        batch.groupName && batch.groupName.trim() && isFallbackName
          ? batch.groupName.trim()
          : group.name;

      const groupUpdate = await c.env.DB.prepare(
        shouldIncrementFail
          ? 'UPDATE groups SET name = ?, last_scanned_at = ?, next_scan_at = ?, fail_count = fail_count + 1 WHERE id = ?'
          : 'UPDATE groups SET name = ?, last_scanned_at = ?, next_scan_at = ?, fail_count = 0 WHERE id = ?',
      )
        .bind(nextGroupName, nowIso, nextScanIso, group.id)
        .run();
      d1RowsWritten += groupUpdate.meta?.rows_written ?? 0;
    } else if (hasMutations) {
      // Second distinct batch under the same scanId (e.g. posts 11-20 of a 20-post scan)
      const scanUpdate = await c.env.DB.prepare(
        `UPDATE scan_runs
         SET finished_at = ?, posts_count = posts_count + ?, parse_health = ?
         WHERE id = ?`,
      )
        .bind(nowIso, inserted + updated, batch.parseHealth, batch.scanId)
        .run();
      d1RowsWritten += scanUpdate.meta?.rows_written ?? 0;
    }

    const durationMs = Date.now() - startedMs;

    console.log(
      JSON.stringify({
        event: 'ingest_batch',
        scanId: batch.scanId,
        groupId: group.id,
        idempotentReplay,
        inserted,
        updated,
        skipped,
        imagesFetched,
        imagesStored,
        imagesSkipped,
        r2BytesStored,
        d1RowsRead,
        d1RowsWritten,
        subrequests,
        durationMs,
      }),
    );

    return c.json({
      ok: true,
      scanId: batch.scanId,
      groupId: group.id,
      idempotentReplay,
      inserted,
      updated,
      skipped,
      images: {
        fetched: imagesFetched,
        stored: imagesStored,
        skipped: imagesSkipped,
        bytesStored: r2BytesStored,
        errors: imageErrors,
      },
      usage: {
        d1RowsRead,
        d1RowsWritten,
        subrequests,
        r2BytesStored,
        durationMs,
      },
    });
  });

  return app;
}
