import { PARSE_HEALTH_THRESHOLD, type IngestPost } from '@group-trend-radar/shared';
import {
  loadCollectorConfig,
  loadCollectorRuntimeState,
  saveCollectorConfig,
  saveCollectorRuntimeState,
  type CollectorConfig,
  type CollectorRuntimeState,
} from '../collector/config.js';
import {
  applyGroupScanFinished,
  applyImmediateStop,
  applyManualResume,
  canStartNextGroupScan,
  recoverStateAfterRestart,
} from '../collector/scheduler.js';
import {
  chunkPostsIntoIngestBatches,
  drainUploadQueue,
  enqueueIngestBatches,
  loadUploadQueue,
} from '../collector/uploadQueue.js';
import type { AutoScrollScanResult } from '../content/autoScroll.js';
import { ExtensionMessageSchema } from '../messages.js';
import {
  buildPhase0Export,
  createInitialStorageState,
  loadStorageState,
  mergeFeedScanIntoState,
  saveStorageState,
  type Phase0StorageState,
} from '../storage.js';
import { VI } from '../vi.js';

const ALARM_SCHEDULER_TICK = 'gtr_scheduler_tick';
const ALARM_HEARTBEAT_TICK = 'gtr_heartbeat_tick';
const ALARM_UPLOAD_RETRY = 'gtr_upload_retry';
const TAB_LOAD_TIMEOUT_MS = 35_000;
const CONTINUOUS_CHAIN_DELAY_MS = 1_500;

async function ensureCoreAlarms(): Promise<void> {
  const existing = await chrome.alarms.getAll();
  const names = new Set(existing.map((a) => a.name));

  if (!names.has(ALARM_SCHEDULER_TICK)) {
    await chrome.alarms.create(ALARM_SCHEDULER_TICK, { periodInMinutes: 1 });
  }
  if (!names.has(ALARM_HEARTBEAT_TICK)) {
    await chrome.alarms.create(ALARM_HEARTBEAT_TICK, { periodInMinutes: 15 });
  }
}

async function updateActionBadge(
  phase0State: Phase0StorageState,
  runtime: CollectorRuntimeState,
): Promise<void> {
  if (runtime.status === 'stopped' || phase0State.lastBlockedReason) {
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
    return;
  }

  if (runtime.status === 'scanning') {
    await chrome.action.setBadgeText({ text: 'RUN' });
    await chrome.action.setBadgeBackgroundColor({ color: '#0284c7' });
    return;
  }

  const report = buildPhase0Export(phase0State);
  const totalPosts = report.summary.totalPosts;
  if (totalPosts === 0) {
    await chrome.action.setBadgeText({ text: '' });
    return;
  }

  const badgeText = totalPosts > 999 ? '999+' : String(totalPosts);
  const hasLowHealth = report.groups.some(
    (group) => group.totalArticlesSeen > 0 && group.parseHealth < PARSE_HEALTH_THRESHOLD,
  );

  await chrome.action.setBadgeText({ text: badgeText });
  await chrome.action.setBadgeBackgroundColor({
    color: hasLowHealth ? '#d97706' : '#059669',
  });
}

async function notifyStopped(reason: string): Promise<void> {
  try {
    await chrome.notifications.create(`gtr-stop-${Date.now()}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: VI.notifications.stoppedTitle,
      message: VI.notifications.stoppedBody(reason),
      priority: 2,
    });
  } catch (error) {
    console.warn('[GTR background] Failed to show stop notification:', error);
  }
}

async function sendHeartbeatToWorker(
  config: CollectorConfig,
  runtime: CollectorRuntimeState,
): Promise<void> {
  const baseUrl = config.workerBaseUrl.trim().replace(/\/+$/, '');
  const token = config.ingestToken.trim();
  if (!baseUrl || !token) {
    return;
  }

  try {
    const res = await fetch(`${baseUrl}/api/collector/heartbeat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        mode: config.mode,
        status: runtime.status,
        stopReason: runtime.stopReason,
        currentGroupId: runtime.activeScan?.groupId ?? null,
        currentGroupName: runtime.activeScan?.groupName ?? null,
        groupsScannedToday: runtime.groupsScannedToday,
        avgSecondsPerGroup: runtime.avgSecondsPerGroup,
        maxPostAgeDays: config.maxPostAgeDays,
      }),
    });

    if (res.ok) {
      const updated: CollectorRuntimeState = {
        ...runtime,
        lastHeartbeatAt: new Date().toISOString(),
      };
      await saveCollectorRuntimeState(updated);
    }
  } catch (error) {
    console.warn('[GTR background] Heartbeat request failed:', error);
  }
}

async function drainQueueAndScheduleRetry(
  config: CollectorConfig,
  runtime: CollectorRuntimeState,
): Promise<{ uploaded: number; remaining: number }> {
  const drain = await drainUploadQueue({
    workerBaseUrl: config.workerBaseUrl,
    ingestToken: config.ingestToken,
  });

  if (drain.authFailed) {
    const stopped = applyImmediateStop(runtime, 'invalid_ingest_token');
    await saveCollectorRuntimeState(stopped);
    await notifyStopped('invalid_ingest_token');
    const phase0 = await loadStorageState();
    await updateActionBadge(phase0, stopped);
  } else if (drain.remaining > 0 && drain.nextRetryAt) {
    const delayMin = Math.max(
      1,
      Math.ceil((Date.parse(drain.nextRetryAt) - Date.now()) / 60_000),
    );
    await chrome.alarms.create(ALARM_UPLOAD_RETRY, { delayInMinutes: delayMin });
  }

  return { uploaded: drain.uploaded, remaining: drain.remaining };
}

function waitForTabComplete(tabId: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
      resolve(ok);
    };

    const onUpdated = (updatedTabId: number, info: { status?: string }) => {
      if (updatedTabId === tabId && info.status === 'complete') {
        finish(true);
      }
    };
    const onRemoved = (removedTabId: number) => {
      if (removedTabId === tabId) {
        finish(false);
      }
    };
    const timer = setTimeout(() => finish(false), timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

async function runAutoSchedulerTick(): Promise<void> {
  const [config, rawRuntime, phase0State, openTabs] = await Promise.all([
    loadCollectorConfig(),
    loadCollectorRuntimeState(),
    loadStorageState(),
    chrome.tabs.query({}),
  ]);

  const openTabIds = new Set(
    openTabs.map((t) => t.id).filter((id): id is number => typeof id === 'number'),
  );
  let runtime = recoverStateAfterRestart(rawRuntime, openTabIds);
  if (runtime !== rawRuntime) {
    await saveCollectorRuntimeState(runtime);
  }

  // Always try draining pending uploads when Worker is configured
  await drainQueueAndScheduleRetry(config, runtime);
  runtime = await loadCollectorRuntimeState();

  const eligibility = canStartNextGroupScan(runtime, config);
  if (!eligibility.allowed) {
    await updateActionBadge(phase0State, runtime);
    return;
  }

  const baseUrl = config.workerBaseUrl.trim().replace(/\/+$/, '');
  const token = config.ingestToken.trim();

  let nextGroup: { id: string; fbUrl: string; name: string } | null = null;
  try {
    const nextUrl = config.continuousMode
      ? `${baseUrl}/api/collector/next?continuous=1`
      : `${baseUrl}/api/collector/next`;
    const res = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 || res.status === 403) {
      runtime = applyImmediateStop(runtime, 'invalid_ingest_token');
      await saveCollectorRuntimeState(runtime);
      await notifyStopped('invalid_ingest_token');
      await updateActionBadge(phase0State, runtime);
      return;
    }
    if (!res.ok) {
      return;
    }
    const data = (await res.json()) as {
      group: { id: string; fbUrl: string; name: string } | null;
      scopeProgress?: {
        scopeName: string;
        totalGroups: number;
        scannedInCurrentRound: number;
        currentRound: number;
        progressPct: number;
      };
    };
    nextGroup = data.group;
    if (data.scopeProgress) {
      runtime = {
        ...runtime,
        scopeName: data.scopeProgress.scopeName,
        scopeTotalGroups: data.scopeProgress.totalGroups,
        scopeScannedInRound: data.scopeProgress.scannedInCurrentRound,
        scopeCurrentRound: data.scopeProgress.currentRound,
        scopeProgressPct: data.scopeProgress.progressPct,
      };
      await saveCollectorRuntimeState(runtime);
    }
  } catch (error) {
    console.warn('[GTR background] Failed to query /api/collector/next:', error);
    return;
  }

  if (!nextGroup) {
    return;
  }

  const scanId = crypto.randomUUID();
  const createdTab = await chrome.tabs.create({ url: nextGroup.fbUrl, active: true });
  if (typeof createdTab.id !== 'number') {
    return;
  }

  const tabId = createdTab.id;
  const scanStartedMs = Date.now();
  runtime = {
    ...runtime,
    status: 'scanning',
    activeScan: {
      scanId,
      groupId: nextGroup.id,
      groupUrl: nextGroup.fbUrl,
      groupName: nextGroup.name,
      tabId,
      startedAt: new Date(scanStartedMs).toISOString(),
    },
  };
  await saveCollectorRuntimeState(runtime);
  await updateActionBadge(phase0State, runtime);
  void sendHeartbeatToWorker(config, runtime);

  let scanResult: AutoScrollScanResult | null = null;
  try {
    const loaded = await waitForTabComplete(tabId, TAB_LOAD_TIMEOUT_MS);
    if (loaded) {
      // Wait briefly if Facebook is still redirecting a /share/g/... link to /groups/<id>/
      for (let waitStep = 0; waitStep < 10; waitStep += 1) {
        const currentTab = await chrome.tabs.get(tabId).catch(() => null);
        if (!currentTab?.url || !/\/share\/g\//i.test(currentTab.url)) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      scanResult = (await chrome.tabs.sendMessage(tabId, {
        type: 'AUTO_SCAN_GROUP',
        scanId,
        groupId: nextGroup.id,
        // Always scan deeply up to maxPostAgeDays (internal safety caps only) and re-read existing posts
        // so engagement growth between consecutive scans is always captured accurately.
        maxPosts: 500,
        maxDurationSeconds: 600,
        maxPostAgeDays: config.maxPostAgeDays,
        scrollPauseMinSeconds: Math.max(2, config.scrollPauseMinSeconds),
        scrollPauseMaxSeconds: Math.max(4, config.scrollPauseMaxSeconds),
        seenPostIds: [],
      })) as AutoScrollScanResult;
    }
  } catch (error) {
    console.warn('[GTR background] Auto scan tab communication failed:', error);
  } finally {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // tab may already be closed
    }
  }

  const outcome = scanResult
    ? {
        groupId: nextGroup.id,
        sessionState: scanResult.sessionState,
        stopReason: scanResult.stopReason,
        capturedPostIds: scanResult.posts.map((p) => p.fbPostId),
        parseHealth: scanResult.parseHealth,
        stoppedBy: scanResult.stoppedBy,
      }
    : {
        groupId: nextGroup.id,
        sessionState: 'unknown' as const,
        stopReason: null,
        capturedPostIds: [] as string[],
        parseHealth: 0,
        stoppedBy: 'load_failed',
      };

  const durationSec = Math.max(5, Math.min(600, Math.round((Date.now() - scanStartedMs) / 1000)));
  const prevAvg = runtime.avgSecondsPerGroup || 35;
  const nextAvg = Math.max(
    5,
    Math.min(600, Math.round(prevAvg * 0.7 + durationSec * 0.3)),
  );

  const { nextState: rawNextState, triggeredStop } = applyGroupScanFinished(
    runtime,
    config,
    outcome,
  );
  const nextState: CollectorRuntimeState = {
    ...rawNextState,
    lastScanDurationSeconds: durationSec,
    avgSecondsPerGroup: nextAvg,
  };
  await saveCollectorRuntimeState(nextState);

  if (!triggeredStop) {
    const ingestPosts: IngestPost[] = (scanResult?.posts ?? []).map((p) => ({
      fbPostId: p.fbPostId,
      url: p.url,
      authorName: p.authorName,
      text: p.text,
      type: p.type,
      imageUrls: p.imageUrls,
      postedAt: p.postedAt,
      reactions: p.reactions,
      comments: p.comments,
      shares: p.shares,
    }));
    const batches = chunkPostsIntoIngestBatches({
      scanId,
      groupId: nextGroup.id,
      groupName: scanResult?.groupName ?? null,
      emptyReason: ingestPosts.length === 0 ? outcome.stoppedBy : null,
      parseHealth: outcome.parseHealth,
      posts: ingestPosts,
    });
    await enqueueIngestBatches(batches);
    await drainQueueAndScheduleRetry(config, nextState);
  }

  if (triggeredStop) {
    await notifyStopped(nextState.stopReason ?? 'stop_rule');
  }

  await sendHeartbeatToWorker(config, nextState);
  const refreshedPhase0 = await loadStorageState();
  await updateActionBadge(refreshedPhase0, nextState);

  // In continuous full-speed mode (default), immediately chain into the next due group without waiting for the 1-min alarm
  if (!triggeredStop && config.continuousMode && config.mode === 'auto') {
    setTimeout(() => {
      void runAutoSchedulerTick();
    }, CONTINUOUS_CHAIN_DELAY_MS);
  }
}

async function handleStartupOrInstall(): Promise<void> {
  await ensureCoreAlarms();
  const [phase0, rawRuntime, config, openTabs] = await Promise.all([
    loadStorageState(),
    loadCollectorRuntimeState(),
    loadCollectorConfig(),
    chrome.tabs.query({}),
  ]);
  const openTabIds = new Set(
    openTabs.map((t) => t.id).filter((id): id is number => typeof id === 'number'),
  );
  const recovered = recoverStateAfterRestart(rawRuntime, openTabIds);
  await saveStorageState(phase0);
  await saveCollectorRuntimeState(recovered);
  await updateActionBadge(phase0, recovered);
  await sendHeartbeatToWorker(config, recovered);
}

chrome.runtime.onInstalled.addListener(() => {
  void handleStartupOrInstall();
});

chrome.runtime.onStartup.addListener(() => {
  void handleStartupOrInstall();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  void (async () => {
    if (alarm.name === ALARM_SCHEDULER_TICK) {
      await runAutoSchedulerTick();
    } else if (alarm.name === ALARM_HEARTBEAT_TICK) {
      const [config, runtime] = await Promise.all([
        loadCollectorConfig(),
        loadCollectorRuntimeState(),
      ]);
      await sendHeartbeatToWorker(config, runtime);
    } else if (alarm.name === ALARM_UPLOAD_RETRY) {
      const [config, runtime] = await Promise.all([
        loadCollectorConfig(),
        loadCollectorRuntimeState(),
      ]);
      await drainQueueAndScheduleRetry(config, runtime);
    }
  })();
});

chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
  const parsed = ExtensionMessageSchema.safeParse(rawMessage);
  if (!parsed.success) {
    return false;
  }

  const message = parsed.data;

  if (
    message.type === 'SCAN_NOW' ||
    message.type === 'GET_TAB_CONTEXT' ||
    message.type === 'EXPORT_FIXTURE' ||
    message.type === 'AUTO_SCAN_GROUP'
  ) {
    return false;
  }

  void (async () => {
    try {
      if (message.type === 'RECORD_FEED_SCAN') {
        const [currentPhase0, currentConfig, currentRuntime] = await Promise.all([
          loadStorageState(),
          loadCollectorConfig(),
          loadCollectorRuntimeState(),
        ]);

        const nextPhase0 = mergeFeedScanIntoState(currentPhase0, message.payload);
        await saveStorageState(nextPhase0);

        let nextRuntime = currentRuntime;
        if (message.payload.sessionState === 'blocked') {
          nextRuntime = applyImmediateStop(
            currentRuntime,
            message.payload.stopReason ?? 'blocked_in_assist_mode',
          );
          await saveCollectorRuntimeState(nextRuntime);
          await notifyStopped(nextRuntime.stopReason ?? 'blocked');
          await sendHeartbeatToWorker(currentConfig, nextRuntime);
        } else if (
          currentConfig.workerBaseUrl.trim() &&
          currentConfig.ingestToken.trim() &&
          message.payload.capturedPosts.length > 0
        ) {
          // Optional Assist -> Worker upload when Worker URL & ingest token are configured
          const batches = chunkPostsIntoIngestBatches({
            scanId: crypto.randomUUID(),
            groupId: message.payload.groupKey,
            parseHealth:
              message.payload.totalArticlesSeen > 0
                ? message.payload.capturedPosts.filter((p) => p.parseFlags.isHealthy).length /
                  message.payload.totalArticlesSeen
                : 0,
            posts: message.payload.capturedPosts.map((p) => ({
              fbPostId: p.fbPostId,
              url: p.url,
              authorName: p.authorName,
              text: p.text,
              type: p.type,
              imageUrls: p.imageUrls,
              postedAt: p.postedAt,
              reactions: p.reactions,
              comments: p.comments,
              shares: p.shares,
            })),
          });
          await enqueueIngestBatches(batches);
          await drainQueueAndScheduleRetry(currentConfig, nextRuntime);
        }

        await updateActionBadge(nextPhase0, nextRuntime);
        sendResponse({
          ok: true,
          report: buildPhase0Export(nextPhase0),
          assistEnabled: nextPhase0.assistEnabled,
        });
        return;
      }

      if (message.type === 'GET_STATE') {
        const [phase0, config, runtime, queue] = await Promise.all([
          loadStorageState(),
          loadCollectorConfig(),
          loadCollectorRuntimeState(),
          loadUploadQueue(),
        ]);
        sendResponse({
          ok: true,
          assistEnabled: phase0.assistEnabled,
          lastBlockedReason: phase0.lastBlockedReason,
          report: buildPhase0Export(phase0),
          collectorConfig: config,
          collectorRuntime: runtime,
          uploadQueueCount: queue.length,
        });
        return;
      }

      if (message.type === 'SET_ASSIST_ENABLED') {
        const [currentPhase0, runtime] = await Promise.all([
          loadStorageState(),
          loadCollectorRuntimeState(),
        ]);
        const nextPhase0: Phase0StorageState = {
          ...currentPhase0,
          assistEnabled: message.enabled,
          lastBlockedReason: message.enabled ? null : currentPhase0.lastBlockedReason,
        };
        await saveStorageState(nextPhase0);
        await updateActionBadge(nextPhase0, runtime);
        sendResponse({ ok: true, assistEnabled: nextPhase0.assistEnabled });
        return;
      }

      if (message.type === 'SAVE_COLLECTOR_CONFIG') {
        const saved = await saveCollectorConfig(message.config);
        await ensureCoreAlarms();
        const runtime = await loadCollectorRuntimeState();
        await sendHeartbeatToWorker(saved, runtime);
        if (saved.mode === 'auto' && runtime.status !== 'stopped') {
          void runAutoSchedulerTick();
        }
        sendResponse({ ok: true, collectorConfig: saved });
        return;
      }

      if (message.type === 'START_COLLECTOR') {
        const [phase0, config, runtime] = await Promise.all([
          loadStorageState(),
          loadCollectorConfig(),
          loadCollectorRuntimeState(),
        ]);
        const resumed = applyManualResume(runtime);
        const clearedPhase0: Phase0StorageState = {
          ...phase0,
          assistEnabled: true,
          lastBlockedReason: null,
        };
        await ensureCoreAlarms();
        await saveCollectorRuntimeState(resumed);
        await saveStorageState(clearedPhase0);
        await updateActionBadge(clearedPhase0, resumed);
        await sendHeartbeatToWorker(config, resumed);
        if (config.mode === 'auto') {
          void runAutoSchedulerTick();
        }
        sendResponse({ ok: true, collectorRuntime: resumed, assistEnabled: true });
        return;
      }

      if (message.type === 'MANUAL_RESUME') {
        const [phase0, config, runtime] = await Promise.all([
          loadStorageState(),
          loadCollectorConfig(),
          loadCollectorRuntimeState(),
        ]);
        const resumed = applyManualResume(runtime);
        const clearedPhase0: Phase0StorageState = {
          ...phase0,
          lastBlockedReason: null,
        };
        await saveCollectorRuntimeState(resumed);
        await saveStorageState(clearedPhase0);
        await updateActionBadge(clearedPhase0, resumed);
        await sendHeartbeatToWorker(config, resumed);
        if (config.mode === 'auto') {
          void runAutoSchedulerTick();
        }
        sendResponse({ ok: true, collectorRuntime: resumed });
        return;
      }

      if (message.type === 'MANUAL_STOP') {
        const [phase0, config, runtime] = await Promise.all([
          loadStorageState(),
          loadCollectorConfig(),
          loadCollectorRuntimeState(),
        ]);
        const stopped = applyImmediateStop(runtime, 'manual_stop');
        const nextPhase0: Phase0StorageState = {
          ...phase0,
          assistEnabled: false,
        };
        await saveCollectorRuntimeState(stopped);
        await saveStorageState(nextPhase0);
        await updateActionBadge(nextPhase0, stopped);
        await sendHeartbeatToWorker(config, stopped);
        sendResponse({ ok: true, collectorRuntime: stopped, assistEnabled: false });
        return;
      }

      if (message.type === 'TRIGGER_UPLOAD_NOW') {
        const [config, runtime] = await Promise.all([
          loadCollectorConfig(),
          loadCollectorRuntimeState(),
        ]);
        const res = await drainQueueAndScheduleRetry(config, runtime);
        sendResponse({ ok: true, ...res });
        return;
      }

      if (message.type === 'CLEAR_DATA') {
        const [currentPhase0, runtime] = await Promise.all([
          loadStorageState(),
          loadCollectorRuntimeState(),
        ]);
        const reset: Phase0StorageState = {
          ...createInitialStorageState(),
          assistEnabled: currentPhase0.assistEnabled,
        };
        await saveStorageState(reset);
        await updateActionBadge(reset, runtime);
        sendResponse({ ok: true, report: buildPhase0Export(reset) });
      }
    } catch (error) {
      console.error('[GTR background] Error handling message:', error);
      sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Unknown error' });
    }
  })();

  return true;
});
