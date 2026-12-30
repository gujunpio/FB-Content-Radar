/**
 * Normalize post text for repost deduplication (Section 9).
 * Collapses whitespace, strips URLs and diacritics variation via NFC, lowercases.
 */
export function normalizePostText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Deterministic 64-bit FNV-1a hex hash over normalized post text.
 * Synchronous so it runs identically in browser content scripts, service workers, and Cloudflare Workers.
 * Returns null if normalized text is empty.
 */
export function computeTextHash(text: string): string | null {
  const normalized = normalizePostText(text);
  if (!normalized) {
    return null;
  }

  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  const bytes = new TextEncoder().encode(normalized);

  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }

  return hash.toString(16).padStart(16, '0');
}
