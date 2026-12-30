import { describe, expect, it } from 'vitest';
import {
  buildPhase0Export,
  createInitialStorageState,
  mergeFeedScanIntoState,
} from '../storage.js';

describe('Phase 0 local storage & feasibility report builder', () => {
  const samplePost = {
    fbPostId: '1001',
    url: 'https://www.facebook.com/groups/demo/posts/1001/',
    authorName: 'Author',
    text: 'Sample post text',
    type: 'text' as const,
    imageUrls: [],
    postedAt: '2026-12-30T01:00:00.000Z',
    reactions: 50,
    comments: 5,
    shares: null,
    groupUrl: 'https://www.facebook.com/groups/demo/',
    groupKey: 'demo',
    groupName: 'Demo Group',
    sessionState: 'logged_out' as const,
    capturedAt: '2026-12-30T03:00:00.000Z',
    textHash: '0123456789abcdef',
    parseFlags: {
      hasPermalink: true,
      hasContent: true,
      hasMetrics: true,
      hasPostedAt: true,
      isHealthy: true,
    },
  };

  it('keeps logged_out and logged_in scans separate for side-by-side Phase 0 comparison and deduplicates re-scans', () => {
    let state = createInitialStorageState();

    state = mergeFeedScanIntoState(state, {
      groupKey: 'demo',
      groupUrl: 'https://www.facebook.com/groups/demo/',
      groupName: 'Demo Group',
      sessionState: 'logged_out',
      stopReason: null,
      totalArticlesSeen: 1,
      unidentifiedArticlesCount: 0,
      capturedPosts: [samplePost],
      scannedAt: '2026-12-30T03:00:00.000Z',
    });

    // Re-scanning the exact same post in logged_out mode should remain idempotent (still 1 post)
    state = mergeFeedScanIntoState(state, {
      groupKey: 'demo',
      groupUrl: 'https://www.facebook.com/groups/demo/',
      groupName: 'Demo Group',
      sessionState: 'logged_out',
      stopReason: null,
      totalArticlesSeen: 1,
      unidentifiedArticlesCount: 0,
      capturedPosts: [{ ...samplePost, shares: 3 }],
      scannedAt: '2026-12-30T03:01:00.000Z',
    });

    // Scanning the same group while logged in creates a separate comparison bucket
    state = mergeFeedScanIntoState(state, {
      groupKey: 'demo',
      groupUrl: 'https://www.facebook.com/groups/demo/',
      groupName: 'Demo Group',
      sessionState: 'logged_in',
      stopReason: null,
      totalArticlesSeen: 1,
      unidentifiedArticlesCount: 0,
      capturedPosts: [{ ...samplePost, sessionState: 'logged_in' }],
      scannedAt: '2026-12-30T03:05:00.000Z',
    });

    const report = buildPhase0Export(state, new Date('2026-12-30T03:10:00.000Z'));
    expect(report.groups).toHaveLength(2);
    expect(report.summary.totalPosts).toBe(2);
    expect(report.summary.overallParseHealth).toBe(1);

    const loggedOutPost = report.posts.find((p) => p.sessionState === 'logged_out');
    expect(loggedOutPost?.shares).toBe(3);
  });

  it('auto-disables assist mode when a blocked / checkpoint state is recorded', () => {
    const initial = createInitialStorageState();
    expect(initial.assistEnabled).toBe(true);

    const next = mergeFeedScanIntoState(initial, {
      groupKey: 'demo',
      groupUrl: 'https://www.facebook.com/groups/demo/',
      groupName: 'Demo Group',
      sessionState: 'blocked',
      stopReason: 'captcha_detected',
      totalArticlesSeen: 0,
      unidentifiedArticlesCount: 0,
      capturedPosts: [],
      scannedAt: '2026-12-30T03:00:00.000Z',
    });

    expect(next.assistEnabled).toBe(false);
    expect(next.lastBlockedReason).toBe('captcha_detected');
  });
});
