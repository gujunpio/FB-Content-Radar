import {
  computeEngagement,
  computeHotScore,
  computeMedian,
} from '@group-trend-radar/shared';
import { getScoringConfig } from '../lib/settings.js';

export interface HourlyCronReport {
  ranAt: string;
  groupsUpdated: number;
  postsRescored: number;
  postsDeleted: number;
  imagesDeleted: number;
  d1RowsRead: number;
  d1RowsWritten: number;
  durationMs: number;
}

const RETENTION_DAYS = 30;
const RESCORE_WINDOW_DAYS = 14;

/**
 * Hourly maintenance job (Section 3, 9, 11):
 * 1. Recompute 30-day median engagement per group (`groups.median_engagement`).
 * 2. Decay & recompute `hot_score` for recent non-hidden posts using latest snapshots for velocity.
 * 3. Delete unpinned posts and their R2 images older than 30 days.
 */
export async function runHourlyMaintenance(
  db: D1Database,
  bucket: R2Bucket,
  now: Date = new Date(),
): Promise<HourlyCronReport> {
  const startedMs = Date.now();
  let d1RowsRead = 0;
  let d1RowsWritten = 0;
  let groupsUpdated = 0;
  let postsRescored = 0;
  let postsDeleted = 0;
  let imagesDeleted = 0;

  const scoringConfig = await getScoringConfig(db);
  d1RowsRead += 1;

  const thirtyDaysAgoIso = new Date(now.getTime() - RETENTION_DAYS * 86_400_000).toISOString();
  const rescoreCutoffIso = new Date(now.getTime() - RESCORE_WINDOW_DAYS * 86_400_000).toISOString();

  // Step 1: Recompute 30-day median engagement per group
  const recentForMedians = await db
    .prepare(
      `SELECT group_id, reactions, comments, shares
       FROM posts
       WHERE hidden = 0
         AND COALESCE(posted_at, first_seen_at) >= ?`,
    )
    .bind(thirtyDaysAgoIso)
    .all<{ group_id: string; reactions: number | null; comments: number | null; shares: number | null }>();

  d1RowsRead += recentForMedians.meta?.rows_read ?? 0;

  const engagementByGroup = new Map<string, number[]>();
  for (const row of recentForMedians.results) {
    const e = computeEngagement(
      { reactions: row.reactions, comments: row.comments, shares: row.shares },
      scoringConfig,
    );
    const list = engagementByGroup.get(row.group_id) ?? [];
    list.push(e);
    engagementByGroup.set(row.group_id, list);
  }

  const medianStatements: D1PreparedStatement[] = [];
  const groupMedianMap = new Map<string, number>();

  for (const [groupId, values] of engagementByGroup.entries()) {
    const median = Math.max(computeMedian(values), scoringConfig.minMedianFloor);
    groupMedianMap.set(groupId, median);
    medianStatements.push(
      db.prepare('UPDATE groups SET median_engagement = ? WHERE id = ?').bind(median, groupId),
    );
  }

  if (medianStatements.length > 0) {
    const batchResults = await db.batch(medianStatements);
    for (const r of batchResults) {
      d1RowsWritten += r.meta?.rows_written ?? 0;
    }
    groupsUpdated = medianStatements.length;
  }

  // Step 2: Recompute hot_score (time decay + velocity) for posts within the 14-day active window
  const postsToRescore = await db
    .prepare(
      `SELECT p.id, p.group_id, p.posted_at, p.first_seen_at, p.reactions, p.comments, p.shares, p.hot_score,
              g.median_engagement
       FROM posts p
       INNER JOIN groups g ON g.id = p.group_id
       WHERE p.hidden = 0
         AND COALESCE(p.posted_at, p.first_seen_at) >= ?`,
    )
    .bind(rescoreCutoffIso)
    .all<{
      id: string;
      group_id: string;
      posted_at: string | null;
      first_seen_at: string;
      reactions: number | null;
      comments: number | null;
      shares: number | null;
      hot_score: number;
      median_engagement: number;
    }>();

  d1RowsRead += postsToRescore.meta?.rows_read ?? 0;

  const scoreUpdates: D1PreparedStatement[] = [];
  for (const post of postsToRescore.results) {
    const snaps = await db
      .prepare(
        `SELECT captured_at, reactions, comments, shares
         FROM metric_snapshots
         WHERE post_id = ?
         ORDER BY captured_at DESC
         LIMIT 2`,
      )
      .bind(post.id)
      .all<{
        captured_at: string;
        reactions: number | null;
        comments: number | null;
        shares: number | null;
      }>();
    d1RowsRead += snaps.meta?.rows_read ?? 0;

    let prevE: number | null = null;
    let hoursBetween: number | null = null;
    if (snaps.results.length >= 2) {
      const newest = snaps.results[0]!;
      const prev = snaps.results[1]!;
      prevE = computeEngagement(
        { reactions: prev.reactions, comments: prev.comments, shares: prev.shares },
        scoringConfig,
      );
      const diffMs = Date.parse(newest.captured_at) - Date.parse(prev.captured_at);
      if (Number.isFinite(diffMs) && diffMs > 0) {
        hoursBetween = diffMs / 3_600_000;
      }
    }

    const groupMedian = groupMedianMap.get(post.group_id) ?? post.median_engagement;
    const { score } = computeHotScore(
      {
        metrics: {
          reactions: post.reactions,
          comments: post.comments,
          shares: post.shares,
        },
        postedAt: post.posted_at,
        firstSeenAt: post.first_seen_at,
        now,
        groupMedianE30d: groupMedian,
        previousEngagement: prevE,
        hoursBetweenSnapshots: hoursBetween,
      },
      scoringConfig,
    );

    if (Math.abs(score - post.hot_score) >= 0.0001) {
      scoreUpdates.push(
        db.prepare('UPDATE posts SET hot_score = ? WHERE id = ?').bind(score, post.id),
      );
    }
  }

  if (scoreUpdates.length > 0) {
    const batchResults = await db.batch(scoreUpdates);
    for (const r of batchResults) {
      d1RowsWritten += r.meta?.rows_written ?? 0;
    }
    postsRescored = scoreUpdates.length;
  }

  // Step 3: Delete unpinned posts and their R2 images older than 30 days (Section 11)
  const expiredPosts = await db
    .prepare(
      `SELECT id FROM posts
       WHERE pinned = 0
         AND COALESCE(posted_at, first_seen_at) < ?`,
    )
    .bind(thirtyDaysAgoIso)
    .all<{ id: string }>();

  d1RowsRead += expiredPosts.meta?.rows_read ?? 0;

  if (expiredPosts.results.length > 0) {
    const expiredIds = expiredPosts.results.map((r) => r.id);
    const CHUNK_SIZE = 50; // Stay safely under Cloudflare D1's 100 bound-parameter limit
    const allR2Keys: string[] = [];

    for (let i = 0; i < expiredIds.length; i += CHUNK_SIZE) {
      const chunk = expiredIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(',');

      const expiredImages = await db
        .prepare(`SELECT r2_key FROM post_images WHERE post_id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ r2_key: string }>();
      d1RowsRead += expiredImages.meta?.rows_read ?? 0;

      for (const img of expiredImages.results) {
        allR2Keys.push(img.r2_key);
      }

      const deletePostsRes = await db
        .prepare(`DELETE FROM posts WHERE id IN (${placeholders})`)
        .bind(...chunk)
        .run();
      d1RowsWritten += deletePostsRes.meta?.rows_written ?? 0;
    }

    if (allR2Keys.length > 0) {
      for (let i = 0; i < allR2Keys.length; i += 500) {
        await bucket.delete(allR2Keys.slice(i, i + 500));
      }
      imagesDeleted = allR2Keys.length;
    }

    postsDeleted = expiredIds.length;
  }

  const report: HourlyCronReport = {
    ranAt: now.toISOString(),
    groupsUpdated,
    postsRescored,
    postsDeleted,
    imagesDeleted,
    d1RowsRead,
    d1RowsWritten,
    durationMs: Date.now() - startedMs,
  };

  console.log(JSON.stringify({ event: 'hourly_cron_completed', ...report }));
  return report;
}
