import { ATTRIBUTES, SELECTORS } from '../selectors.js';
import { isProfileUrl } from './permalink.js';

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_PATTERN = /(?:\+84|0)(?:[\s.-]?\d){8,10}\b/g;

/**
 * Produce a sanitized HTML snapshot of the visible group feed for fixture testing (Section 5.4).
 * Strips scripts, styles, iframes, inline event handlers, profile URLs, emails, and phone numbers.
 */
export function sanitizeFeedHtml(doc: Document): string {
  const mainRoot = doc.querySelector(SELECTORS.mainContainer);
  const feedsInMain = mainRoot ? Array.from(mainRoot.querySelectorAll(SELECTORS.feedContainer)) : [];
  const allFeeds = feedsInMain.length > 0 ? feedsInMain : Array.from(doc.querySelectorAll(SELECTORS.feedContainer));

  let sourceRoot: Element | null = null;
  let bestScore = -1;
  for (const feed of allFeeds) {
    const score = feed.querySelectorAll(SELECTORS.postUnitSignals).length * 10 + feed.children.length;
    if (score > bestScore) {
      bestScore = score;
      sourceRoot = feed;
    }
  }

  if (!sourceRoot || bestScore <= 0) {
    sourceRoot = mainRoot ?? doc.body;
  }
  if (!sourceRoot) {
    return '<!doctype html><html lang="vi"><body></body></html>';
  }

  const clone = sourceRoot.cloneNode(true) as Element;

  // Remove executable / non-content tags
  for (const el of Array.from(clone.querySelectorAll(SELECTORS.sanitizeRemove))) {
    el.remove();
  }

  // Strip inline event handlers and redact profile URLs
  const allElements = [clone, ...Array.from(clone.querySelectorAll('*'))];
  for (const el of allElements) {
    for (const attr of Array.from(el.attributes)) {
      const attrName = attr.name.toLowerCase();
      if (attrName.startsWith('on') || attrName === 'srcdoc') {
        el.removeAttribute(attr.name);
        continue;
      }
      if (attrName === ATTRIBUTES.href && isProfileUrl(attr.value)) {
        el.setAttribute(ATTRIBUTES.href, '#redacted-profile');
      }
    }
  }

  // Redact emails and phone numbers in text nodes using TreeWalker
  const walker = doc.createTreeWalker(clone, 4 /* NodeFilter.SHOW_TEXT */);
  let node = walker.nextNode();
  while (node) {
    if (node.nodeValue) {
      node.nodeValue = node.nodeValue
        .replace(EMAIL_PATTERN, '[redacted-email]')
        .replace(PHONE_PATTERN, '[redacted-phone]');
    }
    node = walker.nextNode();
  }

  const headingSelector = SELECTORS.groupTitleCandidates[0];
  const heading = headingSelector ? doc.querySelector(headingSelector)?.textContent?.trim() : undefined;
  const safeHeading = heading ? heading.replace(/[<>&"]/g, '') : 'Sanitized Facebook Group Fixture';

  return `<!doctype html>\n<html lang="vi">\n<head><meta charset="utf-8"><title>${safeHeading}</title></head>\n<body>\n<h1>${safeHeading}</h1>\n${clone.outerHTML}\n</body>\n</html>\n`;
}
