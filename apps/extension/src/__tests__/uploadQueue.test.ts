import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chunkPostsIntoIngestBatches,
  computeBackoffMs,
  drainUploadQueue,
  enqueueIngestBatches,
  loadUploadQueue,
} from '../collector/uploadQueue.js';

describe('Phase 3 persistent upload queue & exponential backoff', () => {
  const store = new Map<string, unknown>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: store.get(key) })),
          set: vi.fn(async (obj: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(obj)) {
              store.set(k, v);
            }
          }),
        },
      },
    });
  });

  it('chunks 20 posts into 2 Worker-compliant batches of max 10 posts each', () => {
    const posts = Array.from({ length: 20 }, (_, idx) => ({
      fbPostId: `p_${idx + 1}`,
      url: `https://www.facebook.com/groups/g1/posts/${idx + 1}/`,
      authorName: `Author ${idx + 1}`,
      text: `Post ${idx + 1}`,
      type: 'text' as const,
      imageUrls: [],
      postedAt: '2026-12-30T03:00:00.000Z',
      reactions: 10,
      comments: 2,
      shares: null,
    }));

    const batches = chunkPostsIntoIngestBatches({
      scanId: '11111111-1111-4111-8111-111111111111',
      groupId: 'g1',
      parseHealth: 1,
      posts,
    });

    expect(batches).toHaveLength(2);
    expect(batches[0]?.posts).toHaveLength(10);
    expect(batches[1]?.posts).toHaveLength(10);
  });

  it('retries 5xx errors with exponential backoff and drains successfully when Worker recovers', async () => {
    expect(computeBackoffMs(1)).toBe(30_000);
    expect(computeBackoffMs(2)).toBe(60_000);
    expect(computeBackoffMs(3)).toBe(120_000);
    expect(computeBackoffMs(10)).toBe(1_800_000); // capped at 30 min

    const batches = chunkPostsIntoIngestBatches({
      scanId: '33333333-3333-4333-8333-333333333333',
      groupId: 'g1',
      parseHealth: 0.9,
      posts: [
        {
          fbPostId: 'p1',
          url: 'https://www.facebook.com/groups/g1/posts/1/',
          authorName: 'A',
          text: 'Hello',
          type: 'text',
          imageUrls: [],
          postedAt: null,
          reactions: 5,
          comments: null,
          shares: null,
        },
      ],
    });

    const t0 = new Date('2026-12-30T04:00:00.000Z');
    await enqueueIngestBatches(batches, t0);

    // 1st attempt fails with 503 -> kept in storage with 30s backoff
    const failRes = await drainUploadQueue({
      workerBaseUrl: 'https://radar.example.workers.dev',
      ingestToken: 'gtr_ing_tok',
      now: t0,
      fetcher: vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 })),
    });
    expect(failRes.uploaded).toBe(0);
    expect(failRes.remaining).toBe(1);
    expect(failRes.authFailed).toBe(false);
    expect(failRes.nextRetryAt).toBe('2026-12-30T04:00:30.000Z');

    // Immediate retry before backoff expires skips network call
    const mockFetchBeforeDue = vi.fn();
    const earlyRes = await drainUploadQueue({
      workerBaseUrl: 'https://radar.example.workers.dev',
      ingestToken: 'gtr_ing_tok',
      now: new Date('2026-12-30T04:00:10.000Z'),
      fetcher: mockFetchBeforeDue,
    });
    expect(mockFetchBeforeDue).not.toHaveBeenCalled();
    expect(earlyRes.remaining).toBe(1);

    // After backoff expires, 200 OK clears the queue
    const okRes = await drainUploadQueue({
      workerBaseUrl: 'https://radar.example.workers.dev',
      ingestToken: 'gtr_ing_tok',
      now: new Date('2026-12-30T04:00:35.000Z'),
      fetcher: vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    });
    expect(okRes.uploaded).toBe(1);
    expect(okRes.remaining).toBe(0);
    expect(await loadUploadQueue()).toHaveLength(0);
  });

  it('flags authFailed on 401 so background stops collector immediately', async () => {
    const batches = chunkPostsIntoIngestBatches({
      scanId: '44444444-4444-4444-8444-444444444444',
      groupId: 'g1',
      parseHealth: 1,
      posts: [
        {
          fbPostId: 'p2',
          url: 'https://www.facebook.com/groups/g1/posts/2/',
          authorName: null,
          text: 'Hello',
          type: 'text',
          imageUrls: [],
          postedAt: null,
          reactions: 1,
          comments: null,
          shares: null,
        },
      ],
    });
    const now = new Date('2026-12-30T04:00:00.000Z');
    await enqueueIngestBatches(batches, now);

    const res = await drainUploadQueue({
      workerBaseUrl: 'https://radar.example.workers.dev',
      ingestToken: 'bad_token',
      now,
      fetcher: vi.fn().mockResolvedValue(new Response('unauthorized', { status: 401 })),
    });
    expect(res.authFailed).toBe(true);
    expect(res.remaining).toBe(1);
  });
});
