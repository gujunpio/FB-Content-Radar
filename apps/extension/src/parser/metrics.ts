import { ATTRIBUTES, METRIC_PATTERNS, SELECTORS } from '../selectors.js';

export interface ParsedMetrics {
  reactions: number | null;
  comments: number | null;
  shares: number | null;
}

/**
 * Parse a Vietnamese or English compact/formatted count into a non-negative integer.
 * Returns null if unreadable (never invents 0).
 *
 * Examples:
 * - "120" -> 120
 * - "1,2K" / "1.2K" / "1,2 N" / "1,2 nghìn" -> 1200
 * - "3 triệu" / "1,5 tr" / "1.5M" -> 3000000 / 1500000
 * - "1.234" / "1,234" -> 1234
 */
export function parseCompactNumber(raw: string | null | undefined): number | null {
  if (!raw) {
    return null;
  }

  const normalized = raw
    .normalize('NFC')
    .replace(/\u00a0/g, ' ')
    .trim();

  if (!normalized) {
    return null;
  }

  const match = normalized.match(
    /(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(?:(tỷ|ty|triệu|trieu|nghìn|nghin|ngàn|ngan|tr|k|m|b|n)(?![\p{L}\p{N}]))?/iu,
  );

  if (!match || !match[1]) {
    return null;
  }

  const rawNum = match[1];
  const suffix = (match[2] ?? '').toLowerCase();

  let multiplier = 1;
  if (suffix === 'k' || suffix === 'n' || suffix === 'nghìn' || suffix === 'nghin' || suffix === 'ngàn' || suffix === 'ngan') {
    multiplier = 1_000;
  } else if (suffix === 'm' || suffix === 'tr' || suffix === 'triệu' || suffix === 'trieu') {
    multiplier = 1_000_000;
  } else if (suffix === 'b' || suffix === 'tỷ' || suffix === 'ty') {
    multiplier = 1_000_000_000;
  }

  let numericValue: number;

  if (multiplier > 1) {
    // With a scale suffix (K, M, triệu, ...), both "." and "," with 1-2 trailing digits are decimals (e.g. "1,2K", "1.5 triệu").
    const decimalNormalized = rawNum.replace(/,/g, '.');
    numericValue = Number.parseFloat(decimalNormalized);
  } else {
    // Without a scale suffix, groups of 3 digits after "." or "," are thousand separators (e.g. "1.234", "1,234,567").
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(rawNum)) {
      numericValue = Number.parseInt(rawNum.replace(/[.,]/g, ''), 10);
    } else if (/^\d+$/.test(rawNum)) {
      numericValue = Number.parseInt(rawNum, 10);
    } else {
      // Ambiguous bare decimal without suffix (e.g. "1.5") is not a valid integer engagement count.
      return null;
    }
  }

  if (!Number.isFinite(numericValue) || numericValue < 0) {
    return null;
  }

  return Math.round(numericValue * multiplier);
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

const NUMBER_TOKEN_SOURCE =
  '(?<![\\p{L}\\p{N}])(\\d{1,3}(?:[.,]\\d{3})+|\\d+(?:[.,]\\d+)?)\\s*(?:(tỷ|ty|triệu|trieu|nghìn|nghin|ngàn|ngan|tr|k|m|b|n)(?![\\p{L}\\p{N}]))?';

const COMMENT_BEFORE_REGEX = new RegExp(
  `${NUMBER_TOKEN_SOURCE}\\s*(?:comments?|bình luận)(?![\\p{L}\\p{N}])`,
  'iu',
);
const COMMENT_AFTER_REGEX = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:comments?|bình luận)\\s*[:\\-]\\s*${NUMBER_TOKEN_SOURCE}`,
  'iu',
);

const SHARE_BEFORE_REGEX = new RegExp(
  `${NUMBER_TOKEN_SOURCE}\\s*(?:shares?|lượt chia sẻ|chia sẻ)(?![\\p{L}\\p{N}])`,
  'iu',
);
const SHARE_AFTER_REGEX = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:shares?|lượt chia sẻ|chia sẻ)\\s*[:\\-]\\s*${NUMBER_TOKEN_SOURCE}`,
  'iu',
);

const REACTION_BEFORE_REGEX = new RegExp(
  `${NUMBER_TOKEN_SOURCE}\\s*(?:all\\s+reactions?|reactions?|likes?|lượt thích|cảm xúc|người|people)(?![\\p{L}\\p{N}])`,
  'iu',
);
const REACTION_AFTER_REGEX = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:all\\s+reactions?|reactions?|likes?|like|love|care|haha|wow|sad|angry|tất cả cảm xúc|cảm xúc|lượt thích|yêu thích|thương thương|buồn|phẫn nộ|thích)\\s*[:\\-]\\s*${NUMBER_TOKEN_SOURCE}`,
  'iu',
);

function parseContextualCount(text: string, beforeRe: RegExp, afterRe: RegExp): number | null {
  const before = text.match(beforeRe);
  if (before && before[1]) {
    return parseCompactNumber(`${before[1]}${before[2] ? ` ${before[2]}` : ''}`);
  }
  const after = text.match(afterRe);
  if (after && after[1]) {
    return parseCompactNumber(`${after[1]}${after[2] ? ` ${after[2]}` : ''}`);
  }
  return null;
}

function extractReactionNumberFromText(text: string): number | null {
  // Handle "You and 120 others" / "Bạn và 120 người khác"
  const youAndOthers = text.match(
    /(?:you|bạn)\s+(?:and|và)\s+(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?\s*(?:k|m|b|tr|triệu|nghìn|n)?)\s+(?:others?|người khác)/iu,
  );
  if (youAndOthers && youAndOthers[1]) {
    const othersCount = parseCompactNumber(youAndOthers[1]);
    return othersCount !== null ? othersCount + 1 : null;
  }

  // Only match numbers directly paired with reaction keywords (never digits inside usernames like "SpeedyParsnip7922")
  const contextual = parseContextualCount(text, REACTION_BEFORE_REGEX, REACTION_AFTER_REGEX);
  if (contextual !== null) {
    return contextual;
  }

  // Allow bare compact count strings (e.g. "42", "1,2K", "3 triệu") when the whole string is a count
  const trimmed = text.trim();
  if (METRIC_PATTERNS.bareCompactCount.test(trimmed)) {
    return parseCompactNumber(trimmed);
  }

  return null;
}

function extractCommentNumberFromText(text: string): number | null {
  return parseContextualCount(text, COMMENT_BEFORE_REGEX, COMMENT_AFTER_REGEX);
}

function extractShareNumberFromText(text: string): number | null {
  return parseContextualCount(text, SHARE_BEFORE_REGEX, SHARE_AFTER_REGEX);
}

/**
 * Extract engagement metrics (reactions, comments, shares) from a top-level post article.
 * Any unreadable metric remains null.
 */
export function extractMetricsFromArticle(article: Element): ParsedMetrics {
  let reactionsTotal: number | null = null;
  let comments: number | null = null;
  let shares: number | null = null;

  const individualReactions = new Map<string, number>();

  const labeledNodes = Array.from(article.querySelectorAll(SELECTORS.buttonOrLinkWithLabel));
  for (const node of labeledNodes) {
    if (isInsideNestedComment(node, article)) {
      continue;
    }
    const ariaLabel = (node.getAttribute(ATTRIBUTES.ariaLabel) ?? '').trim();
    if (!ariaLabel || METRIC_PATTERNS.actionButtonOnly.test(ariaLabel)) {
      continue;
    }

    const visibleNodeText = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    const visibleBareCount = METRIC_PATTERNS.bareCompactCount.test(visibleNodeText)
      ? parseCompactNumber(visibleNodeText)
      : null;

    if (METRIC_PATTERNS.commentLabel.test(ariaLabel)) {
      const value = extractCommentNumberFromText(ariaLabel) ?? visibleBareCount;
      if (value !== null && (comments === null || value > comments)) {
        comments = value;
      }
      continue;
    }

    if (METRIC_PATTERNS.shareLabel.test(ariaLabel)) {
      const value = extractShareNumberFromText(ariaLabel) ?? visibleBareCount;
      if (value !== null && (shares === null || value > shares)) {
        shares = value;
      }
      continue;
    }

    if (METRIC_PATTERNS.reactionLabel.test(ariaLabel)) {
      const value = extractReactionNumberFromText(ariaLabel) ?? visibleBareCount;
      if (value === null) {
        continue;
      }

      const isTotal =
        /(?:all\s+reactions?|tất cả cảm xúc|reactions?|cảm xúc|lượt thích|likes?|bày tỏ cảm xúc)/i.test(
          ariaLabel,
        ) && !/^(?:like|thích)\s*:/i.test(ariaLabel);

      if (isTotal) {
        if (reactionsTotal === null || value > reactionsTotal) {
          reactionsTotal = value;
        }
      } else {
        // Individual reaction pill e.g. "Like: 45 people", "Love: 12 people", "Thích: 45 người"
        const typeKey = ariaLabel.split(':')[0]?.trim().toLowerCase() ?? 'reaction';
        const existing = individualReactions.get(typeKey);
        if (existing === undefined || value > existing) {
          individualReactions.set(typeKey, value);
        }
      }
    }
  }

  // Inspect text of interactive metric elements (Facebook often renders "34 bình luận" / "12 lượt chia sẻ" as plain button text)
  const textNodes = Array.from(article.querySelectorAll(SELECTORS.interactiveMetricElement));
  for (const node of textNodes) {
    if (isInsideNestedComment(node, article)) {
      continue;
    }
    const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 60 || METRIC_PATTERNS.actionButtonOnly.test(text)) {
      continue;
    }

    if (comments === null && METRIC_PATTERNS.commentLabel.test(text)) {
      const value = extractCommentNumberFromText(text);
      if (value !== null) {
        comments = value;
      }
      continue;
    }

    if (shares === null && METRIC_PATTERNS.shareLabel.test(text)) {
      const value = extractShareNumberFromText(text);
      if (value !== null) {
        shares = value;
      }
      continue;
    }

    if (reactionsTotal === null && METRIC_PATTERNS.reactionLabel.test(text)) {
      const value = extractReactionNumberFromText(text);
      if (value !== null) {
        reactionsTotal = value;
      }
    }
  }

  // Check reaction toolbar sibling / container for compact bare reaction total (e.g. "1,2K" next to reaction icons)
  const toolbars = Array.from(article.querySelectorAll(SELECTORS.toolbar)).filter(
    (tb) => !isInsideNestedComment(tb, article),
  );

  if (reactionsTotal === null) {
    for (const toolbar of toolbars) {
      const parent = toolbar.parentElement;
      if (!parent) {
        continue;
      }
      for (const child of Array.from(parent.children)) {
        if (child === toolbar) {
          continue;
        }
        const text = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (
          text &&
          text.length <= 24 &&
          !METRIC_PATTERNS.commentLabel.test(text) &&
          !METRIC_PATTERNS.shareLabel.test(text)
        ) {
          const value = extractReactionNumberFromText(text);
          if (value !== null) {
            reactionsTotal = value;
            break;
          }
        }
      }
      if (reactionsTotal !== null) {
        break;
      }
    }
  }

  let reactions = reactionsTotal;
  if (reactions === null && individualReactions.size > 0) {
    let sum = 0;
    for (const count of individualReactions.values()) {
      sum += count;
    }
    reactions = sum;
  }

  // Fallback for Facebook's compact engagement bar where comments & shares render as bare numeric
  // [role="button"] elements (e.g. "40" then "1") without the words "comments"/"shares".
  if (comments === null || shares === null) {
    const bareCounterValues: number[] = [];
    const roleButtons = Array.from(article.querySelectorAll(SELECTORS.roleButton));

    for (const btn of roleButtons) {
      if (isInsideNestedComment(btn, article)) {
        continue;
      }
      // Exclude reaction pills inside [role="toolbar"]
      if (btn.closest(SELECTORS.toolbar)) {
        continue;
      }
      const ariaLabel = (btn.getAttribute(ATTRIBUTES.ariaLabel) ?? '').trim();
      if (ariaLabel && METRIC_PATTERNS.reactionLabel.test(ariaLabel)) {
        continue;
      }

      const text = (btn.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!text || !METRIC_PATTERNS.bareCompactCount.test(text)) {
        continue;
      }

      // Skip only if this button is immediately adjacent to a reaction toolbar (the reaction total button)
      const isImmediateToolbarTotal = toolbars.some(
        (tb) => tb.nextElementSibling === btn || tb.previousElementSibling === btn,
      );
      if (isImmediateToolbarTotal) {
        continue;
      }

      const parsed = parseCompactNumber(text);
      if (parsed !== null) {
        bareCounterValues.push(parsed);
      }
    }

    if (comments === null && bareCounterValues[0] !== undefined) {
      comments = bareCounterValues[0];
    }
    if (shares === null && bareCounterValues[1] !== undefined) {
      shares = bareCounterValues[1];
    }
  }

  return {
    reactions,
    comments,
    shares,
  };
}
