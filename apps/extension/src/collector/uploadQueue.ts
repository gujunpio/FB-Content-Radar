import { IngestBatchSchema, type IngestBatch, type IngestPost } from '@group-trend-radar/shared';
import { z } from 'zod';

export const UPLOAD_QUEUE_STORAGE_KEY = 'gtr_upload_queue_v1';
const MAX_POSTS_PER_BATCH = 10; // Section 8
const MAX_QUEUED_BATCHES = 50;
const BASE_BACKOFF_MS = 30_000; // 30s
const MAX_BACKOFF_MS = 30 * 60_000; // 30 min

export const QueuedIngestItemSchema = z.object({
  id: z.uuid(),
  batch: IngestBatchSchema,
  attempts: z.number().int().nonnegative(),
  nextAttemptAt: z.iso.datetime({ offset: true }),
  lastError: z.string().nullable(),
});
export type QueuedIngestItem = z.infer<typeof QueuedIngestItemSchema>;

const QueueArraySchema = z.array(QueuedIngestItemSchema);

export function computeBackoffMs(attempts: number): number {
  const exponent = Math.max(0, Math.min(attempts - 1, 8));
  return Math.min(BASE_BACKOFF_MS * Math.pow(2, exponent), MAX_BACKOFF_MS);
}

/**
 * Split a group scan's posts into Worker-compliant batches of at most 10 posts each (Section 8).
 */
export function chunkPostsIntoIngestBatches(params: {
  scanId: string;
  groupId: string;
  groupName?: string | null;
  emptyReason?: string | null;
  parseHealth: number;
  posts: readonly IngestPost[];
}): IngestBatch[] {
  const { scanId, groupId, groupName, emptyReason, parseHealth, posts } = params;
  if (posts.length === 0) {
    if (!emptyReason) {
      return [];
    }
    return [
      IngestBatchSchema.parse({
        scanId,
        groupId,
        groupName: groupName ?? null,
        emptyReason,
        parseHealth,
        posts: [],
      }),
    ];
  }

  const batches: IngestBatch[] = [];
  for (let i = 0; i < posts.length; i += MAX_POSTS_PER_BATCH) {
    const slice = posts.slice(i, i + MAX_POSTS_PER_BATCH);
    batches.push(
      IngestBatchSchema.parse({
        scanId,
        groupId,
        groupName: groupName ?? null,
        parseHealth,
        posts: slice,
      }),
    );
  }
  return batches;
}

export async function loadUploadQueue(): Promise<QueuedIngestItem[]> {
  const res = await chrome.storage.local.get(UPLOAD_QUEUE_STORAGE_KEY);
  const parsed = QueueArraySchema.safeParse(res[UPLOAD_QUEUE_STORAGE_KEY]);
  return parsed.success ? parsed.data : [];
}

export async function saveUploadQueue(items: QueuedIngestItem[]): Promise<void> {
  await chrome.storage.local.set({
    [UPLOAD_QUEUE_STORAGE_KEY]: items.slice(0, MAX_QUEUED_BATCHES),
  });
}

export async function enqueueIngestBatches(
  batches: readonly IngestBatch[],
  now: Date = new Date(),
): Promise<number> {
  if (batches.length === 0) {
    return (await loadUploadQueue()).length;
  }

  const existing = await loadUploadQueue();
  const nowIso = now.toISOString();
  const newItems: QueuedIngestItem[] = batches.map((batch) => ({
    id: crypto.randomUUID(),
    batch,
    attempts: 0,
    nextAttemptAt: nowIso,
    lastError: null,
  }));

  const combined = [...existing, ...newItems].slice(-MAX_QUEUED_BATCHES);
  await saveUploadQueue(combined);
  return combined.length;
}

export interface DrainQueueResult {
  uploaded: number;
  remaining: number;
  authFailed: boolean;
  nextRetryAt: string | null;
}

/**
 * Drain due batches from chrome.storage.local to Worker `POST /api/ingest` with exponential backoff.
 */
export async function drainUploadQueue(params: {
  workerBaseUrl: string;
  ingestToken: string;
  fetcher?: typeof fetch;
  now?: Date;
}): Promise<DrainQueueResult> {
  const baseUrl = params.workerBaseUrl.trim().replace(/\/+$/, '');
  const token = params.ingestToken.trim();
  const doFetch = params.fetcher ?? ((input, init) => fetch(input, init));
  const now = params.now ?? new Date();

  const queue = await loadUploadQueue();
  if (queue.length === 0 || !baseUrl || !token) {
    return { uploaded: 0, remaining: queue.length, authFailed: false, nextRetryAt: null };
  }

  const remaining: QueuedIngestItem[] = [];
  let uploaded = 0;
  let authFailed = false;
  let earliestNextMs: number | null = null;

  for (const item of queue) {
    if (authFailed) {
      remaining.push(item);
      continue;
    }

    const dueMs = Date.parse(item.nextAttemptAt);
    if (Number.isFinite(dueMs) && dueMs > now.getTime()) {
      remaining.push(item);
      earliestNextMs = earliestNextMs === null ? dueMs : Math.min(earliestNextMs, dueMs);
      continue;
    }

    try {
      const response = await doFetch(`${baseUrl}/api/ingest`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(item.batch),
      });

      if (response.ok) {
        uploaded += 1;
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        authFailed = true;
        remaining.push({
          ...item,
          attempts: item.attempts + 1,
          lastError: `HTTP ${response.status} unauthorized`,
        });
        continue;
      }

      // Drop permanently invalid 400/404 payloads so they don't block the queue forever
      if (response.status === 400 || response.status === 404) {
        console.warn('[GTR uploadQueue] Dropping non-retryable batch:', response.status);
        continue;
      }

      // Retry 429 / 5xx with exponential backoff
      const nextAttempts = item.attempts + 1;
      const nextMs = now.getTime() + computeBackoffMs(nextAttempts);
      earliestNextMs = earliestNextMs === null ? nextMs : Math.min(earliestNextMs, nextMs);
      remaining.push({
        ...item,
        attempts: nextAttempts,
        nextAttemptAt: new Date(nextMs).toISOString(),
        lastError: `HTTP ${response.status}`,
      });
    } catch (error) {
      const nextAttempts = item.attempts + 1;
      const nextMs = now.getTime() + computeBackoffMs(nextAttempts);
      earliestNextMs = earliestNextMs === null ? nextMs : Math.min(earliestNextMs, nextMs);
      remaining.push({
        ...item,
        attempts: nextAttempts,
        nextAttemptAt: new Date(nextMs).toISOString(),
        lastError: error instanceof Error ? error.message : String(error),
      });
    }
  }

  await saveUploadQueue(remaining);

  return {
    uploaded,
    remaining: remaining.length,
    authFailed,
    nextRetryAt: earliestNextMs ? new Date(earliestNextMs).toISOString() : null,
  };
}
