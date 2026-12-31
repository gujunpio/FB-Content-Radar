import { ActiveScopeSchema, type ActiveScope } from '@group-trend-radar/shared';
import { getSettingJson, putSetting } from './settings.js';

export const ACTIVE_SCOPE_SETTING = 'active_scope';
const DEFAULT_AVG_SECONDS_PER_GROUP = 30;

export interface ScopedGroupSummary {
  id: string;
  fbUrl: string;
  name: string;
  lastScannedAt: string | null;
  scanCount: number;
  isScanning: boolean;
  scanned: boolean;
}

export interface ScopeProgressInfo {
  mode: 'all' | 'list' | 'group';
  listId: string | null;
  groupId: string | null;
  scopeName: string;
  activatedAt: string | null;
  totalGroups: number;
  scannedGroups: number;
  scannedInCurrentRound: number;
  currentRound: number;
  progressPct: number;
  isInitialLoading: boolean;
  etaSeconds: number;
  avgSecondsPerGroup: number;
  maxPostAgeDays: number;
  postsInScanWindow: number;
  currentGroupId: string | null;
  currentGroupName: string | null;
  currentGroupPostsCount: number;
  collectorStatus: string;
  groups: ScopedGroupSummary[];
}

export async function getActiveScope(db: D1Database): Promise<ActiveScope> {
  const raw = await getSettingJson<unknown>(db, ACTIVE_SCOPE_SETTING);
  const parsed = ActiveScopeSchema.safeParse(raw ?? {});
  return parsed.success
    ? parsed.data
    : { mode: 'all', listId: null, groupId: null, activatedAt: null };
}

export async function saveActiveScope(db: D1Database, scope: ActiveScope): Promise<ActiveScope> {
  const validated = ActiveScopeSchema.parse(scope);
  await putSetting(db, ACTIVE_SCOPE_SETTING, validated);
  return validated;
}

/**
 * Resolve the list of active group IDs and live scan progress/round/ETA for a given scope.
 */
export async function resolveScopeAndProgress(
  db: D1Database,
  override?: { mode?: 'all' | 'list' | 'group'; listId?: string | null; groupId?: string | null },
): Promise<{ scope: ActiveScope; groupIds: string[]; progress: ScopeProgressInfo }> {
  const savedScope = await getActiveScope(db);
  const effectiveScope: ActiveScope = override?.mode
    ? {
        mode: override.mode,
        listId: override.mode === 'list' ? (override.listId ?? null) : null,
        groupId: override.mode === 'group' ? (override.groupId ?? null) : null,
        activatedAt: savedScope.activatedAt,
      }
    : savedScope;

  const collectorRow = await db
    .prepare(
      `SELECT status, current_group_id, current_group_name, avg_seconds_per_group, max_post_age_days
       FROM collector_state WHERE id = 'primary'`,
    )
    .first<{
      status: string;
      current_group_id: string | null;
      current_group_name: string | null;
      avg_seconds_per_group: number | null;
      max_post_age_days: number | null;
    }>();

  const avgSecondsPerGroup = Math.max(
    5,
    Math.round(collectorRow?.avg_seconds_per_group ?? DEFAULT_AVG_SECONDS_PER_GROUP),
  );
  const maxPostAgeDays = collectorRow?.max_post_age_days ?? 30;
  const currentGroupId = collectorRow?.current_group_id ?? null;
  const currentGroupName = collectorRow?.current_group_name ?? null;
  const collectorStatus = collectorRow?.status ?? 'idle';

  let scopeName = 'Tất cả nhóm';
  let groupRows: Array<{
    id: string;
    fb_url: string;
    name: string;
    last_scanned_at: string | null;
    scan_count: number;
  }> = [];

  if (effectiveScope.mode === 'list' && effectiveScope.listId) {
    const listRow = await db
      .prepare('SELECT id, name FROM group_lists WHERE id = ?')
      .bind(effectiveScope.listId)
      .first<{ id: string; name: string }>();

    if (listRow) {
      scopeName = listRow.name;
      const res = await db
        .prepare(
          `SELECT g.id, g.fb_url, g.name, g.last_scanned_at,
                  (SELECT COUNT(*) FROM scan_runs sr WHERE sr.group_id = g.id) AS scan_count
           FROM groups g
           INNER JOIN group_list_members m ON m.group_id = g.id
           WHERE m.list_id = ? AND g.active = 1
           ORDER BY g.name ASC`,
        )
        .bind(listRow.id)
        .all<{
          id: string;
          fb_url: string;
          name: string;
          last_scanned_at: string | null;
          scan_count: number;
        }>();
      groupRows = res.results;
    } else {
      // List was deleted -> gracefully fall back to 'all'
      effectiveScope.mode = 'all';
      effectiveScope.listId = null;
    }
  } else if (effectiveScope.mode === 'group' && effectiveScope.groupId) {
    const res = await db
      .prepare(
        `SELECT g.id, g.fb_url, g.name, g.last_scanned_at,
                (SELECT COUNT(*) FROM scan_runs sr WHERE sr.group_id = g.id) AS scan_count
         FROM groups g
         WHERE g.id = ?`,
      )
      .bind(effectiveScope.groupId)
      .all<{
        id: string;
        fb_url: string;
        name: string;
        last_scanned_at: string | null;
        scan_count: number;
      }>();
    groupRows = res.results;
    scopeName = groupRows[0]?.name ?? 'Nhóm đơn lẻ';
  }

  if (effectiveScope.mode === 'all') {
    const res = await db
      .prepare(
        `SELECT g.id, g.fb_url, g.name, g.last_scanned_at,
                (SELECT COUNT(*) FROM scan_runs sr WHERE sr.group_id = g.id) AS scan_count
         FROM groups g
         WHERE g.active = 1
         ORDER BY g.name ASC`,
      )
      .all<{
        id: string;
        fb_url: string;
        name: string;
        last_scanned_at: string | null;
        scan_count: number;
      }>();
    groupRows = res.results;
    scopeName = 'Tất cả nhóm';
  }

  const totalGroups = groupRows.length;
  const scannedGroups = groupRows.filter((g) => g.last_scanned_at !== null).length;

  // Compute round number:
  // If any group has 0 scans, we are in Round 1 (initial scan).
  // Otherwise, minScans = minimum completed scans across all groups in scope:
  // currentRound = minScans + 1 if some groups have > minScans (mid-round), or minScans if evenly completed.
  let currentRound = 1;
  let scannedInCurrentRound = scannedGroups;

  if (totalGroups > 0) {
    const counts = groupRows.map((g) => Number(g.scan_count) || 0);
    const minScans = Math.min(...counts);
    const maxScans = Math.max(...counts);
    if (minScans === 0) {
      currentRound = 1;
      scannedInCurrentRound = counts.filter((c) => c >= 1).length;
    } else if (maxScans > minScans) {
      currentRound = minScans + 1;
      scannedInCurrentRound = counts.filter((c) => c >= currentRound).length;
    } else {
      currentRound = minScans;
      scannedInCurrentRound = totalGroups;
    }
  }

  const isInitialLoading = totalGroups > 0 && scannedGroups < totalGroups;
  const remainingInRound = isInitialLoading
    ? totalGroups - scannedGroups
    : Math.max(0, totalGroups - scannedInCurrentRound);
  const progressPct =
    totalGroups === 0
      ? 0
      : Math.round(((isInitialLoading ? scannedGroups : scannedInCurrentRound) / totalGroups) * 100);
  const etaSeconds = remainingInRound * avgSecondsPerGroup;

  const groups: ScopedGroupSummary[] = groupRows.map((g) => ({
    id: g.id,
    fbUrl: g.fb_url,
    name: g.name,
    lastScannedAt: g.last_scanned_at,
    scanCount: Number(g.scan_count) || 0,
    isScanning: collectorStatus === 'scanning' && currentGroupId === g.id,
    scanned: g.last_scanned_at !== null,
  }));

  // Count collected posts within maxPostAgeDays in the active scope and in the currently scanning group
  const scanWindowCutoffIso = new Date(
    Date.now() - maxPostAgeDays * 86_400_000,
  ).toISOString();

  let postsInScanWindow = 0;
  if (effectiveScope.mode === 'list' && effectiveScope.listId) {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM posts p
         INNER JOIN group_list_members m ON m.group_id = p.group_id
         WHERE p.hidden = 0
           AND m.list_id = ?
           AND COALESCE(p.posted_at, p.first_seen_at) >= ?`,
      )
      .bind(effectiveScope.listId, scanWindowCutoffIso)
      .first<{ c: number }>();
    postsInScanWindow = Number(row?.c ?? 0);
  } else if (effectiveScope.mode === 'group' && effectiveScope.groupId) {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM posts p
         WHERE p.hidden = 0
           AND p.group_id = ?
           AND COALESCE(p.posted_at, p.first_seen_at) >= ?`,
      )
      .bind(effectiveScope.groupId, scanWindowCutoffIso)
      .first<{ c: number }>();
    postsInScanWindow = Number(row?.c ?? 0);
  } else {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM posts p
         WHERE p.hidden = 0
           AND COALESCE(p.posted_at, p.first_seen_at) >= ?`,
      )
      .bind(scanWindowCutoffIso)
      .first<{ c: number }>();
    postsInScanWindow = Number(row?.c ?? 0);
  }

  let currentGroupPostsCount = 0;
  if (currentGroupId) {
    const row = await db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM posts
         WHERE hidden = 0
           AND group_id = ?
           AND COALESCE(posted_at, first_seen_at) >= ?`,
      )
      .bind(currentGroupId, scanWindowCutoffIso)
      .first<{ c: number }>();
    currentGroupPostsCount = Number(row?.c ?? 0);
  }

  return {
    scope: effectiveScope,
    groupIds: groupRows.map((g) => g.id),
    progress: {
      mode: effectiveScope.mode,
      listId: effectiveScope.listId,
      groupId: effectiveScope.groupId,
      scopeName,
      activatedAt: effectiveScope.activatedAt,
      totalGroups,
      scannedGroups,
      scannedInCurrentRound,
      currentRound,
      progressPct,
      isInitialLoading,
      etaSeconds,
      avgSecondsPerGroup,
      maxPostAgeDays,
      postsInScanWindow,
      currentGroupId,
      currentGroupName,
      currentGroupPostsCount,
      collectorStatus,
      groups,
    },
  };
}
