import {
  CapturedPostSchema,
  GroupFeasibilityReportSchema,
  PARSE_HEALTH_THRESHOLD,
  Phase0ExportSchema,
  SessionStateSchema,
  type CapturedPost,
  type GroupFeasibilityReport,
  type Phase0Export,
  type SessionState,
} from '@group-trend-radar/shared';
import { z } from 'zod';
import type { FeedScanPayload } from './messages.js';

export const STORAGE_KEY = 'gtr_phase0_state_v1';

const StoredGroupBucketSchema = z.object({
  bucketKey: z.string().min(1),
  groupKey: z.string().min(1),
  groupUrl: z.url(),
  groupName: z.string().nullable(),
  sessionState: SessionStateSchema,
  unidentifiedArticlesCount: z.number().int().nonnegative(),
  lastScannedAt: z.iso.datetime({ offset: true }),
  stopReason: z.string().nullable(),
});
export type StoredGroupBucket = z.infer<typeof StoredGroupBucketSchema>;

export const Phase0StorageStateSchema = z.object({
  assistEnabled: z.boolean(),
  lastBlockedReason: z.string().nullable(),
  buckets: z.record(z.string(), StoredGroupBucketSchema),
  posts: z.record(z.string(), CapturedPostSchema),
});
export type Phase0StorageState = z.infer<typeof Phase0StorageStateSchema>;

export function createInitialStorageState(): Phase0StorageState {
  return {
    assistEnabled: true,
    lastBlockedReason: null,
    buckets: {},
    posts: {},
  };
}

export function makeBucketKey(groupKey: string, sessionState: SessionState): string {
  return `${groupKey}::${sessionState}`;
}

export function makePostStorageKey(
  groupKey: string,
  sessionState: SessionState,
  fbPostId: string,
): string {
  return `${groupKey}::${sessionState}::${fbPostId}`;
}

/**
 * Merge a freshly captured post into an existing record without losing previously parsed fields.
 */
function mergePost(existing: CapturedPost | undefined, incoming: CapturedPost): CapturedPost {
  if (!existing) {
    return incoming;
  }

  const reactions = incoming.reactions ?? existing.reactions;
  const comments = incoming.comments ?? existing.comments;
  const shares = incoming.shares ?? existing.shares;
  const text = incoming.text.length >= existing.text.length ? incoming.text : existing.text;
  const imageUrls =
    incoming.imageUrls.length >= existing.imageUrls.length ? incoming.imageUrls : existing.imageUrls;
  const postedAt = incoming.postedAt ?? existing.postedAt;
  const authorName = incoming.authorName ?? existing.authorName;
  const groupName = incoming.groupName ?? existing.groupName;

  const hasPermalink = Boolean(incoming.fbPostId && incoming.url);
  const hasContent = text.trim().length > 0 || imageUrls.length > 0;
  const hasMetrics = reactions !== null || comments !== null || shares !== null;
  const hasPostedAt = postedAt !== null;

  return {
    ...incoming,
    authorName,
    groupName,
    text,
    imageUrls,
    postedAt,
    reactions,
    comments,
    shares,
    textHash: incoming.textHash ?? existing.textHash,
    parseFlags: {
      hasPermalink,
      hasContent,
      hasMetrics,
      hasPostedAt,
      isHealthy: hasPermalink && hasContent && hasMetrics,
    },
  };
}

/**
 * Pure state reducer for merging a new feed scan into local Phase 0 storage.
 */
export function mergeFeedScanIntoState(
  state: Phase0StorageState,
  payload: FeedScanPayload,
): Phase0StorageState {
  const bucketKey = makeBucketKey(payload.groupKey, payload.sessionState);
  const existingBucket = state.buckets[bucketKey];

  const nextPosts: Record<string, CapturedPost> = { ...state.posts };
  for (const post of payload.capturedPosts) {
    const key = makePostStorageKey(payload.groupKey, payload.sessionState, post.fbPostId);
    nextPosts[key] = mergePost(nextPosts[key], post);
  }

  const nextBucket: StoredGroupBucket = {
    bucketKey,
    groupKey: payload.groupKey,
    groupUrl: payload.groupUrl,
    groupName: payload.groupName ?? existingBucket?.groupName ?? null,
    sessionState: payload.sessionState,
    // Keep highest observed unidentified count for this group+session so parseHealth stays honest
    unidentifiedArticlesCount: Math.max(
      existingBucket?.unidentifiedArticlesCount ?? 0,
      payload.unidentifiedArticlesCount,
    ),
    lastScannedAt: payload.scannedAt,
    stopReason: payload.stopReason,
  };

  return {
    assistEnabled: payload.sessionState === 'blocked' ? false : state.assistEnabled,
    lastBlockedReason: payload.sessionState === 'blocked' ? payload.stopReason : state.lastBlockedReason,
    buckets: {
      ...state.buckets,
      [bucketKey]: nextBucket,
    },
    posts: nextPosts,
  };
}

/**
 * Build the Zod-validated Phase 0 feasibility report and JSON export payload.
 */
export function buildPhase0Export(
  state: Phase0StorageState,
  now: Date = new Date(),
): Phase0Export {
  const allPosts = Object.values(state.posts);
  const postsByBucket = new Map<string, CapturedPost[]>();

  for (const post of allPosts) {
    const bucketKey = makeBucketKey(post.groupKey, post.sessionState);
    const list = postsByBucket.get(bucketKey) ?? [];
    list.push(post);
    postsByBucket.set(bucketKey, list);
  }

  const groups: GroupFeasibilityReport[] = [];

  for (const bucket of Object.values(state.buckets)) {
    const bucketPosts = postsByBucket.get(bucket.bucketKey) ?? [];
    const totalArticlesSeen = bucketPosts.length + bucket.unidentifiedArticlesCount;
    const healthyPostsCount = bucketPosts.filter((p) => p.parseFlags.isHealthy).length;
    const withPermalinkCount = bucketPosts.filter((p) => p.parseFlags.hasPermalink).length;
    const withContentCount = bucketPosts.filter((p) => p.parseFlags.hasContent).length;
    const withMetricsCount = bucketPosts.filter((p) => p.parseFlags.hasMetrics).length;
    const withPostedAtCount = bucketPosts.filter((p) => p.parseFlags.hasPostedAt).length;
    const parseHealth =
      totalArticlesSeen > 0 ? Number((healthyPostsCount / totalArticlesSeen).toFixed(4)) : 0;

    groups.push(
      GroupFeasibilityReportSchema.parse({
        groupKey: bucket.groupKey,
        groupUrl: bucket.groupUrl,
        groupName: bucket.groupName,
        sessionState: bucket.sessionState,
        totalArticlesSeen,
        capturedPostsCount: bucketPosts.length,
        healthyPostsCount,
        withPermalinkCount,
        withContentCount,
        withMetricsCount,
        withPostedAtCount,
        parseHealth,
        meetsThreshold: totalArticlesSeen > 0 && parseHealth >= PARSE_HEALTH_THRESHOLD,
        lastScannedAt: bucket.lastScannedAt,
        stopReason: bucket.stopReason,
      }),
    );
  }

  groups.sort((a, b) => b.lastScannedAt.localeCompare(a.lastScannedAt));

  const totalArticlesAll = groups.reduce((acc, g) => acc + g.totalArticlesSeen, 0);
  const totalHealthyAll = groups.reduce((acc, g) => acc + g.healthyPostsCount, 0);
  const overallParseHealth =
    totalArticlesAll > 0 ? Number((totalHealthyAll / totalArticlesAll).toFixed(4)) : 0;
  const groupsMeetingThreshold = groups.filter((g) => g.meetsThreshold).length;

  return Phase0ExportSchema.parse({
    schemaVersion: 'phase0-v1',
    exportedAt: now.toISOString(),
    timezone: 'Asia/Ho_Chi_Minh',
    parseHealthThreshold: PARSE_HEALTH_THRESHOLD,
    summary: {
      groupsCount: groups.length,
      totalPosts: allPosts.length,
      overallParseHealth,
      groupsMeetingThreshold,
    },
    groups,
    posts: allPosts.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)),
  });
}

/**
 * Read and validate state from chrome.storage.local.
 */
export async function loadStorageState(): Promise<Phase0StorageState> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const raw = result[STORAGE_KEY];
  const parsed = Phase0StorageStateSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }
  return createInitialStorageState();
}

export async function saveStorageState(state: Phase0StorageState): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}
