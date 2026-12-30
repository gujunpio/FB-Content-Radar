import {
  ALLOWED_FB_CDN_HOST_SUFFIXES,
  FACEBOOK_HOSTS,
  IGNORED_IMAGE_URL_PATTERNS,
  PERMALINK_PATTERNS,
} from '../selectors.js';

export interface ExtractedPermalink {
  fbPostId: string;
  url: string;
}

function safeParseUrl(raw: string, baseUrl?: string): URL | null {
  try {
    return baseUrl ? new URL(raw, baseUrl) : new URL(raw);
  } catch {
    return null;
  }
}

export function isFacebookHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return FACEBOOK_HOSTS.includes(lower);
}

/**
 * Returns true if the URL points to a Facebook Group page (/groups/<slug-or-id>).
 * Excludes generic /groups/feed or /groups/discover pages.
 */
export function isGroupPageUrl(urlString: string): boolean {
  const key = extractGroupKeyFromUrl(urlString);
  return key !== null;
}

const RESERVED_GROUP_PATHS = new Set(['feed', 'discover', 'joins', 'notifications', 'create']);

export function extractGroupKeyFromUrl(urlString: string): string | null {
  const parsed = safeParseUrl(urlString);
  if (!parsed || !isFacebookHost(parsed.hostname)) {
    return null;
  }

  const match = parsed.pathname.match(PERMALINK_PATTERNS.groupPath);
  if (!match || !match[1]) {
    return null;
  }

  const groupKey = match[1].trim();
  if (!groupKey || RESERVED_GROUP_PATHS.has(groupKey.toLowerCase())) {
    return null;
  }

  return groupKey;
}

export function canonicalizeGroupUrl(urlString: string): string | null {
  const key = extractGroupKeyFromUrl(urlString);
  if (!key) {
    return null;
  }
  return `https://www.facebook.com/groups/${key}/`;
}

/**
 * Extract canonical Facebook Group post permalink and stable fbPostId from an anchor href.
 * Strips tracking query parameters (__cft__, __tn__, ref, etc.).
 */
export function extractPermalinkFromHref(
  href: string,
  baseUrl: string,
  fallbackGroupKey?: string | null,
): ExtractedPermalink | null {
  if (!href || href.startsWith('#') || href.startsWith('javascript:')) {
    return null;
  }

  const parsed = safeParseUrl(href, baseUrl);
  if (!parsed || !isFacebookHost(parsed.hostname)) {
    return null;
  }

  // 1. Standard /groups/{groupKey}/posts/{postId} or /groups/{groupKey}/permalink/{postId}
  const postPathMatch = parsed.pathname.match(PERMALINK_PATTERNS.groupPostPath);
  if (postPathMatch && postPathMatch[1] && postPathMatch[2]) {
    const groupKey = postPathMatch[1];
    const fbPostId = postPathMatch[2];
    return {
      fbPostId,
      url: `https://www.facebook.com/groups/${groupKey}/posts/${fbPostId}/`,
    };
  }

  // 2. /groups/{groupKey}/?multi_permalinks={postId}
  const groupMatch = parsed.pathname.match(PERMALINK_PATTERNS.groupPath);
  const multiId = parsed.searchParams.get(PERMALINK_PATTERNS.multiPermalinkParam);
  if (groupMatch && groupMatch[1] && multiId && /^\d+$/.test(multiId)) {
    return {
      fbPostId: multiId,
      url: `https://www.facebook.com/groups/${groupMatch[1]}/posts/${multiId}/`,
    };
  }

  // 3. Legacy /permalink.php?story_fbid={postId}&id={groupId}
  if (PERMALINK_PATTERNS.legacyPermalinkPath.test(parsed.pathname)) {
    const storyFbid = parsed.searchParams.get('story_fbid');
    const idParam = parsed.searchParams.get('id');
    if (storyFbid && /^\d+$/.test(storyFbid)) {
      const groupSegment = idParam || fallbackGroupKey;
      if (groupSegment) {
        return {
          fbPostId: storyFbid,
          url: `https://www.facebook.com/groups/${groupSegment}/posts/${storyFbid}/`,
        };
      }
      return {
        fbPostId: storyFbid,
        url: `https://www.facebook.com/permalink.php?story_fbid=${storyFbid}`,
      };
    }
  }

  // 4. Photo link inside group post: /photo/?fbid=...&set=gm.{postId} or pcb.{postId}
  const setParam = parsed.searchParams.get('set');
  if (setParam) {
    const setMatch = setParam.match(PERMALINK_PATTERNS.photoSetGroupPost);
    if (setMatch && setMatch[1] && fallbackGroupKey) {
      const fbPostId = setMatch[1];
      return {
        fbPostId,
        url: `https://www.facebook.com/groups/${fallbackGroupKey}/posts/${fbPostId}/`,
      };
    }
  }

  // 5. Group-shared reel link fallback if no standard post permalink exists
  const reelMatch = parsed.pathname.match(PERMALINK_PATTERNS.reelPath);
  if (reelMatch && reelMatch[1]) {
    const reelId = reelMatch[1];
    return {
      fbPostId: `reel_${reelId}`,
      url: `https://www.facebook.com/reel/${reelId}/`,
    };
  }

  // 6. Group-shared video link fallback (e.g. /groups/{group}/videos/{id} or /videos/{id})
  const videoMatch = parsed.pathname.match(PERMALINK_PATTERNS.videoPath);
  if (videoMatch && videoMatch[1]) {
    const videoId = videoMatch[1];
    if (fallbackGroupKey) {
      return {
        fbPostId: `video_${videoId}`,
        url: `https://www.facebook.com/groups/${fallbackGroupKey}/posts/${videoId}/`,
      };
    }
    return {
      fbPostId: `video_${videoId}`,
      url: `https://www.facebook.com/watch/?v=${videoId}`,
    };
  }

  return null;
}

/**
 * Verify image URL belongs to known Facebook CDN hosts (Section 8)
 * and exclude tiny emoji/sprite/avatar assets.
 */
export function isAllowedFacebookCdnImage(urlString: string): boolean {
  const parsed = safeParseUrl(urlString);
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();
  const isKnownCdn = ALLOWED_FB_CDN_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(suffix),
  );
  if (!isKnownCdn) {
    return false;
  }

  if (IGNORED_IMAGE_URL_PATTERNS.some((pattern) => pattern.test(urlString))) {
    return false;
  }

  return true;
}

/**
 * Identify Facebook profile URLs so they are never collected or preserved in fixtures (Section 2).
 */
export function isProfileUrl(urlString: string, baseUrl = 'https://www.facebook.com'): boolean {
  const parsed = safeParseUrl(urlString, baseUrl);
  if (!parsed || !isFacebookHost(parsed.hostname)) {
    return false;
  }
  return PERMALINK_PATTERNS.profilePath.test(parsed.pathname);
}
