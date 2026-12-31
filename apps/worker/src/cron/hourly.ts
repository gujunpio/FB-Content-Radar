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

/**
 * Hourly maintenance job:
 * 1. Ensure `hot_score` matches exact Total Engagement (`reactions + comments + shares`).
 * 2. Delete unpinned posts and their R2 images older than 30 days.
 */
export async function runHourlyMaintenance(
  db: D1Database,
  bucket: R2Bucket,
  now: Date = new Date(),
): Promise<HourlyCronReport> {
  const startedMs = Date.now();
  let d1RowsRead = 0;
  let d1RowsWritten = 0;
  const groupsUpdated = 0;
  let postsRescored = 0;
  let postsDeleted = 0;
  let imagesDeleted = 0;

  const thirtyDaysAgoIso = new Date(now.getTime() - RETENTION_DAYS * 86_400_000).toISOString();

  // Step 1: Ensure every non-hidden post has hot_score = COALESCE(reactions,0) + COALESCE(comments,0) + COALESCE(shares,0)
  const syncRes = await db
    .prepare(
      `UPDATE posts
       SET hot_score = COALESCE(reactions, 0) + COALESCE(comments, 0) + COALESCE(shares, 0)
       WHERE hot_score != (COALESCE(reactions, 0) + COALESCE(comments, 0) + COALESCE(shares, 0))`,
    )
    .run();
  d1RowsWritten += syncRes.meta?.rows_written ?? 0;
  postsRescored = syncRes.meta?.changes ?? 0;

  // Step 2: Delete unpinned posts and their R2 images older than 30 days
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
