import type { SessionState } from '@group-trend-radar/shared';
import { SELECTORS, STOP_CUE_PATTERNS } from '../selectors.js';

export interface SessionDetectionResult {
  sessionState: SessionState;
  stopReason: string | null;
}

/**
 * Detect visible session / block cues from the page DOM and URL only.
 * Hard limit (Section 2): NEVER read cookies, localStorage auth tokens, or credentials.
 */
export function detectSessionState(doc: Document, pageUrl: string): SessionDetectionResult {
  // 1. Check URL cues for checkpoint / login redirect
  for (const cue of STOP_CUE_PATTERNS) {
    if (cue.reason === 'checkpoint_url' && cue.pattern.test(pageUrl)) {
      return { sessionState: 'blocked', stopReason: cue.reason };
    }
  }

  // 2. Check visible CAPTCHA iframes / widgets
  if (doc.querySelector(SELECTORS.captchaFrame)) {
    return { sessionState: 'blocked', stopReason: 'captcha_detected' };
  }

  // 3. Check page body text for explicit checkpoint / block / login wall notices
  const visibleText = (doc.body?.textContent ?? '').slice(0, 12_000);
  for (const cue of STOP_CUE_PATTERNS) {
    if (cue.reason === 'checkpoint_url') {
      continue;
    }
    if (cue.pattern.test(visibleText)) {
      if (cue.reason === 'login_required_wall') {
        // Public groups viewed logged out often render a bottom/top login banner while still showing feed posts.
        const hasFeedArticles = doc.querySelectorAll(SELECTORS.article).length > 0;
        if (hasFeedArticles) {
          return { sessionState: 'logged_out', stopReason: null };
        }
        return { sessionState: 'blocked', stopReason: cue.reason };
      }
      return { sessionState: 'blocked', stopReason: cue.reason };
    }
  }

  // 4. Check logged-in navigation cues vs visible login form
  const hasLoggedInNav = SELECTORS.loggedInNavCues.some((sel) => Boolean(doc.querySelector(sel)));
  if (hasLoggedInNav) {
    return { sessionState: 'logged_in', stopReason: null };
  }

  if (doc.querySelector(SELECTORS.loginForm)) {
    return { sessionState: 'logged_out', stopReason: null };
  }

  return { sessionState: 'unknown', stopReason: null };
}
