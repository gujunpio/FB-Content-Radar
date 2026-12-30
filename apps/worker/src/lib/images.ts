import { isKnownFacebookCdnUrl } from '@group-trend-radar/shared';

export const MAX_IMAGES_PER_POST = 2;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB per Section 8

const ALLOWED_CONTENT_TYPES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/avif', 'avif'],
]);

export interface ImageCopyResult {
  fetched: number;
  stored: number;
  skipped: number;
  bytesStored: number;
  rowsRead: number;
  rowsWritten: number;
  errors: string[];
}

export type ImageFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Read a Response stream with a strict byte cap so an oversized remote response
 * can never exhaust the Worker's 128 MB memory limit.
 */
async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel();
      return null;
    }
  }

  if (!response.body) {
    return null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return null;
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

/**
 * Copy up to 2 images per post from known Facebook CDN hosts into R2 at ingest time (Section 8).
 * Idempotent: skips any (post_id, position) already stored in post_images without refetching.
 */
export async function copyPostImagesToR2(params: {
  db: D1Database;
  bucket: R2Bucket;
  postId: string;
  imageUrls: readonly string[];
  fetcher?: ImageFetcher;
}): Promise<ImageCopyResult> {
  const { db, bucket, postId, imageUrls } = params;
  const doFetch: ImageFetcher = params.fetcher ?? ((input, init) => fetch(input, init));

  const result: ImageCopyResult = {
    fetched: 0,
    stored: 0,
    skipped: 0,
    bytesStored: 0,
    rowsRead: 0,
    rowsWritten: 0,
    errors: [],
  };

  const candidates = imageUrls.slice(0, MAX_IMAGES_PER_POST);
  if (candidates.length === 0) {
    return result;
  }

  const existingQuery = await db
    .prepare('SELECT position, r2_key FROM post_images WHERE post_id = ?')
    .bind(postId)
    .all<{ position: number; r2_key: string }>();

  result.rowsRead += existingQuery.meta?.rows_read ?? 0;
  const existingPositions = new Set(existingQuery.results.map((r) => r.position));

  for (let position = 0; position < candidates.length; position += 1) {
    const sourceUrl = candidates[position];
    if (!sourceUrl) {
      continue;
    }

    if (existingPositions.has(position)) {
      result.skipped += 1;
      continue;
    }

    if (!isKnownFacebookCdnUrl(sourceUrl)) {
      result.errors.push(`Rejected non-Facebook CDN image URL at position ${position}`);
      continue;
    }

    try {
      result.fetched += 1;
      const response = await doFetch(sourceUrl, {
        redirect: 'manual',
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8',
        },
      });

      if (!response.ok) {
        await response.body?.cancel();
        result.errors.push(`Image fetch HTTP ${response.status} at position ${position}`);
        continue;
      }

      const rawType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
      const ext = ALLOWED_CONTENT_TYPES.get(rawType);
      if (!ext) {
        await response.body?.cancel();
        result.errors.push(`Unsupported image content-type "${rawType}" at position ${position}`);
        continue;
      }

      const bytes = await readBoundedBytes(response, MAX_IMAGE_BYTES);
      if (!bytes) {
        result.errors.push(`Image empty or exceeds 2 MB limit at position ${position}`);
        continue;
      }

      const r2Key = `posts/${postId}/${position}.${ext}`;
      await bucket.put(r2Key, bytes, {
        httpMetadata: {
          contentType: rawType,
          cacheControl: 'public, max-age=2592000, immutable',
        },
      });

      const insertRes = await db
        .prepare(
          'INSERT OR IGNORE INTO post_images (id, post_id, source_url, r2_key, position) VALUES (?, ?, ?, ?, ?)',
        )
        .bind(crypto.randomUUID(), postId, sourceUrl, r2Key, position)
        .run();

      result.rowsWritten += insertRes.meta?.rows_written ?? 0;
      result.stored += 1;
      result.bytesStored += bytes.byteLength;
    } catch (error) {
      result.errors.push(
        `Image copy error at position ${position}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return result;
}
