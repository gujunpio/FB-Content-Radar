import type { GroupTier } from './schemas.js';

const FACEBOOK_GROUP_HOSTS = new Set([
  'www.facebook.com',
  'web.facebook.com',
  'facebook.com',
  'm.facebook.com',
  'mbasic.facebook.com',
  'touch.facebook.com',
  'fb.com',
  'www.fb.com',
  'm.fb.com',
]);

/** Non-group Facebook navigation paths under /groups/... that must be ignored */
const RESERVED_GROUP_SLUGS = new Set([
  'feed',
  'discover',
  'joins',
  'create',
  'notifications',
  'search',
  'category',
  'categories',
]);

export interface CanonicalGroupUrl {
  url: string;
  fallbackName: string;
  kind: 'group' | 'share';
  slug: string;
}

export interface ParsedBulkGroupEntry {
  fbUrl: string;
  name: string;
  tags: string[];
  tier: GroupTier;
  wasCleaned: boolean;
}

export interface BulkGroupParseResult {
  entries: ParsedBulkGroupEntry[];
  totalDetected: number;
  duplicatesRemoved: number;
  suffixesCleaned: number;
  ignoredLines: number;
}

/**
 * Normalize any pasted Facebook Group URL into its canonical form:
 * - Strips query params (?locale=vi_VN, ?mibextid=..., ?ref=..., etc.) and #hash
 * - Strips extra subpaths (/about, /members, /posts/..., /permalink/..., /media, etc.)
 * - Unifies m./mbasic./web./fb.com hosts to https://www.facebook.com
 * - Supports bare URLs without https://
 */
export function canonicalizeFacebookGroupUrl(rawInput: string): CanonicalGroupUrl | null {
  const trimmed = rawInput
    .trim()
    .replace(/^[<("'`[\s]+/, '')
    .replace(/[>)"'`.,;!?\s]+$/, '');

  if (!trimmed) {
    return null;
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(withProtocol);
    const host = parsed.hostname.toLowerCase();
    if (!FACEBOOK_GROUP_HOSTS.has(host)) {
      return null;
    }

    const groupMatch = parsed.pathname.match(/^\/groups\/([^/?#]+)/i);
    if (groupMatch && groupMatch[1]) {
      const slug = groupMatch[1].trim();
      if (!slug || RESERVED_GROUP_SLUGS.has(slug.toLowerCase())) {
        return null;
      }
      return {
        url: `https://www.facebook.com/groups/${slug}/`,
        fallbackName: slug,
        kind: 'group',
        slug,
      };
    }

    const shareMatch = parsed.pathname.match(/^\/share\/g\/([^/?#]+)/i);
    if (shareMatch && shareMatch[1]) {
      const code = shareMatch[1].trim();
      if (!code) {
        return null;
      }
      return {
        url: `https://www.facebook.com/share/g/${code}/`,
        fallbackName: `share-${code}`,
        kind: 'share',
        slug: code,
      };
    }

    return null;
  } catch {
    return null;
  }
}

const FB_URL_REGEX =
  /(?:https?:\/\/)?(?:(?:www|web|m|mbasic|touch)\.)?(?:facebook|fb)\.com\/(?:groups|share\/g)\/[^\s"'<>)\]]+/gi;

function extractOptionalLineName(lineWithoutUrl: string): string {
  const cleaned = lineWithoutUrl
    .replace(/^\s*(?:\d+[.)\]-]|[-*•–—|:,])\s*/g, '')
    .replace(/\s*[-–—|:,]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Ignore pure punctuation or very short noise
  if (cleaned.length < 2 || /^[\d\s.,;:|\-–—()[\]/]+$/.test(cleaned)) {
    return '';
  }
  return cleaned.slice(0, 160);
}

/**
 * Parse arbitrary pasted plain text containing Facebook group links (1 per line or mixed with notes).
 * Automatically strips extra query/path suffixes and deduplicates URLs.
 */
export function parseBulkGroupText(
  rawText: string,
  options?: { defaultTier?: GroupTier; defaultTags?: string[] },
): BulkGroupParseResult {
  const tier: GroupTier = options?.defaultTier ?? 'B';
  const tags = (options?.defaultTags ?? []).map((t) => t.trim()).filter(Boolean);

  const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/);
  const byCanonicalLower = new Map<string, ParsedBulkGroupEntry>();

  let totalDetected = 0;
  let duplicatesRemoved = 0;
  let suffixesCleaned = 0;
  let ignoredLines = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    const matches = Array.from(line.matchAll(FB_URL_REGEX));
    if (matches.length === 0) {
      ignoredLines += 1;
      continue;
    }

    // Only infer a custom name from surrounding text if there is a single URL on the line
    const lineRemainder =
      matches.length === 1 ? line.replace(matches[0]![0], ' ') : '';
    const inferredName = matches.length === 1 ? extractOptionalLineName(lineRemainder) : '';

    let matchedValidOnLine = false;
    for (const match of matches) {
      const rawUrlToken = match[0];
      const canonical = canonicalizeFacebookGroupUrl(rawUrlToken);
      if (!canonical) {
        continue;
      }

      matchedValidOnLine = true;
      totalDetected += 1;

      const trimmedToken = rawUrlToken.replace(/[>)"'`.,;!?\s]+$/, '');
      const normalizedRawWithSlash = /^https?:\/\//i.test(trimmedToken)
        ? trimmedToken
        : `https://${trimmedToken}`;
      const wasCleaned =
        normalizedRawWithSlash !== canonical.url &&
        `${normalizedRawWithSlash}/` !== canonical.url;

      if (wasCleaned) {
        suffixesCleaned += 1;
      }

      const key = canonical.url.toLowerCase();
      const existing = byCanonicalLower.get(key);
      if (existing) {
        duplicatesRemoved += 1;
        if (inferredName && existing.name === canonical.fallbackName) {
          existing.name = inferredName;
        }
        continue;
      }

      byCanonicalLower.set(key, {
        fbUrl: canonical.url,
        name: inferredName || canonical.fallbackName,
        tags: [...tags],
        tier,
        wasCleaned,
      });
    }

    if (!matchedValidOnLine) {
      ignoredLines += 1;
    }
  }

  return {
    entries: Array.from(byCanonicalLower.values()),
    totalDetected,
    duplicatesRemoved,
    suffixesCleaned,
    ignoredLines,
  };
}
