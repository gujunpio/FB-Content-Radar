import type { CapturedPost, SessionState } from '@group-trend-radar/shared';
import type { AutoScanCommand } from '../messages.js';
import { parseGroupFeed } from '../parser/index.js';

export interface AutoScrollScanResult {
  ok: boolean;
  groupId: string;
  groupKey: string | null;
  groupUrl: string | null;
  groupName: string | null;
  sessionState: SessionState;
  stopReason: string | null;
  posts: CapturedPost[];
  totalArticlesSeen: number;
  parseHealth: number;
  stoppedBy:
    | 'stop_rule'
    | 'max_posts'
    | 'max_duration'
    | 'max_post_age'
    | 'already_seen'
    | 'feed_exhausted';
}

const ALREADY_SEEN_STOP_COUNT = 3;
const OLD_POST_AGE_STOP_COUNT = 3;
const STALL_SCROLL_LIMIT = 2;

export function isPostOlderThanCutoff(
  postedAt: string | null,
  maxPostAgeDays: number,
  nowMs: number,
): boolean {
  if (!postedAt) {
    return false;
  }
  const postedMs = Date.parse(postedAt);
  if (!Number.isFinite(postedMs)) {
    return false;
  }
  return nowMs - postedMs > maxPostAgeDays * 86_400_000;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * Execute a bounded, polite single-group scroll scan in Auto mode (Section 5.2 & 5.3):
 * - Stops immediately on checkpoint / CAPTCHA / login prompt / block notice.
 * - Stops at `maxPosts` (default 20), `maxDurationSeconds` (default 120s),
 *   or when encountering already-seen posts.
 * - Pauses a few randomized seconds between scrolls and waits for content to load.
 */
export async function runAutoScrollGroupScan(
  command: AutoScanCommand,
  hydrateLinks: () => Promise<void>,
): Promise<AutoScrollScanResult> {
  const startedAt = Date.now();
  const maxDurationMs = command.maxDurationSeconds * 1000;
  const seenSet = new Set(command.seenPostIds);
  const collected = new Map<string, CapturedPost>();

  let lastGroupKey: string | null = null;
  let lastGroupUrl: string | null = null;
  let lastGroupName: string | null = null;
  let lastSessionState: SessionState = 'unknown';
  let lastStopReason: string | null = null;
  let maxArticlesSeen = 0;
  let healthyCount = 0;
  let consecutiveNoGrowth = 0;
  let stoppedBy: AutoScrollScanResult['stoppedBy'] = 'feed_exhausted';

  // Wait briefly for initial feed render after tab load
  await sleep(1_500);

  while (true) {
    await hydrateLinks();
    const parsed = parseGroupFeed(document, window.location.href, new Date());

    lastGroupKey = parsed.groupKey ?? lastGroupKey;
    lastGroupUrl = parsed.groupUrl ?? lastGroupUrl;
    lastGroupName = parsed.groupName ?? lastGroupName;
    lastSessionState = parsed.sessionState;
    lastStopReason = parsed.stopReason;
    maxArticlesSeen = Math.max(maxArticlesSeen, parsed.totalArticlesSeen);

    // Hard Stop Rule (Section 5.3): immediately abort on blocked or logged-out login prompt
    if (parsed.sessionState === 'blocked' || parsed.sessionState === 'logged_out') {
      stoppedBy = 'stop_rule';
      break;
    }

    const prevSize = collected.size;
    const nowMs = Date.now();
    let seenHitsThisPass = 0;
    let oldAgeHitsThisPass = 0;

    for (const post of parsed.capturedPosts) {
      if (isPostOlderThanCutoff(post.postedAt, command.maxPostAgeDays, nowMs)) {
        oldAgeHitsThisPass += 1;
        continue;
      }
      if (seenSet.has(post.fbPostId)) {
        seenHitsThisPass += 1;
        continue;
      }
      if (!collected.has(post.fbPostId) && collected.size < command.maxPosts) {
        collected.set(post.fbPostId, post);
      }
    }

    // Check stop conditions (Section 5.2 + configurable 1-2 week post age window)
    if (collected.size >= command.maxPosts) {
      stoppedBy = 'max_posts';
      break;
    }

    if (oldAgeHitsThisPass >= OLD_POST_AGE_STOP_COUNT) {
      stoppedBy = 'max_post_age';
      break;
    }

    if (seenHitsThisPass >= ALREADY_SEEN_STOP_COUNT) {
      stoppedBy = 'already_seen';
      break;
    }

    if (Date.now() - startedAt >= maxDurationMs) {
      stoppedBy = 'max_duration';
      break;
    }

    if (collected.size === prevSize) {
      consecutiveNoGrowth += 1;
      if (consecutiveNoGrowth >= STALL_SCROLL_LIMIT) {
        stoppedBy = 'feed_exhausted';
        break;
      }
    } else {
      consecutiveNoGrowth = 0;
    }

    // Scroll gently by ~75% of viewport height and wait a few randomized seconds
    const scrollDelta = Math.round(window.innerHeight * 0.75);
    window.scrollBy({ top: scrollDelta, behavior: 'smooth' });

    const minMs = command.scrollPauseMinSeconds * 1000;
    const maxMs = Math.max(minMs, command.scrollPauseMaxSeconds * 1000);
    const pauseMs = minMs + Math.round(Math.random() * (maxMs - minMs));
    await sleep(pauseMs);
  }

  const posts = Array.from(collected.values()).slice(0, command.maxPosts);
  healthyCount = posts.filter((p) => p.parseFlags.isHealthy).length;
  const denom = Math.max(posts.length, maxArticlesSeen, 1);
  const parseHealth = posts.length > 0 ? Number((healthyCount / denom).toFixed(4)) : 0;

  return {
    ok: true,
    groupId: command.groupId,
    groupKey: lastGroupKey,
    groupUrl: lastGroupUrl,
    groupName: lastGroupName,
    sessionState: lastSessionState,
    stopReason: lastStopReason,
    posts,
    totalArticlesSeen: maxArticlesSeen,
    parseHealth,
    stoppedBy,
  };
}
