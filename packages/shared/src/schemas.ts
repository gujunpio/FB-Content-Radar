import { z } from 'zod';

/**
 * Supported post media/content classifications (Section 8).
 */
export const PostTypeSchema = z.enum(['text', 'image', 'video', 'link']);
export type PostType = z.infer<typeof PostTypeSchema>;

/**
 * Visible DOM session cue for Phase 0 feasibility testing (logged out vs logged in vs blocked).
 * Never derived from cookies, credentials, or session tokens.
 */
export const SessionStateSchema = z.enum(['logged_in', 'logged_out', 'blocked', 'unknown']);
export type SessionState = z.infer<typeof SessionStateSchema>;

/**
 * Group scanning tiers (Section 7):
 * A = every 24h, B = every 3 days (default), C = every 7 days.
 */
export const GroupTierSchema = z.enum(['A', 'B', 'C']);
export type GroupTier = z.infer<typeof GroupTierSchema>;

export const TIER_INTERVAL_HOURS: Record<GroupTier, number> = {
  A: 24,
  B: 72,
  C: 168,
};

export const GroupStatusSchema = z.enum(['active', 'paused', 'error', 'archived']);
export type GroupStatus = z.infer<typeof GroupStatusSchema>;

export const TokenKindSchema = z.enum(['ingest', 'tv']);
export type TokenKind = z.infer<typeof TokenKindSchema>;

export const CollectorModeSchema = z.enum(['assist', 'auto']);
export type CollectorMode = z.infer<typeof CollectorModeSchema>;

export const CollectorStatusSchema = z.enum(['idle', 'scanning', 'paused', 'stopped', 'error']);
export type CollectorStatus = z.infer<typeof CollectorStatusSchema>;

export const FeedWindowSchema = z.enum(['24h', '3d', '7d', '14d', '30d']);
export type FeedWindow = z.infer<typeof FeedWindowSchema>;

export const FEED_WINDOW_HOURS: Record<FeedWindow, number> = {
  '24h': 24,
  '3d': 72,
  '7d': 168,
  '14d': 336,
  '30d': 720,
};

export const FEED_WINDOW_DAYS: Record<FeedWindow, number> = {
  '24h': 1,
  '3d': 3,
  '7d': 7,
  '14d': 14,
  '30d': 30,
};

export const ActiveScopeSchema = z.object({
  mode: z.enum(['all', 'list', 'group']).default('all'),
  listId: z.string().nullable().default(null),
  groupId: z.string().nullable().default(null),
  activatedAt: z.iso.datetime({ offset: true }).nullable().default(null),
});
export type ActiveScope = z.infer<typeof ActiveScopeSchema>;

export const TvTopLimitSchema = z.union([
  z.literal(10),
  z.literal(20),
  z.literal(30),
  z.literal(50),
]);
export type TvTopLimit = z.infer<typeof TvTopLimitSchema>;

/**
 * Canonical post payload shared between collector and Worker ingest (Section 8).
 * An unreadable metric MUST be null, never invented as 0.
 */
export const IngestPostSchema = z.object({
  fbPostId: z.string().min(1).max(128),
  url: z.url(),
  authorName: z.string().min(1).max(150).nullable(),
  text: z.string().max(20_000),
  type: PostTypeSchema,
  imageUrls: z.array(z.url()).max(2),
  postedAt: z.iso.datetime({ offset: true }).nullable(),
  reactions: z.number().int().nonnegative().nullable(),
  comments: z.number().int().nonnegative().nullable(),
  shares: z.number().int().nonnegative().nullable(),
});
export type IngestPost = z.infer<typeof IngestPostSchema>;

/**
 * Batch ingest contract (Section 8: max 10 posts per request).
 */
export const IngestBatchSchema = z.object({
  scanId: z.uuid(),
  groupId: z.string().min(1).max(128),
  groupName: z.string().min(1).max(200).nullable().optional(),
  emptyReason: z.string().max(120).nullable().optional(),
  parseHealth: z.number().min(0).max(1),
  posts: z.array(IngestPostSchema).max(10),
});
export type IngestBatch = z.infer<typeof IngestBatchSchema>;

/**
 * Collector heartbeat payload with optional live scan telemetry.
 */
export const CollectorHeartbeatSchema = z.object({
  mode: CollectorModeSchema,
  status: CollectorStatusSchema,
  stopReason: z.string().max(500).nullable().optional(),
  currentGroupId: z.string().max(128).nullable().optional(),
  currentGroupName: z.string().max(200).nullable().optional(),
  groupsScannedToday: z.number().int().nonnegative().optional(),
  avgSecondsPerGroup: z.number().min(1).max(600).optional(),
  maxPostAgeDays: z.number().int().min(1).max(30).optional(),
});
export type CollectorHeartbeat = z.infer<typeof CollectorHeartbeatSchema>;

/**
 * Group create/update payloads (Section 7 & 8).
 */
export const CreateGroupSchema = z.object({
  fbUrl: z.url(),
  name: z.string().min(1).max(200),
  tags: z.array(z.string().min(1).max(60)).max(20).default([]),
  tier: GroupTierSchema.default('B'),
  active: z.boolean().default(true),
});
export type CreateGroupInput = z.infer<typeof CreateGroupSchema>;

export const UpdateGroupSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  tags: z.array(z.string().min(1).max(60)).max(20).optional(),
  tier: GroupTierSchema.optional(),
  active: z.boolean().optional(),
  status: GroupStatusSchema.optional(),
});
export type UpdateGroupInput = z.infer<typeof UpdateGroupSchema>;

/**
 * Post patch payload (Section 8: pin / hide).
 */
export const PatchPostSchema = z.object({
  pinned: z.boolean().optional(),
  hidden: z.boolean().optional(),
});
export type PatchPostInput = z.infer<typeof PatchPostSchema>;

/**
 * API token creation request (Section 7).
 */
export const CreateTokenSchema = z.object({
  kind: TokenKindSchema,
});
export type CreateTokenInput = z.infer<typeof CreateTokenSchema>;

/**
 * AI settings stored in D1 `settings('ai')` (Section 11).
 * Model ID is read from settings, never hardcoded in generation logic.
 */
export const AiSettingsSchema = z.object({
  model: z.string().min(1).max(160),
  audience: z.string().max(1000).default(''),
  brandVoice: z.string().max(2000).default(''),
  dailyLimit: z.number().int().min(1).max(1000).default(50),
});
export type AiSettings = z.infer<typeof AiSettingsSchema>;

/**
 * Strict validated JSON output contract for OpenRouter AI generation (Section 11).
 */
export const AiDraftSchema = z.object({
  angle: z.string().min(1).max(300),
  content: z.string().min(1).max(8000),
});
export type AiDraft = z.infer<typeof AiDraftSchema>;

export const AiGenerationOutputSchema = z.object({
  why_it_works: z.string().min(1).max(2000),
  hook_pattern: z.string().min(1).max(500),
  titles: z.array(z.string().min(1).max(300)).length(5),
  drafts: z.array(AiDraftSchema).min(1).max(5),
  image_idea: z.string().min(1).max(1500),
});
export type AiGenerationOutput = z.infer<typeof AiGenerationOutputSchema>;

export const GeneratePostRequestSchema = z.object({
  model: z.string().min(1).max(160).optional(),
  audience: z.string().max(1000).optional(),
  brandVoice: z.string().max(2000).optional(),
});
export type GeneratePostRequest = z.infer<typeof GeneratePostRequestSchema>;

/**
 * Verify that an image URL uses HTTPS and points to a known Facebook CDN host (Section 8).
 */
export function isKnownFacebookCdnUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === 'fbcdn.net' || host.endsWith('.fbcdn.net');
  } catch {
    return false;
  }
}

/**
 * Per-post field completeness flags used to compute parseHealth (Section 5.4 & Phase 0).
 */
export const PostParseFlagsSchema = z.object({
  hasPermalink: z.boolean(),
  hasContent: z.boolean(),
  hasMetrics: z.boolean(),
  hasPostedAt: z.boolean(),
  isHealthy: z.boolean(),
});
export type PostParseFlags = z.infer<typeof PostParseFlagsSchema>;

/**
 * Local Phase 0 captured post record stored in chrome.storage.local and exported to JSON.
 */
export const CapturedPostSchema = IngestPostSchema.extend({
  groupUrl: z.url(),
  groupKey: z.string().min(1),
  groupName: z.string().nullable(),
  sessionState: SessionStateSchema,
  capturedAt: z.iso.datetime({ offset: true }),
  textHash: z.string().nullable(),
  parseFlags: PostParseFlagsSchema,
});
export type CapturedPost = z.infer<typeof CapturedPostSchema>;

/**
 * Per-group feasibility report entry for Phase 0 acceptance tracking.
 */
export const GroupFeasibilityReportSchema = z.object({
  groupKey: z.string().min(1),
  groupUrl: z.url(),
  groupName: z.string().nullable(),
  sessionState: SessionStateSchema,
  totalArticlesSeen: z.number().int().nonnegative(),
  capturedPostsCount: z.number().int().nonnegative(),
  healthyPostsCount: z.number().int().nonnegative(),
  withPermalinkCount: z.number().int().nonnegative(),
  withContentCount: z.number().int().nonnegative(),
  withMetricsCount: z.number().int().nonnegative(),
  withPostedAtCount: z.number().int().nonnegative(),
  parseHealth: z.number().min(0).max(1),
  meetsThreshold: z.boolean(),
  lastScannedAt: z.iso.datetime({ offset: true }),
  stopReason: z.string().nullable(),
});
export type GroupFeasibilityReport = z.infer<typeof GroupFeasibilityReportSchema>;

/**
 * Full Phase 0 JSON export schema.
 */
export const Phase0ExportSchema = z.object({
  schemaVersion: z.literal('phase0-v1'),
  exportedAt: z.iso.datetime({ offset: true }),
  timezone: z.literal('Asia/Ho_Chi_Minh'),
  parseHealthThreshold: z.number().min(0).max(1),
  summary: z.object({
    groupsCount: z.number().int().nonnegative(),
    totalPosts: z.number().int().nonnegative(),
    overallParseHealth: z.number().min(0).max(1),
    groupsMeetingThreshold: z.number().int().nonnegative(),
  }),
  groups: z.array(GroupFeasibilityReportSchema),
  posts: z.array(CapturedPostSchema),
});
export type Phase0Export = z.infer<typeof Phase0ExportSchema>;

/**
 * Parse health threshold from Section 5.4 and Phase 0 acceptance criteria.
 */
export const PARSE_HEALTH_THRESHOLD = 0.8;

/**
 * Evaluate completeness flags for a parsed post.
 */
export function evaluatePostParseFlags(post: {
  fbPostId: string | null;
  url: string | null;
  text: string;
  imageUrls: string[];
  reactions: number | null;
  comments: number | null;
  shares: number | null;
  postedAt: string | null;
}): PostParseFlags {
  const hasPermalink = Boolean(post.fbPostId && post.url);
  const hasContent = post.text.trim().length > 0 || post.imageUrls.length > 0;
  const hasMetrics =
    post.reactions !== null || post.comments !== null || post.shares !== null;
  const hasPostedAt = post.postedAt !== null;
  const isHealthy = hasPermalink && hasContent && hasMetrics;

  return {
    hasPermalink,
    hasContent,
    hasMetrics,
    hasPostedAt,
    isHealthy,
  };
}
