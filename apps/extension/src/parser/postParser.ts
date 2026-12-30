import {
  CapturedPostSchema,
  PARSE_HEALTH_THRESHOLD,
  computeTextHash,
  evaluatePostParseFlags,
  type CapturedPost,
  type PostType,
  type SessionState,
} from '@group-trend-radar/shared';
import {
  ATTRIBUTES,
  COMMENT_ARTICLE_LABEL_PATTERNS,
  METRIC_PATTERNS,
  SELECTORS,
} from '../selectors.js';
import { extractMetricsFromArticle } from './metrics.js';
import {
  canonicalizeGroupUrl,
  extractGroupKeyFromUrl,
  extractPermalinkFromHref,
  isAllowedFacebookCdnImage,
  type ExtractedPermalink,
} from './permalink.js';
import { detectSessionState } from './session.js';
import { parseFacebookTimestamp } from './time.js';

export interface FeedParseResult {
  groupKey: string | null;
  groupUrl: string | null;
  groupName: string | null;
  sessionState: SessionState;
  stopReason: string | null;
  totalArticlesSeen: number;
  capturedPosts: CapturedPost[];
  unidentifiedArticlesCount: number;
  healthyPostsCount: number;
  withPermalinkCount: number;
  withContentCount: number;
  withMetricsCount: number;
  withPostedAtCount: number;
  parseHealth: number;
  meetsThreshold: boolean;
}

const MAX_IMAGES_PER_POST = 2;
const MIN_CONTENT_IMAGE_DIMENSION = 64;
const EMAIL_OR_PHONE_REGEX = /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:\+?\d[\d\s().-]{7,}\d))/i;

function isCommentArticle(el: Element): boolean {
  const label = el.getAttribute(ATTRIBUTES.ariaLabel) ?? '';
  return Boolean(label && COMMENT_ARTICLE_LABEL_PATTERNS.some((pattern) => pattern.test(label)));
}

function isInsideNestedComment(el: Element, rootArticle: Element): boolean {
  let current: Element | null = el.parentElement;
  while (current && current !== rootArticle) {
    if (current.getAttribute(ATTRIBUTES.role) === 'article') {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

function isLoadingSkeletonArticle(article: Element): boolean {
  const hasStatus = Boolean(article.querySelector(SELECTORS.loadingStatus));
  if (!hasStatus) {
    return false;
  }
  const hasAnchor = Boolean(article.querySelector(SELECTORS.anchorWithHref));
  const hasImage = Boolean(article.querySelector(SELECTORS.image));
  const hasSignal = Boolean(article.querySelector(SELECTORS.postUnitSignals));
  return !hasAnchor && !hasImage && !hasSignal;
}

/**
 * Pick the active group feed container inside [role="main"] (Facebook SPA can keep stale/sidebar
 * [role="feed"] nodes in the DOM, so blindly using querySelector('[role="feed"]') can hit an empty one).
 */
function findActiveFeedRoot(doc: Document): Element | Document {
  const mainRoots = Array.from(doc.querySelectorAll(SELECTORS.mainContainer));
  const candidateFeeds: Element[] = [];

  for (const mainRoot of mainRoots) {
    candidateFeeds.push(...Array.from(mainRoot.querySelectorAll(SELECTORS.feedContainer)));
  }

  if (candidateFeeds.length === 0) {
    candidateFeeds.push(...Array.from(doc.querySelectorAll(SELECTORS.feedContainer)));
  }

  if (candidateFeeds.length === 0) {
    return mainRoots[0] ?? doc;
  }

  // Prefer the feed containing the most post signals / child nodes
  let bestFeed: Element | null = null;
  let bestScore = -1;
  for (const feed of candidateFeeds) {
    const signalCount = feed.querySelectorAll(SELECTORS.postUnitSignals).length;
    const articleCount = feed.querySelectorAll(SELECTORS.article).length;
    const score = signalCount * 10 + articleCount * 3 + feed.children.length;
    if (score > bestScore) {
      bestScore = score;
      bestFeed = feed;
    }
  }

  return bestFeed ?? candidateFeeds[0] ?? doc;
}

function getTopLevelPostArticles(doc: Document): Element[] {
  const feedRoot = findActiveFeedRoot(doc);
  const isFeedElement =
    feedRoot !== doc && 'matches' in feedRoot && feedRoot.matches(SELECTORS.feedContainer);

  // Strategy 1: Standard top-level [role="article"] elements (logged-out & classic Comet)
  const allArticles = Array.from(feedRoot.querySelectorAll(SELECTORS.article));
  const topLevelArticles = allArticles.filter((article) => {
    if (isCommentArticle(article) || isLoadingSkeletonArticle(article)) {
      return false;
    }
    let parent = article.parentElement;
    while (parent && parent !== feedRoot) {
      if (parent.getAttribute(ATTRIBUTES.role) === 'article') {
        return false;
      }
      parent = parent.parentElement;
    }
    return true;
  });

  // Strategy 2: Logged-in Comet feed items carrying [aria-posinset]
  // Search within [role="main"] (or doc) so virtualized posinset items outside [role="feed"] are also captured.
  const mainScope = doc.querySelector(SELECTORS.mainContainer) ?? doc;
  const posinsetItems = Array.from(mainScope.querySelectorAll(SELECTORS.posinsetItem)).filter(
    (item) => {
      if (isCommentArticle(item) || isLoadingSkeletonArticle(item)) {
        return false;
      }
      let parent = item.parentElement;
      while (parent && parent !== mainScope) {
        if (parent.hasAttribute('aria-posinset')) {
          return false;
        }
        parent = parent.parentElement;
      }
      return Boolean(item.querySelector(SELECTORS.postUnitSignals));
    },
  );

  // Strategy 3: Direct child elements of [role="feed"] carrying post signals (logged-in Comet groups
  // where posts omit role="article" and aria-posinset)
  const directUnits = isFeedElement
    ? Array.from(feedRoot.children).filter((child) => {
        if (isCommentArticle(child) || isLoadingSkeletonArticle(child)) {
          return false;
        }
        return Boolean(child.querySelector(SELECTORS.postUnitSignals));
      })
    : [];

  // Prefer Strategy 1 when top-level [role="article"] covers all visible post units;
  // otherwise pick the richer logged-in Comet strategy (posinset or direct feed children).
  if (
    topLevelArticles.length > 0 &&
    topLevelArticles.length >= posinsetItems.length &&
    topLevelArticles.length >= directUnits.length
  ) {
    return topLevelArticles;
  }

  if (posinsetItems.length > 0 && posinsetItems.length >= directUnits.length) {
    return posinsetItems;
  }

  if (directUnits.length > 0) {
    return directUnits;
  }

  if (topLevelArticles.length > 0) {
    return topLevelArticles;
  }

  // Strategy 4: Fallback if Facebook omitted [role="feed"] completely — walk up from message blocks
  // inside [role="main"] to distinct post containers
  const messageBlocks = Array.from(
    feedRoot.querySelectorAll(SELECTORS.postMessageContainers.join(', ')),
  );
  const discoveredCards: Element[] = [];
  for (const block of messageBlocks) {
    if (block.closest(SELECTORS.article) && isCommentArticle(block.closest(SELECTORS.article)!)) {
      continue;
    }
    let card: Element | null = block.parentElement;
    let bestCard: Element | null = null;
    let depth = 0;
    while (card && card !== feedRoot && depth < 8) {
      const hasLinkOrToolbar = Boolean(
        card.querySelector(SELECTORS.anchorWithHref) &&
          (card.querySelector(SELECTORS.toolbar) || card.querySelector(SELECTORS.roleButton)),
      );
      const messageCount = card.querySelectorAll(SELECTORS.postMessageContainers.join(', ')).length;
      if (messageCount > 1) {
        break;
      }
      if (hasLinkOrToolbar) {
        bestCard = card;
      }
      card = card.parentElement;
      depth += 1;
    }
    if (bestCard && !discoveredCards.includes(bestCard)) {
      discoveredCards.push(bestCard);
    }
  }

  return discoveredCards;
}

function extractGroupName(doc: Document): string | null {
  for (const selector of SELECTORS.groupTitleCandidates) {
    const el = doc.querySelector(selector);
    const text = (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text && text.length <= 160) {
      return text;
    }
  }
  const title = (doc.title ?? '').replace(/\s*\|\s*Facebook\s*$/i, '').trim();
  return title || null;
}

function extractPermalinkAndTime(
  article: Element,
  doc: Document,
  pageUrl: string,
  groupKey: string | null,
  now: Date,
): { permalink: ExtractedPermalink | null; postedAt: string | null } {
  let primaryPermalink: ExtractedPermalink | null = null;
  let fallbackPermalink: ExtractedPermalink | null = null;
  let commentDerivedPermalink: ExtractedPermalink | null = null;
  let postedAt: string | null = null;

  const anchors = Array.from(article.querySelectorAll(SELECTORS.anchorWithHref));

  for (const anchor of anchors) {
    const href = anchor.getAttribute(ATTRIBUTES.href) ?? '';
    const extracted = extractPermalinkFromHref(href, pageUrl, groupKey);

    if (isInsideNestedComment(anchor, article)) {
      // A nested comment link (/groups/{g}/posts/{postId}/?comment_id=...) still reveals the parent post's canonical ID
      if (
        !commentDerivedPermalink &&
        extracted &&
        extracted.url.includes('/groups/') &&
        extracted.url.includes('/posts/')
      ) {
        commentDerivedPermalink = extracted;
      }
      continue;
    }

    if (extracted) {
      const isStrongGroupPost = extracted.url.includes('/groups/') && extracted.url.includes('/posts/');
      if (isStrongGroupPost && !primaryPermalink) {
        primaryPermalink = extracted;
      } else if (!fallbackPermalink) {
        fallbackPermalink = extracted;
      }
    }

    // Check timestamp on both canonical permalink anchors and logged-in obfuscated (?__cft__) anchors via aria-describedby / aria-labelledby
    if (!postedAt) {
      postedAt = extractTimeFromElement(anchor, doc, now);
    }
  }

  // Fallback: inspect timestamp elements in non-comment nodes
  if (!postedAt) {
    const timeCandidates = Array.from(article.querySelectorAll(SELECTORS.timeCandidates));
    for (const candidate of timeCandidates) {
      if (isInsideNestedComment(candidate, article)) {
        continue;
      }
      const parsed = extractTimeFromElement(candidate, doc, now);
      if (parsed) {
        postedAt = parsed;
        break;
      }
    }
  }

  return {
    permalink: primaryPermalink ?? fallbackPermalink ?? commentDerivedPermalink,
    postedAt,
  };
}

function readAriaReferencedText(el: Element, doc: Document, attrName: string): string | null {
  const idList = (el.getAttribute(attrName) ?? '').trim();
  if (!idList) {
    return null;
  }
  const parts: string[] = [];
  for (const id of idList.split(/\s+/)) {
    const target = doc.getElementById(id);
    const text = (target?.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text) {
      parts.push(text);
    }
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

function extractTimeFromElement(el: Element, doc: Document, now: Date): string | null {
  const candidates = [
    el.getAttribute(ATTRIBUTES.datetime),
    el.getAttribute(ATTRIBUTES.dataUtime),
    // Logged-in Facebook puts exact full timestamps ("Thứ Tư, 30 Tháng 12, 2026 lúc 10:49") in aria-describedby
    readAriaReferencedText(el, doc, ATTRIBUTES.ariaDescribedBy),
    readAriaReferencedText(el, doc, ATTRIBUTES.ariaLabelledBy),
    el.getAttribute(ATTRIBUTES.ariaLabel),
    el.getAttribute(ATTRIBUTES.title),
    el.textContent,
  ];

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    const parsed = parseFacebookTimestamp(candidate, now);
    if (parsed) {
      return parsed;
    }
  }

  return null;
}

function extractAuthorName(article: Element): string | null {
  for (const selector of SELECTORS.authorHeadingCandidates) {
    const candidates = Array.from(article.querySelectorAll(selector));
    for (const el of candidates) {
      if (isInsideNestedComment(el, article)) {
        continue;
      }
      // Do not treat <h3> post headlines inside story_message as author names
      if (el.closest(SELECTORS.storyMessageWrapper)) {
        continue;
      }
      const name = (el.textContent ?? '')
        .replace(/\s+/g, ' ')
        .replace(/\s*·\s*(?:theo dõi|follow|đã thích|liked)\s*$/i, '')
        .trim();
      // Hard limit (Section 2): never store emails, phone numbers, or profile URLs
      if (name && name.length >= 2 && name.length <= 150 && !EMAIL_OR_PHONE_REGEX.test(name)) {
        return name;
      }
    }
  }
  return null;
}

/**
 * Collapse exact duplicated text that Facebook renders for colored-background posts
 * (e.g. visible overlay + visually hidden accessibility copy inside the same container).
 */
function deduplicateRepeatedText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length < 16) {
    return trimmed;
  }

  // Case 1: Exact concatenation without separator (S + S)
  if (trimmed.length % 2 === 0) {
    const half = trimmed.slice(0, trimmed.length / 2);
    if (half === trimmed.slice(trimmed.length / 2)) {
      return half.trim();
    }
  }

  // Case 2: Concatenation with single space or newline (S + " " + S)
  const mid = Math.floor(trimmed.length / 2);
  if (/\s/.test(trimmed[mid] ?? '')) {
    const left = trimmed.slice(0, mid).trim();
    const right = trimmed.slice(mid + 1).trim();
    if (left.length >= 8 && left === right) {
      return left;
    }
  }

  return trimmed;
}

function extractPostText(article: Element, authorName: string | null): string {
  const blocks: string[] = [];

  for (const selector of SELECTORS.postMessageContainers) {
    const containers = Array.from(article.querySelectorAll(selector));
    for (const container of containers) {
      if (isInsideNestedComment(container, article)) {
        continue;
      }
      const rawText = (container.textContent ?? '')
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .replace(METRIC_PATTERNS.seeMoreTokens, '')
        .trim();
      const text = deduplicateRepeatedText(rawText);
      if (text && !blocks.includes(text)) {
        blocks.push(text);
      }
    }
    if (blocks.length > 0) {
      return blocks.join('\n\n');
    }
  }

  // Fallback to [dir="auto"] blocks inside the article outside headings/toolbars/comments
  const dirBlocks = Array.from(article.querySelectorAll(SELECTORS.directionalTextBlock));
  for (const block of dirBlocks) {
    if (isInsideNestedComment(block, article)) {
      continue;
    }
    if (block.closest(SELECTORS.nonMessageAncestors)) {
      continue;
    }
    const text = (block.textContent ?? '')
      .replace(/\s+/g, ' ')
      .replace(METRIC_PATTERNS.seeMoreTokens, '')
      .trim();

    if (!text || /^facebook$/i.test(text)) {
      continue;
    }
    if (authorName && text === authorName) {
      continue;
    }
    if (
      METRIC_PATTERNS.actionButtonOnly.test(text) ||
      METRIC_PATTERNS.commentLabel.test(text) ||
      METRIC_PATTERNS.shareLabel.test(text) ||
      parseFacebookTimestamp(text) !== null
    ) {
      continue;
    }
    if (!blocks.includes(text)) {
      blocks.push(text);
    }
  }

  return blocks.join('\n\n');
}

function extractImageUrls(article: Element): string[] {
  const urls: string[] = [];
  const images = Array.from(article.querySelectorAll(SELECTORS.image));

  for (const img of images) {
    if (urls.length >= MAX_IMAGES_PER_POST) {
      break;
    }
    if (isInsideNestedComment(img, article)) {
      continue;
    }
    // Skip avatar images inside heading/author area
    if (img.closest(SELECTORS.nonContentImageAncestors)) {
      continue;
    }

    const widthAttr = Number.parseInt(img.getAttribute('width') ?? '', 10);
    const heightAttr = Number.parseInt(img.getAttribute('height') ?? '', 10);
    if (
      (Number.isFinite(widthAttr) && widthAttr > 0 && widthAttr <= MIN_CONTENT_IMAGE_DIMENSION) ||
      (Number.isFinite(heightAttr) && heightAttr > 0 && heightAttr <= MIN_CONTENT_IMAGE_DIMENSION)
    ) {
      continue;
    }

    const src = img.getAttribute(ATTRIBUTES.src) ?? '';
    if (!src || !isAllowedFacebookCdnImage(src)) {
      continue;
    }
    if (!urls.includes(src)) {
      urls.push(src);
    }
  }

  return urls;
}

function classifyPostType(article: Element, imageUrls: string[]): PostType {
  const videos = Array.from(article.querySelectorAll(SELECTORS.video)).filter(
    (el) => !isInsideNestedComment(el, article),
  );
  if (videos.length > 0) {
    return 'video';
  }

  const videoLinks = Array.from(article.querySelectorAll(SELECTORS.videoLink)).filter(
    (el) => !isInsideNestedComment(el, article),
  );
  if (videoLinks.length > 0) {
    return 'video';
  }

  if (imageUrls.length > 0) {
    return 'image';
  }

  const externalLinks = Array.from(article.querySelectorAll(SELECTORS.externalLink)).filter(
    (el) => !isInsideNestedComment(el, article),
  );
  if (externalLinks.length > 0) {
    return 'link';
  }

  return 'text';
}

/**
 * Parse all currently visible top-level posts on a Facebook Group page.
 */
export function parseGroupFeed(
  doc: Document,
  pageUrl: string,
  now: Date = new Date(),
): FeedParseResult {
  const groupKey = extractGroupKeyFromUrl(pageUrl);
  const groupUrl = canonicalizeGroupUrl(pageUrl);
  const groupName = extractGroupName(doc);
  const { sessionState, stopReason } = detectSessionState(doc, pageUrl);

  const articles = getTopLevelPostArticles(doc);
  const capturedByPostId = new Map<string, CapturedPost>();

  let unidentifiedArticlesCount = 0;
  let healthyPostsCount = 0;
  let withPermalinkCount = 0;
  let withContentCount = 0;
  let withMetricsCount = 0;
  let withPostedAtCount = 0;

  const capturedAt = now.toISOString();

  for (const article of articles) {
    const { permalink, postedAt } = extractPermalinkAndTime(article, doc, pageUrl, groupKey, now);
    const authorName = extractAuthorName(article);
    const text = extractPostText(article, authorName);
    const imageUrls = extractImageUrls(article);
    const metrics = extractMetricsFromArticle(article);
    const type = classifyPostType(article, imageUrls);

    const parseFlags = evaluatePostParseFlags({
      fbPostId: permalink?.fbPostId ?? null,
      url: permalink?.url ?? null,
      text,
      imageUrls,
      reactions: metrics.reactions,
      comments: metrics.comments,
      shares: metrics.shares,
      postedAt,
    });

    if (parseFlags.hasPermalink) withPermalinkCount += 1;
    if (parseFlags.hasContent) withContentCount += 1;
    if (parseFlags.hasMetrics) withMetricsCount += 1;
    if (parseFlags.hasPostedAt) withPostedAtCount += 1;
    if (parseFlags.isHealthy) healthyPostsCount += 1;

    if (!permalink || !groupKey || !groupUrl) {
      unidentifiedArticlesCount += 1;
      continue;
    }

    const candidate = CapturedPostSchema.safeParse({
      fbPostId: permalink.fbPostId,
      url: permalink.url,
      authorName,
      text,
      type,
      imageUrls,
      postedAt,
      reactions: metrics.reactions,
      comments: metrics.comments,
      shares: metrics.shares,
      groupUrl,
      groupKey,
      groupName,
      sessionState,
      capturedAt,
      textHash: computeTextHash(text),
      parseFlags,
    });

    if (candidate.success) {
      capturedByPostId.set(candidate.data.fbPostId, candidate.data);
    } else {
      unidentifiedArticlesCount += 1;
    }
  }

  const totalArticlesSeen = articles.length;
  const parseHealth =
    totalArticlesSeen > 0 ? Number((healthyPostsCount / totalArticlesSeen).toFixed(4)) : 0;

  return {
    groupKey,
    groupUrl,
    groupName,
    sessionState,
    stopReason,
    totalArticlesSeen,
    capturedPosts: Array.from(capturedByPostId.values()),
    unidentifiedArticlesCount,
    healthyPostsCount,
    withPermalinkCount,
    withContentCount,
    withMetricsCount,
    withPostedAtCount,
    parseHealth,
    meetsThreshold: totalArticlesSeen > 0 && parseHealth >= PARSE_HEALTH_THRESHOLD,
  };
}
