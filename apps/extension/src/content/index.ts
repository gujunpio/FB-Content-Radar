import { ExtensionMessageSchema, type FeedScanPayload } from '../messages.js';
import {
  canonicalizeGroupUrl,
  detectSessionState,
  extractGroupKeyFromUrl,
  isGroupPageUrl,
  parseGroupFeed,
  sanitizeFeedHtml,
} from '../parser/index.js';
import { SELECTORS } from '../selectors.js';
import { STORAGE_KEY } from '../storage.js';
import { runAutoScrollGroupScan } from './autoScroll.js';

const SCAN_DEBOUNCE_MS = 1_200;
const MAX_HYDRATE_LINKS = 20;

let debounceTimer: number | null = null;
let assistEnabledCache = true;
let autoScanInProgress = false;
let lastHref = window.location.href;

/**
 * Logged-in Facebook lazily hydrates timestamp anchor hrefs from "?__cft__[0]=..." to
 * "/groups/<id>/posts/<postId>/" when hovered/focused. Dispatching a passive mouseover/mouseout
 * triggers Facebook's own client-side href hydration without clicking or navigating.
 */
async function hydrateObfuscatedPostLinks(): Promise<void> {
  const links = Array.from(document.querySelectorAll(SELECTORS.obfuscatedPostLink)).slice(
    0,
    MAX_HYDRATE_LINKS,
  );
  if (links.length === 0) {
    return;
  }

  for (const link of links) {
    link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
    link.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, cancelable: true }));
  }

  await new Promise((resolve) => window.setTimeout(resolve, 60));

  for (const link of links) {
    link.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, cancelable: true }));
    link.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, cancelable: true }));
  }
}

async function syncAssistSetting(): Promise<boolean> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    const raw = result[STORAGE_KEY] as { assistEnabled?: boolean } | undefined;
    assistEnabledCache = raw?.assistEnabled ?? true;
  } catch {
    assistEnabledCache = true;
  }
  return assistEnabledCache;
}

async function runScanAndPersist(): Promise<{
  ok: boolean;
  isGroupPage: boolean;
  capturedCount: number;
  totalArticlesSeen: number;
  parseHealth: number;
  sessionState: string;
  stopReason: string | null;
}> {
  const pageUrl = window.location.href;
  const isGroup = isGroupPageUrl(pageUrl);
  const detection = detectSessionState(document, pageUrl);

  if (!isGroup) {
    return {
      ok: true,
      isGroupPage: false,
      capturedCount: 0,
      totalArticlesSeen: 0,
      parseHealth: 0,
      sessionState: detection.sessionState,
      stopReason: detection.stopReason,
    };
  }

  await hydrateObfuscatedPostLinks();
  const parsed = parseGroupFeed(document, pageUrl, new Date());
  if (!parsed.groupKey || !parsed.groupUrl) {
    return {
      ok: false,
      isGroupPage: false,
      capturedCount: 0,
      totalArticlesSeen: 0,
      parseHealth: 0,
      sessionState: parsed.sessionState,
      stopReason: parsed.stopReason,
    };
  }

  // Stop capturing immediately if checkpoint / CAPTCHA / block wall detected (Section 5.3)
  if (parsed.sessionState === 'blocked') {
    assistEnabledCache = false;
  }

  if (parsed.totalArticlesSeen > 0 || parsed.sessionState === 'blocked') {
    const payload: FeedScanPayload = {
      groupKey: parsed.groupKey,
      groupUrl: parsed.groupUrl,
      groupName: parsed.groupName,
      sessionState: parsed.sessionState,
      stopReason: parsed.stopReason,
      totalArticlesSeen: parsed.totalArticlesSeen,
      unidentifiedArticlesCount: parsed.unidentifiedArticlesCount,
      capturedPosts: parsed.capturedPosts,
      scannedAt: new Date().toISOString(),
    };

    try {
      await chrome.runtime.sendMessage({
        type: 'RECORD_FEED_SCAN',
        payload,
      });
    } catch (error) {
      console.warn('[GTR content] Failed to send scan payload to background:', error);
    }
  }

  return {
    ok: true,
    isGroupPage: true,
    capturedCount: parsed.capturedPosts.length,
    totalArticlesSeen: parsed.totalArticlesSeen,
    parseHealth: parsed.parseHealth,
    sessionState: parsed.sessionState,
    stopReason: parsed.stopReason,
  };
}

function scheduleAssistScan(): void {
  if (autoScanInProgress || !assistEnabledCache || !isGroupPageUrl(window.location.href)) {
    return;
  }
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
  }
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    window.requestAnimationFrame(() => {
      void runScanAndPersist();
    });
  }, SCAN_DEBOUNCE_MS);
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[STORAGE_KEY]) {
    return;
  }
  const newVal = changes[STORAGE_KEY].newValue as { assistEnabled?: boolean } | undefined;
  assistEnabledCache = newVal?.assistEnabled ?? true;
  if (assistEnabledCache) {
    scheduleAssistScan();
  }
});

chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
  const parsed = ExtensionMessageSchema.safeParse(rawMessage);
  if (!parsed.success) {
    return false;
  }

  const message = parsed.data;

  if (message.type === 'GET_TAB_CONTEXT') {
    const pageUrl = window.location.href;
    const isGroup = isGroupPageUrl(pageUrl);
    const detection = detectSessionState(document, pageUrl);
    sendResponse({
      ok: true,
      isGroupPage: isGroup,
      groupKey: extractGroupKeyFromUrl(pageUrl),
      groupUrl: canonicalizeGroupUrl(pageUrl),
      sessionState: detection.sessionState,
      stopReason: detection.stopReason,
    });
    return false;
  }

  if (message.type === 'SCAN_NOW') {
    void (async () => {
      const result = await runScanAndPersist();
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === 'EXPORT_FIXTURE') {
    const pageUrl = window.location.href;
    const groupKey = extractGroupKeyFromUrl(pageUrl) ?? 'facebook-page';
    const html = sanitizeFeedHtml(document);
    sendResponse({
      ok: true,
      filename: `fixture-${groupKey}-${Date.now()}.html`,
      html,
    });
    return false;
  }

  if (message.type === 'AUTO_SCAN_GROUP') {
    void (async () => {
      if (autoScanInProgress) {
        sendResponse({ ok: false, error: 'auto_scan_already_running' });
        return;
      }
      autoScanInProgress = true;
      try {
        const result = await runAutoScrollGroupScan(message, hydrateObfuscatedPostLinks);
        sendResponse(result);
      } finally {
        autoScanInProgress = false;
      }
    })();
    return true;
  }

  return false;
});

const observer = new MutationObserver(() => {
  if (window.location.href !== lastHref) {
    lastHref = window.location.href;
    scheduleAssistScan();
    return;
  }
  if (!autoScanInProgress && assistEnabledCache && isGroupPageUrl(window.location.href)) {
    scheduleAssistScan();
  }
});

void (async () => {
  await syncAssistSetting();
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
  window.addEventListener('scroll', scheduleAssistScan, { passive: true });
  window.addEventListener('popstate', scheduleAssistScan);
  if (assistEnabledCache && isGroupPageUrl(window.location.href)) {
    scheduleAssistScan();
  }
})();
