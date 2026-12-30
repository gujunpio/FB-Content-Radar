import { z } from 'zod';

/**
 * Configurable ranking weights & decay parameters (Section 9).
 * Stored in D1 `settings` table under key "scoring"; never hardcoded inside scoring logic.
 */
export const ScoringConfigSchema = z.object({
  reactionWeight: z.number().nonnegative(),
  commentWeight: z.number().nonnegative(),
  shareWeight: z.number().nonnegative(),
  halfLifeHours: z.number().positive(),
  minMedianFloor: z.number().positive(),
  maxOutlierMultiplier: z.number().positive(),
  outlierDivisor: z.number().positive(),
  velocityDivisor: z.number().positive(),
});
export type ScoringConfig = z.infer<typeof ScoringConfigSchema>;

/**
 * Default values seeded into `settings("scoring")` on initial migration (Section 9).
 */
export const DEFAULT_SCORING_CONFIG: ScoringConfig = {
  reactionWeight: 1,
  commentWeight: 3,
  shareWeight: 5,
  halfLifeHours: 36,
  minMedianFloor: 10,
  maxOutlierMultiplier: 10,
  outlierDivisor: 5,
  velocityDivisor: 5,
};

export interface EngagementMetrics {
  reactions: number | null;
  comments: number | null;
  shares: number | null;
}

export interface HotScoreInput {
  metrics: EngagementMetrics;
  /** Post publish timestamp (ISO-8601 UTC) or null */
  postedAt: string | null;
  /** Fallback timestamp when post was first seen (ISO-8601 UTC) */
  firstSeenAt: string;
  /** Evaluation reference timestamp (ISO-8601 UTC or Date) */
  now: Date | string;
  /** 30-day median engagement E for the post's group */
  groupMedianE30d: number;
  /** Previous engagement E from an earlier metric snapshot, if any */
  previousEngagement?: number | null;
  /** Hours elapsed between previous snapshot and current snapshot */
  hoursBetweenSnapshots?: number | null;
}

export interface HotScoreBreakdown {
  engagement: number;
  ageHours: number;
  outlier: number;
  velocity: number;
  decay: number;
  score: number;
}

/**
 * Compute weighted engagement E = w_r*reactions + w_c*comments + w_s*shares, skipping null terms.
 */
export function computeEngagement(
  metrics: EngagementMetrics,
  config: ScoringConfig,
): number {
  let total = 0;
  if (metrics.reactions !== null && Number.isFinite(metrics.reactions) && metrics.reactions > 0) {
    total += config.reactionWeight * metrics.reactions;
  }
  if (metrics.comments !== null && Number.isFinite(metrics.comments) && metrics.comments > 0) {
    total += config.commentWeight * metrics.comments;
  }
  if (metrics.shares !== null && Number.isFinite(metrics.shares) && metrics.shares > 0) {
    total += config.shareWeight * metrics.shares;
  }
  return total;
}

/**
 * Compute median of a non-empty numeric array; returns 0 for empty input.
 */
export function computeMedian(values: readonly number[]): number {
  const finite = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (finite.length === 0) {
    return 0;
  }
  const mid = Math.floor(finite.length / 2);
  if (finite.length % 2 === 1) {
    return finite[mid] ?? 0;
  }
  const left = finite[mid - 1] ?? 0;
  const right = finite[mid] ?? 0;
  return (left + right) / 2;
}

/**
 * Compute post hot_score according to Section 9:
 *   E       = w_r*reactions + w_c*comments + w_s*shares   (skip null terms)
 *   age_h   = max(hours since postedAt or first_seen_at, 1)
 *   outlier = min(E / max(group_median_E_30d, minMedianFloor), maxOutlierMultiplier)
 *   vel     = max(0, E_now - E_prev) / hours_between
 *   score   = ln(1+E) * (1 + outlier/outlierDivisor) * (1 + ln(1+vel)/velocityDivisor) * 0.5^(age_h/halfLifeHours)
 */
export function computeHotScore(
  input: HotScoreInput,
  config: ScoringConfig,
): HotScoreBreakdown {
  const engagement = computeEngagement(input.metrics, config);
  const nowMs = input.now instanceof Date ? input.now.getTime() : Date.parse(input.now);
  const refIso = input.postedAt ?? input.firstSeenAt;
  const refMs = Date.parse(refIso);

  const rawAgeHours =
    Number.isFinite(nowMs) && Number.isFinite(refMs)
      ? (nowMs - refMs) / 3_600_000
      : 1;
  const ageHours = Math.max(rawAgeHours, 1);

  const medianBase = Math.max(input.groupMedianE30d, config.minMedianFloor);
  const outlier = Math.min(engagement / medianBase, config.maxOutlierMultiplier);

  const hasVelocityInputs =
    input.previousEngagement !== undefined &&
    input.previousEngagement !== null &&
    input.hoursBetweenSnapshots !== undefined &&
    input.hoursBetweenSnapshots !== null &&
    input.hoursBetweenSnapshots > 0;

  const velocity = hasVelocityInputs
    ? Math.max(0, engagement - input.previousEngagement!) / input.hoursBetweenSnapshots!
    : 0;

  const decay = Math.pow(0.5, ageHours / config.halfLifeHours);
  const rawScore =
    Math.log(1 + engagement) *
    (1 + outlier / config.outlierDivisor) *
    (1 + Math.log(1 + velocity) / config.velocityDivisor) *
    decay;

  const score = Number.isFinite(rawScore) ? Number(rawScore.toFixed(6)) : 0;

  return {
    engagement,
    ageHours,
    outlier,
    velocity,
    decay,
    score,
  };
}
