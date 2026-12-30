import { describe, expect, it } from 'vitest';
import {
  CapturedPostSchema,
  IngestBatchSchema,
  IngestPostSchema,
  PARSE_HEALTH_THRESHOLD,
  Phase0ExportSchema,
  computeTextHash,
  evaluatePostParseFlags,
  normalizePostText,
} from '../index.js';

describe('@group-trend-radar/shared', () => {
  it('validates a canonical ingest post with nullable metrics', () => {
    const parsed = IngestPostSchema.parse({
      fbPostId: '1234567890',
      url: 'https://www.facebook.com/groups/marketingvn/posts/1234567890/',
      authorName: null,
      text: 'Hello group trend radar',
      type: 'text',
      imageUrls: [],
      postedAt: '2026-12-30T03:00:00.000Z',
      reactions: 120,
      comments: 34,
      shares: null,
    });

    expect(parsed.shares).toBeNull();
    expect(parsed.authorName).toBeNull();
  });

  it('rejects ingest batches exceeding 10 posts or posts with >2 images', () => {
    expect(() =>
      IngestPostSchema.parse({
        fbPostId: '1',
        url: 'https://www.facebook.com/groups/g1/posts/1/',
        authorName: null,
        text: 'Too many images',
        type: 'image',
        imageUrls: [
          'https://scontent.fsgn5-1.fna.fbcdn.net/1.jpg',
          'https://scontent.fsgn5-1.fna.fbcdn.net/2.jpg',
          'https://scontent.fsgn5-1.fna.fbcdn.net/3.jpg',
        ],
        postedAt: null,
        reactions: null,
        comments: null,
        shares: null,
      }),
    ).toThrow();

    const posts = Array.from({ length: 11 }, (_, idx) => ({
      fbPostId: String(idx + 1),
      url: `https://www.facebook.com/groups/g1/posts/${idx + 1}/`,
      authorName: null,
      text: `Post ${idx + 1}`,
      type: 'text' as const,
      imageUrls: [],
      postedAt: null,
      reactions: 1,
      comments: null,
      shares: null,
    }));

    expect(() =>
      IngestBatchSchema.parse({
        scanId: '11111111-1111-4111-8111-111111111111',
        groupId: 'g1',
        parseHealth: 1,
        posts,
      }),
    ).toThrow();
  });

  it('evaluates parse health flags accurately without inventing metrics', () => {
    const healthy = evaluatePostParseFlags({
      fbPostId: '99',
      url: 'https://www.facebook.com/groups/g1/posts/99/',
      text: 'Some post text',
      imageUrls: [],
      reactions: 12,
      comments: null,
      shares: null,
      postedAt: null,
    });
    expect(healthy.isHealthy).toBe(true);
    expect(healthy.hasPostedAt).toBe(false);

    const missingMetrics = evaluatePostParseFlags({
      fbPostId: '100',
      url: 'https://www.facebook.com/groups/g1/posts/100/',
      text: 'Some post text',
      imageUrls: [],
      reactions: null,
      comments: null,
      shares: null,
      postedAt: '2026-12-30T02:00:00.000Z',
    });
    expect(missingMetrics.hasMetrics).toBe(false);
    expect(missingMetrics.isHealthy).toBe(false);
  });

  it('normalizes Vietnamese text and produces stable text hashes for repost collapsing', () => {
    const a = '🔥 Top 5 cách chạy Ads hiệu quả! https://example.com/a  ';
    const b = 'top 5 cách chạy ads hiệu quả';

    expect(normalizePostText(a)).toBe(normalizePostText(b));
    expect(computeTextHash(a)).toBe(computeTextHash(b));
    expect(computeTextHash('   https://only-url.test  ')).toBeNull();
  });

  it('validates Phase 0 export payload', () => {
    const post = CapturedPostSchema.parse({
      fbPostId: '777',
      url: 'https://www.facebook.com/groups/demo/posts/777/',
      authorName: 'Nguyen Van A',
      text: 'Demo post',
      type: 'text',
      imageUrls: [],
      postedAt: '2026-12-30T01:00:00.000Z',
      reactions: 5,
      comments: 1,
      shares: null,
      groupUrl: 'https://www.facebook.com/groups/demo/',
      groupKey: 'demo',
      groupName: 'Demo Group',
      sessionState: 'logged_in',
      capturedAt: '2026-12-30T03:00:00.000Z',
      textHash: computeTextHash('Demo post'),
      parseFlags: {
        hasPermalink: true,
        hasContent: true,
        hasMetrics: true,
        hasPostedAt: true,
        isHealthy: true,
      },
    });

    const report = Phase0ExportSchema.parse({
      schemaVersion: 'phase0-v1',
      exportedAt: '2026-12-30T03:05:00.000Z',
      timezone: 'Asia/Ho_Chi_Minh',
      parseHealthThreshold: PARSE_HEALTH_THRESHOLD,
      summary: {
        groupsCount: 1,
        totalPosts: 1,
        overallParseHealth: 1,
        groupsMeetingThreshold: 1,
      },
      groups: [
        {
          groupKey: 'demo',
          groupUrl: 'https://www.facebook.com/groups/demo/',
          groupName: 'Demo Group',
          sessionState: 'logged_in',
          totalArticlesSeen: 1,
          capturedPostsCount: 1,
          healthyPostsCount: 1,
          withPermalinkCount: 1,
          withContentCount: 1,
          withMetricsCount: 1,
          withPostedAtCount: 1,
          parseHealth: 1,
          meetsThreshold: true,
          lastScannedAt: '2026-12-30T03:00:00.000Z',
          stopReason: null,
        },
      ],
      posts: [post],
    });

    expect(report.summary.groupsMeetingThreshold).toBe(1);
  });
});
