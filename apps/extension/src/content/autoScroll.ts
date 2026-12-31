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
    | 'private_group'
    | 'feed_exhausted';
}

const CONSECUTIVE_OLD_POSTS_STOP = 5;
const STALL_SCROLL_LIMIT = 5;
const INITIAL_FEED_WAIT_MAX_MS = 4_500;
const INITIAL_FEED_POLL_MS = 450;

const PRIVATE_GROUP_RE =
  /(nhóm riêng tư|private group|chỉ thành viên mới có thể xem|only members can see|tham gia nhóm để xem|join this group to view|bạn không thể xem nội dung này|this content isn't available)/i;

function isPrivateOrJoinRequiredGroup(doc: Document): boolean {
  const main = doc.querySelector('[role="main"]') ?? doc.body;
  const text = (main?.textContent ?? '').slice(0, 6000);
  return PRIVATE_GROUP_RE.test(text);
}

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
 * Execute a thorough single-group scroll scan in Auto mode:
 * - Waits up to 4.5s for Facebook's SPA feed to finish hydrating initial posts.
 * - Stops immediately on checkpoint / CAPTCHA / login prompt / block notice.
 * - Does NOT stop early on already-seen posts so every pass refreshes engagement numbers
 *   (enabling accurate growth tracking) AND scrolls all the way down to `maxPostAgeDays` (default 30d).
 * - Requires 5 consecutive posts older than `maxPostAgeDays` (resetting whenever a newer post appears)
 *   so pinned or suggested old posts near the top never abort the scan prematurely.
 * - Patiently waits 2–4s per scroll and allows 5 stalled scrolls while checking scrollHeight growth
 *   so Facebook's lazy-loaded feed batches have plenty of time to arrive.
 */
export async function runAutoScrollGroupScan(
  command: AutoScanCommand,
  hydrateLinks: () => Promise<void>,
): Promise<AutoScrollScanResult> {
  const startedAt = Date.now();
  const maxDurationMs = command.maxDurationSeconds * 1000;
  const collected = new Map<string, CapturedPost>();

  let lastGroupKey: string | null = null;
  let lastGroupUrl: string | null = null;
  let lastGroupName: string | null = null;
  let lastSessionState: SessionState = 'unknown';
  let lastStopReason: string | null = null;
  let maxArticlesSeen = 0;
  let healthyCount = 0;
  let consecutiveStalls = 0;
  let lastScrollHeight = 0;
  let stoppedBy: AutoScrollScanResult['stoppedBy'] = 'feed_exhausted';

  // Wait patiently for Facebook Comet SPA to render initial feed articles before scanning
  const waitDeadline = Date.now() + INITIAL_FEED_WAIT_MAX_MS;
  while (Date.now() < waitDeadline) {
    const hasArticles =
      document.querySelectorAll('[role="article"], [aria-posinset], [data-ad-preview="message"]')
        .length > 0;
    if (hasArticles || isPrivateOrJoinRequiredGroup(document)) {
      break;
    }
    await sleep(INITIAL_FEED_POLL_MS);
  }
  await sleep(600);

  while (true) {
    await hydrateLinks();
    const parsed = parseGroupFeed(document, window.location.href, new Date());

    lastGroupKey = parsed.groupKey ?? lastGroupKey;
    lastGroupUrl = parsed.groupUrl ?? lastGroupUrl;
    lastGroupName = parsed.groupName ?? lastGroupName;
    lastSessionState = parsed.sessionState;
    lastStopReason = parsed.stopReason;
    maxArticlesSeen = Math.max(maxArticlesSeen, parsed.totalArticlesSeen);

    // Hard Stop Rule: immediately abort on blocked or logged-out login prompt
    if (parsed.sessionState === 'blocked' || parsed.sessionState === 'logged_out') {
      stoppedBy = 'stop_rule';
      break;
    }

    const prevSize = collected.size;
    const nowMs = Date.now();
    let consecutiveOldPosts = 0;

    // If 0 posts were parsed and Facebook displays a private/join-required wall,
    // flag as private_group so Admin knows to join the group.
    if (
      collected.size === 0 &&
      parsed.capturedPosts.length === 0 &&
      isPrivateOrJoinRequiredGroup(document)
    ) {
      stoppedBy = 'private_group';
      break;
    }

    for (const post of parsed.capturedPosts) {
      if (isPostOlderThanCutoff(post.postedAt, command.maxPostAgeDays, nowMs)) {
        consecutiveOldPosts += 1;
        continue;
      }
      // Reset consecutive old-post counter whenever a post within maxPostAgeDays appears
      // so pinned or recommended older posts near the top never stop scanning prematurely.
      consecutiveOldPosts = 0;

      // Always keep the latest parsed snapshot (including refreshed reactions/comments/shares)
      if (collected.has(post.fbPostId)) {
        collected.set(post.fbPostId, post);
      } else if (collected.size < command.maxPosts) {
        collected.set(post.fbPostId, post);
      }
    }

    if (collected.size >= command.maxPosts) {
      stoppedBy = 'max_posts';
      break;
    }

    if (consecutiveOldPosts >= CONSECUTIVE_OLD_POSTS_STOP) {
      stoppedBy = 'max_post_age';
      break;
    }

    if (Date.now() - startedAt >= maxDurationMs) {
      stoppedBy = 'max_duration';
      break;
    }

    const currentScrollHeight = document.documentElement?.scrollHeight ?? document.body?.scrollHeight ?? 0;
    const grewPosts = collected.size > prevSize;
    const grewHeight = currentScrollHeight > lastScrollHeight + 80;
    lastScrollHeight = Math.max(lastScrollHeight, currentScrollHeight);

    if (!grewPosts && !grewHeight) {
      consecutiveStalls += 1;
      if (consecutiveStalls >= STALL_SCROLL_LIMIT) {
        stoppedBy = 'feed_exhausted';
        break;
      }
    } else if (grewPosts) {
      consecutiveStalls = 0;
    }

    // Scroll decisively down (~1.15x viewport) and wait 2-4s for Facebook's next feed batch to load
    const scrollDelta = Math.max(700, Math.round(window.innerHeight * 1.15));
    window.scrollBy({ top: scrollDelta, behavior: 'smooth' });

    const minMs = Math.max(2000, command.scrollPauseMinSeconds * 1000);
    const maxMs = Math.max(minMs + 500, command.scrollPauseMaxSeconds * 1000);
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
