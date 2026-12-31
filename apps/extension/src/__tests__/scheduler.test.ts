import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLLECTOR_CONFIG,
  createInitialCollectorRuntimeState,
  type CollectorConfig,
} from '../collector/config.js';
import {
  applyGroupScanFinished,
  applyManualResume,
  canStartNextGroupScan,
  evaluateStopRule,
  getVnDateKey,
  isWithinActiveHours,
  recoverStateAfterRestart,
  rolloverDayIfNeeded,
} from '../collector/scheduler.js';
import { isPostOlderThanCutoff } from '../content/autoScroll.js';
import { parseGroupFeed } from '../parser/postParser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(__dirname, '../fixtures');

function loadFixtureDoc(filename: string): Document {
  const html = readFileSync(path.join(fixturesDir, filename), 'utf8');
  return new DOMParser().parseFromString(html, 'text/html');
}

const autoConfig: CollectorConfig = {
  ...DEFAULT_COLLECTOR_CONFIG,
  mode: 'auto',
  continuousMode: false,
  dailyCap: 10,
  workerBaseUrl: 'https://radar.example.workers.dev',
  ingestToken: 'gtr_ing_testtoken',
};

const continuousAutoConfig: CollectorConfig = {
  ...DEFAULT_COLLECTOR_CONFIG,
  mode: 'auto',
  workerBaseUrl: 'https://radar.example.workers.dev',
  ingestToken: 'gtr_ing_testtoken',
};

describe('Phase 3 Auto Collector scheduler & stop rules', () => {
  it('enforces active hours (08:00-22:00 Asia/Ho_Chi_Minh), daily cap, session breaks, and concurrency=1', () => {
    const activeTime = new Date('2026-12-30T03:00:00.000Z'); // 10:00 ICT
    const nightTime = new Date('2026-12-30T16:00:00.000Z'); // 23:00 ICT
    const earlyMorning = new Date('2026-12-30T00:30:00.000Z'); // 07:30 ICT

    expect(isWithinActiveHours(activeTime, 8, 22)).toBe(true);
    expect(isWithinActiveHours(nightTime, 8, 22)).toBe(false);
    expect(isWithinActiveHours(earlyMorning, 8, 22)).toBe(false);

    let state = createInitialCollectorRuntimeState(getVnDateKey(activeTime));
    expect(canStartNextGroupScan(state, autoConfig, activeTime)).toEqual({
      allowed: true,
      reason: 'ready',
    });
    expect(canStartNextGroupScan(state, autoConfig, nightTime)).toEqual({
      allowed: false,
      reason: 'outside_active_hours',
    });

    // Concurrency = 1 tab, 1 group
    const scanningState = {
      ...state,
      status: 'scanning' as const,
      activeScan: {
        scanId: '11111111-1111-4111-8111-111111111111',
        groupId: 'g1',
        groupUrl: 'https://www.facebook.com/groups/g1/',
        groupName: 'G1',
        tabId: 42,
        startedAt: activeTime.toISOString(),
      },
    };
    expect(canStartNextGroupScan(scanningState, autoConfig, activeTime)).toEqual({
      allowed: false,
      reason: 'scan_already_active',
    });

    // Complete 5 groups -> triggers 30-60 min session break
    for (let i = 1; i <= 5; i += 1) {
      const res = applyGroupScanFinished(
        state,
        autoConfig,
        {
          groupId: `g${i}`,
          sessionState: 'logged_in',
          stopReason: null,
          capturedPostIds: [`p${i}`],
          parseHealth: 0.95,
        },
        activeTime,
        () => 0.5, // midpoint -> 45 min break
      );
      expect(res.triggeredStop).toBe(false);
      state = res.nextState;
    }

    expect(state.groupsScannedToday).toBe(5);
    expect(state.groupsInCurrentSession).toBe(0);
    expect(state.breakUntil).not.toBeNull();
    expect(canStartNextGroupScan(state, autoConfig, activeTime)).toEqual({
      allowed: false,
      reason: 'session_break_active',
    });

    // After break expires (46 min later), scanning is allowed again
    const afterBreak = new Date(activeTime.getTime() + 46 * 60_000);
    expect(canStartNextGroupScan(state, autoConfig, afterBreak)).toEqual({
      allowed: true,
      reason: 'ready',
    });

    // Reaching daily cap (10 in week 1) blocks further scans until next VN day
    const atCap = { ...state, groupsScannedToday: 10, breakUntil: null };
    expect(canStartNextGroupScan(atCap, autoConfig, afterBreak)).toEqual({
      allowed: false,
      reason: 'daily_cap_reached',
    });
  });

  it('triggers stop rule on CAPTCHA/checkpoint and login-prompt HTML fixtures', () => {
    const captchaDoc = loadFixtureDoc('checkpoint-blocked.html');
    const captchaParsed = parseGroupFeed(
      captchaDoc,
      'https://www.facebook.com/groups/1104252506349687/',
    );
    const stopOnCaptcha = evaluateStopRule(0, {
      sessionState: captchaParsed.sessionState,
      stopReason: captchaParsed.stopReason,
      capturedPostIds: captchaParsed.capturedPosts.map((p) => p.fbPostId),
    });
    expect(stopOnCaptcha.shouldStop).toBe(true);
    expect(stopOnCaptcha.stopReason).toBe('captcha_detected');

    // Logged-out login prompt in Auto mode must trigger stop rule
    const loggedOutDoc = loadFixtureDoc('logged-out-group.html');
    const loggedOutParsed = parseGroupFeed(
      loggedOutDoc,
      'https://www.facebook.com/groups/reviewcongnghe/',
    );
    const stopOnLoginPrompt = evaluateStopRule(0, {
      sessionState: loggedOutParsed.sessionState,
      stopReason: loggedOutParsed.stopReason,
      capturedPostIds: loggedOutParsed.capturedPosts.map((p) => p.fbPostId),
    });
    expect(stopOnLoginPrompt.shouldStop).toBe(true);
    expect(stopOnLoginPrompt.stopReason).toBe('login_prompt_detected');
  });

  it('triggers stop rule after 3 consecutive empty groups and requires manual resume across browser restarts and day rollovers', () => {
    const day1 = new Date('2026-12-30T03:00:00.000Z'); // 10:00 ICT
    let state = createInitialCollectorRuntimeState(getVnDateKey(day1));

    // Empty group 1 & 2 do not stop yet
    for (let i = 1; i <= 2; i += 1) {
      const res = applyGroupScanFinished(
        state,
        autoConfig,
        {
          groupId: `empty_${i}`,
          sessionState: 'logged_in',
          stopReason: null,
          capturedPostIds: [],
          parseHealth: 0,
        },
        day1,
      );
      expect(res.triggeredStop).toBe(false);
      expect(res.nextState.consecutiveEmptyGroups).toBe(i);
      state = res.nextState;
    }

    // Empty group 3 triggers permanent stop until manual click
    const third = applyGroupScanFinished(
      state,
      autoConfig,
      {
        groupId: 'empty_3',
        sessionState: 'logged_in',
        stopReason: null,
        capturedPostIds: [],
        parseHealth: 0,
      },
      day1,
    );
    expect(third.triggeredStop).toBe(true);
    expect(third.nextState.status).toBe('stopped');
    expect(third.nextState.stopReason).toBe('three_consecutive_empty_groups');

    // Simulate browser restart + next calendar day rollover: MUST stay stopped!
    const nextDay = new Date('2026-12-31T03:00:00.000Z');
    const serialized = JSON.stringify(third.nextState);
    const deserialized = JSON.parse(serialized);
    const recovered = recoverStateAfterRestart(deserialized, new Set<number>(), nextDay);
    const rolled = rolloverDayIfNeeded(recovered, nextDay);

    expect(rolled.status).toBe('stopped');
    expect(rolled.stopReason).toBe('three_consecutive_empty_groups');
    expect(canStartNextGroupScan(rolled, autoConfig, nextDay)).toEqual({
      allowed: false,
      reason: 'stopped_requires_manual_resume',
    });

    // Only explicit manual resume clears stopped state
    const resumed = applyManualResume(rolled);
    expect(resumed.status).toBe('idle');
    expect(resumed.stopReason).toBeNull();
    expect(resumed.consecutiveEmptyGroups).toBe(0);
    expect(canStartNextGroupScan(resumed, autoConfig, nextDay)).toEqual({
      allowed: true,
      reason: 'ready',
    });
  });

  it('recovers cleanly from a browser restart mid-scan without losing daily count or bursting', () => {
    const now = new Date('2026-12-30T04:00:00.000Z');
    const interrupted = {
      ...createInitialCollectorRuntimeState(getVnDateKey(now)),
      status: 'scanning' as const,
      groupsScannedToday: 4,
      activeScan: {
        scanId: '22222222-2222-4222-8222-222222222222',
        groupId: 'g4',
        groupUrl: 'https://www.facebook.com/groups/g4/',
        groupName: 'G4',
        tabId: 99,
        startedAt: now.toISOString(),
      },
    };

    // After Chrome restart, tab 99 no longer exists
    const recovered = recoverStateAfterRestart(interrupted, new Set<number>([1, 2]), now);
    expect(recovered.status).toBe('idle');
    expect(recovered.activeScan).toBeNull();
    expect(recovered.groupsScannedToday).toBe(4);
  });

  it('allows configuring dailyCap=0 (unlimited) or high caps and evaluates 1-2 week post age cutoff accurately', () => {
    const now = new Date('2026-12-30T04:00:00.000Z'); // 11:00 ICT
    const highCapConfig: CollectorConfig = {
      ...autoConfig,
      dailyCap: 120,
      maxPostAgeDays: 14,
    };

    const stateAt50 = {
      ...createInitialCollectorRuntimeState(getVnDateKey(now)),
      groupsScannedToday: 50,
    };
    expect(canStartNextGroupScan(stateAt50, highCapConfig, now)).toEqual({
      allowed: true,
      reason: 'ready',
    });

    const stateAt120 = { ...stateAt50, groupsScannedToday: 120 };
    expect(canStartNextGroupScan(stateAt120, highCapConfig, now)).toEqual({
      allowed: false,
      reason: 'daily_cap_reached',
    });

    // dailyCap = 0 means unlimited (never triggers daily_cap_reached)
    const unlimitedConfig: CollectorConfig = {
      ...autoConfig,
      dailyCap: 0,
    };
    const stateAt500 = { ...stateAt50, groupsScannedToday: 500 };
    expect(canStartNextGroupScan(stateAt500, unlimitedConfig, now)).toEqual({
      allowed: true,
      reason: 'ready',
    });

    // Post age cutoff: 10 days old is within 14-day window; 15 days old is older than 14-day cutoff
    const tenDaysAgo = new Date(now.getTime() - 10 * 86_400_000).toISOString();
    const fifteenDaysAgo = new Date(now.getTime() - 15 * 86_400_000).toISOString();
    expect(isPostOlderThanCutoff(tenDaysAgo, 14, now.getTime())).toBe(false);
    expect(isPostOlderThanCutoff(fifteenDaysAgo, 14, now.getTime())).toBe(true);
    expect(isPostOlderThanCutoff(null, 14, now.getTime())).toBe(false);
  });

  it('defaults to continuousMode=true (24/7, zero session breaks, unlimited daily scans)', () => {
    expect(DEFAULT_COLLECTOR_CONFIG.continuousMode).toBe(true);
    expect(DEFAULT_COLLECTOR_CONFIG.dailyCap).toBe(0);

    const lateNight = new Date('2026-12-30T20:00:00.000Z'); // 03:00 ICT (outside 08-22)
    let state = createInitialCollectorRuntimeState(getVnDateKey(lateNight));

    // Allowed at 03:00 ICT in default continuous mode
    expect(canStartNextGroupScan(state, continuousAutoConfig, lateNight)).toEqual({
      allowed: true,
      reason: 'ready',
    });

    // Scanning 10 groups back-to-back sets NO session break
    for (let i = 1; i <= 10; i += 1) {
      const res = applyGroupScanFinished(
        state,
        continuousAutoConfig,
        {
          groupId: `g${i}`,
          sessionState: 'logged_in',
          stopReason: null,
          capturedPostIds: [`p${i}`],
          parseHealth: 0.95,
        },
        lateNight,
      );
      expect(res.triggeredStop).toBe(false);
      expect(res.nextState.breakUntil).toBeNull();
      state = res.nextState;
    }

    expect(state.groupsScannedToday).toBe(10);
    expect(canStartNextGroupScan(state, continuousAutoConfig, lateNight)).toEqual({
      allowed: true,
      reason: 'ready',
    });

    // Benign already_seen empty result does NOT increment consecutiveEmptyGroups
    const seenEval = evaluateStopRule(2, {
      sessionState: 'logged_in',
      stopReason: null,
      capturedPostIds: [],
      stoppedBy: 'already_seen',
    });
    expect(seenEval.shouldStop).toBe(false);
    expect(seenEval.nextConsecutiveEmpty).toBe(0);

    // In continuousMode=true, 3 empty/private groups in a row do NOT stop the collector
    const emptyContinuous = evaluateStopRule(
      2,
      {
        sessionState: 'logged_in',
        stopReason: null,
        capturedPostIds: [],
        stoppedBy: 'feed_exhausted',
      },
      { continuousMode: true },
    );
    expect(emptyContinuous.shouldStop).toBe(false);
  });
});
