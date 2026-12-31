import type { SessionState } from '@group-trend-radar/shared';
import type { CollectorConfig, CollectorRuntimeState } from './config.js';

const VN_OFFSET_MS = 7 * 3_600_000;
const CONSECUTIVE_EMPTY_STOP_THRESHOLD = 3;
const MAX_SEEN_IDS_PER_GROUP = 60;

/**
 * Format YYYY-MM-DD in Asia/Ho_Chi_Minh timezone for daily cap rollover.
 */
export function getVnDateKey(now: Date = new Date()): string {
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Return current hour (0-23) in Asia/Ho_Chi_Minh timezone.
 */
export function getVnHour(now: Date = new Date()): number {
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  return vn.getUTCHours();
}

/**
 * Check whether `now` falls inside configured active hours [startHour, endHour) ICT.
 */
export function isWithinActiveHours(
  now: Date,
  startHour: number,
  endHour: number,
): boolean {
  const hour = getVnHour(now);
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  // Wrap-around window if ever configured
  return hour >= startHour || hour < endHour;
}

/**
 * Roll over daily counters on a new Vietnam calendar day.
 * CRITICAL (Section 5.3): Never auto-resumes a `stopped` collector across days or restarts!
 */
export function rolloverDayIfNeeded(
  state: CollectorRuntimeState,
  now: Date = new Date(),
): CollectorRuntimeState {
  const today = getVnDateKey(now);
  if (state.dayKeyVn === today) {
    return state;
  }
  return {
    ...state,
    dayKeyVn: today,
    groupsScannedToday: 0,
    groupsInCurrentSession: 0,
    breakUntil: null,
  };
}

export interface ScheduleEligibility {
  allowed: boolean;
  reason:
    | 'ready'
    | 'assist_mode'
    | 'stopped_requires_manual_resume'
    | 'paused'
    | 'missing_worker_config'
    | 'outside_active_hours'
    | 'daily_cap_reached'
    | 'session_break_active'
    | 'scan_already_active';
}

/**
 * Determine whether the auto collector is allowed to start scanning the next due group.
 * Enforces concurrency=1, active hours, daily cap, session break, and manual-resume stop rule.
 * Missed scans are NEVER replayed in a burst.
 */
export function canStartNextGroupScan(
  rawState: CollectorRuntimeState,
  config: CollectorConfig,
  now: Date = new Date(),
): ScheduleEligibility {
  if (config.mode !== 'auto') {
    return { allowed: false, reason: 'assist_mode' };
  }

  const state = rolloverDayIfNeeded(rawState, now);

  if (state.status === 'stopped') {
    return { allowed: false, reason: 'stopped_requires_manual_resume' };
  }
  if (state.status === 'paused') {
    return { allowed: false, reason: 'paused' };
  }
  if (!config.workerBaseUrl.trim() || !config.ingestToken.trim()) {
    return { allowed: false, reason: 'missing_worker_config' };
  }
  if (state.activeScan !== null) {
    return { allowed: false, reason: 'scan_already_active' };
  }

  // Continuous full-speed mode (default): runs 24/7 with no daily cap and no session breaks
  if (config.continuousMode) {
    return { allowed: true, reason: 'ready' };
  }

  if (!isWithinActiveHours(now, config.activeStartHour, config.activeEndHour)) {
    return { allowed: false, reason: 'outside_active_hours' };
  }

  // dailyCap === 0 means unlimited (owner-configured); otherwise enforce configured cap
  if (config.dailyCap > 0 && state.groupsScannedToday >= config.dailyCap) {
    return { allowed: false, reason: 'daily_cap_reached' };
  }

  if (state.breakUntil) {
    const breakUntilMs = Date.parse(state.breakUntil);
    if (Number.isFinite(breakUntilMs) && now.getTime() < breakUntilMs) {
      return { allowed: false, reason: 'session_break_active' };
    }
  }

  return { allowed: true, reason: 'ready' };
}

export interface GroupScanOutcome {
  groupId: string;
  sessionState: SessionState;
  stopReason: string | null;
  capturedPostIds: string[];
  parseHealth: number;
  stoppedBy?: string | null;
}

export interface StopRuleEvaluation {
  shouldStop: boolean;
  stopReason: string | null;
  nextConsecutiveEmpty: number;
}

/**
 * Evaluate Stop Rule:
 * - Always stop immediately on checkpoint, CAPTCHA, login prompt, or block notice.
 * - Benign empty outcomes (`already_seen`, `max_post_age`) mean the group is up to date and do NOT count as empty/broken.
 * - In safe-pacing mode (`continuousMode: false`), 3 consecutive empty groups trigger a stop.
 * - In continuous full-speed mode (`continuousMode: true`), empty/private groups are skipped & logged without halting the entire run.
 */
export function evaluateStopRule(
  currentConsecutiveEmpty: number,
  outcome: Pick<GroupScanOutcome, 'sessionState' | 'stopReason' | 'capturedPostIds' | 'stoppedBy'>,
  options?: { continuousMode?: boolean },
): StopRuleEvaluation {
  if (outcome.sessionState === 'blocked') {
    return {
      shouldStop: true,
      stopReason: outcome.stopReason ?? 'blocked_or_checkpoint',
      nextConsecutiveEmpty: currentConsecutiveEmpty,
    };
  }

  if (outcome.sessionState === 'logged_out') {
    return {
      shouldStop: true,
      stopReason: outcome.stopReason ?? 'login_prompt_detected',
      nextConsecutiveEmpty: currentConsecutiveEmpty,
    };
  }

  if (
    outcome.capturedPostIds.length === 0 &&
    outcome.stoppedBy !== 'already_seen' &&
    outcome.stoppedBy !== 'max_post_age'
  ) {
    const nextEmpty = currentConsecutiveEmpty + 1;
    if (!options?.continuousMode && nextEmpty >= CONSECUTIVE_EMPTY_STOP_THRESHOLD) {
      return {
        shouldStop: true,
        stopReason: 'three_consecutive_empty_groups',
        nextConsecutiveEmpty: nextEmpty,
      };
    }
    return {
      shouldStop: false,
      stopReason: null,
      nextConsecutiveEmpty: nextEmpty,
    };
  }

  return {
    shouldStop: false,
    stopReason: null,
    nextConsecutiveEmpty: 0,
  };
}

/**
 * Transition scheduler runtime state when a single group auto-scan finishes.
 */
export function applyGroupScanFinished(
  rawState: CollectorRuntimeState,
  config: CollectorConfig,
  outcome: GroupScanOutcome,
  now: Date = new Date(),
  randomFn: () => number = Math.random,
): { nextState: CollectorRuntimeState; triggeredStop: boolean } {
  const state = rolloverDayIfNeeded(rawState, now);
  const stopEval = evaluateStopRule(state.consecutiveEmptyGroups, outcome, {
    continuousMode: config.continuousMode,
  });

  if (stopEval.shouldStop) {
    return {
      triggeredStop: true,
      nextState: {
        ...state,
        status: 'stopped',
        stopReason: stopEval.stopReason,
        stoppedAt: now.toISOString(),
        consecutiveEmptyGroups: stopEval.nextConsecutiveEmpty,
        activeScan: null,
        lastParseHealth: outcome.parseHealth,
      },
    };
  }

  const prevSeen = state.seenPostIdsByGroup[outcome.groupId] ?? [];
  const mergedSeen = Array.from(new Set([...outcome.capturedPostIds, ...prevSeen])).slice(
    0,
    MAX_SEEN_IDS_PER_GROUP,
  );

  const nextScannedToday = state.groupsScannedToday + 1;
  let nextInSession = state.groupsInCurrentSession + 1;
  let nextBreakUntil: string | null = null;

  if (!config.continuousMode && nextInSession >= config.sessionGroupLimit) {
    nextInSession = 0;
    const minBreak = Math.min(config.breakMinMinutes, config.breakMaxMinutes);
    const maxBreak = Math.max(config.breakMinMinutes, config.breakMaxMinutes);
    if (maxBreak > 0) {
      const breakMinutes = minBreak + Math.round(randomFn() * (maxBreak - minBreak));
      if (breakMinutes > 0) {
        nextBreakUntil = new Date(now.getTime() + breakMinutes * 60_000).toISOString();
      }
    }
  }

  return {
    triggeredStop: false,
    nextState: {
      ...state,
      status: 'idle',
      stopReason: null,
      groupsScannedToday: nextScannedToday,
      groupsInCurrentSession: nextInSession,
      consecutiveEmptyGroups: stopEval.nextConsecutiveEmpty,
      breakUntil: nextBreakUntil,
      activeScan: null,
      seenPostIdsByGroup: {
        ...state.seenPostIdsByGroup,
        [outcome.groupId]: mergedSeen,
      },
      lastParseHealth: outcome.parseHealth,
      lastError: null,
    },
  };
}

/**
 * Persist an immediate manual or external stop (e.g. invalid API token or user emergency stop).
 */
export function applyImmediateStop(
  state: CollectorRuntimeState,
  reason: string,
  now: Date = new Date(),
): CollectorRuntimeState {
  return {
    ...state,
    status: 'stopped',
    stopReason: reason,
    stoppedAt: now.toISOString(),
    activeScan: null,
  };
}

/**
 * Resume ONLY via explicit manual click from the user (Section 5.3).
 */
export function applyManualResume(state: CollectorRuntimeState): CollectorRuntimeState {
  return {
    ...state,
    status: 'idle',
    stopReason: null,
    stoppedAt: null,
    consecutiveEmptyGroups: 0,
    activeScan: null,
    lastError: null,
  };
}

/**
 * Recover cleanly after a browser restart or service worker wake-up:
 * - Preserves `status: 'stopped'` (never auto-resumes).
 * - Clears any stale `activeScan` left behind by a crashed/closed browser tab.
 */
export function recoverStateAfterRestart(
  state: CollectorRuntimeState,
  openTabIds: ReadonlySet<number>,
  now: Date = new Date(),
): CollectorRuntimeState {
  const rolled = rolloverDayIfNeeded(state, now);

  if (rolled.status === 'stopped') {
    return { ...rolled, activeScan: null };
  }

  if (rolled.activeScan && !openTabIds.has(rolled.activeScan.tabId)) {
    return {
      ...rolled,
      status: 'idle',
      activeScan: null,
    };
  }

  return rolled;
}
