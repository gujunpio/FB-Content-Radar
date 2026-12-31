import {
  PARSE_HEALTH_THRESHOLD,
  type GroupFeasibilityReport,
  type Phase0Export,
  type SessionState,
} from '@group-trend-radar/shared';
import type { CollectorConfig, CollectorRuntimeState } from '../collector/config.js';
import { isFacebookHost } from '../parser/permalink.js';
import { VI } from '../vi.js';

interface StateResponse {
  ok: boolean;
  assistEnabled: boolean;
  lastBlockedReason: string | null;
  report: Phase0Export;
  collectorConfig: CollectorConfig;
  collectorRuntime: CollectorRuntimeState;
  uploadQueueCount: number;
}

interface TabContextResponse {
  ok: boolean;
  isGroupPage: boolean;
  groupKey: string | null;
  groupUrl: string | null;
  sessionState: SessionState;
  stopReason: string | null;
}

interface ScanNowResponse {
  ok: boolean;
  isGroupPage: boolean;
  capturedCount: number;
  totalArticlesSeen: number;
  parseHealth: number;
  sessionState: SessionState;
  stopReason: string | null;
}

interface FixtureExportResponse {
  ok: boolean;
  filename: string;
  html: string;
}

let currentReport: Phase0Export | null = null;
let currentConfig: CollectorConfig | null = null;
let fixtureTargetTabId: number | null = null;
let awaitingClearConfirm = false;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing popup element #${id}`);
  }
  return el as T;
}

function formatPct(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

function formatVnClock(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function setLiveStatus(text: string): void {
  byId<HTMLParagraphElement>('live-status').textContent = text;
}

function triggerBlobDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function initStaticLabels(): void {
  const version = chrome.runtime.getManifest().version;
  byId<HTMLElement>('app-title').textContent = VI.appTitle;
  byId<HTMLElement>('phase-badge').textContent = `${VI.phaseBadge} · v${version}`;
  byId<HTMLButtonElement>('btn-manual-resume').textContent = VI.modeSection.manualResume;
  byId<HTMLElement>('mode-heading').textContent = VI.modeSection.heading;
  byId<HTMLButtonElement>('btn-start').textContent = VI.modeSection.startBtn;
  byId<HTMLButtonElement>('btn-stop').textContent = VI.modeSection.stopBtn;
  byId<HTMLElement>('mode-assist-label').textContent = VI.modeSection.assist;
  byId<HTMLElement>('mode-auto-label').textContent = VI.modeSection.auto;
  byId<HTMLElement>('continuous-mode-label').textContent = VI.modeSection.continuousToggleLabel;
  byId<HTMLButtonElement>('btn-upload-now').textContent = VI.modeSection.uploadNow;

  byId<HTMLElement>('settings-summary').textContent = VI.autoSettings.summary;
  byId<HTMLElement>('lbl-worker-url').textContent = VI.autoSettings.workerUrlLabel;
  byId<HTMLInputElement>('inp-worker-url').placeholder = VI.autoSettings.workerUrlPlaceholder;
  byId<HTMLElement>('lbl-ingest-token').textContent = VI.autoSettings.ingestTokenLabel;
  byId<HTMLElement>('lbl-max-post-age-days').textContent = VI.autoSettings.maxPostAgeDaysLabel;
  byId<HTMLButtonElement>('btn-save-settings').textContent = VI.autoSettings.saveBtn;

  byId<HTMLElement>('pacing-summary').textContent = VI.pacingSettings.summary;
  byId<HTMLElement>('pacing-note').textContent = VI.pacingSettings.note;
  byId<HTMLElement>('lbl-daily-cap').textContent = VI.pacingSettings.dailyCapLabel;
  byId<HTMLElement>('lbl-session-limit').textContent = VI.pacingSettings.sessionLimitLabel;
  byId<HTMLElement>('lbl-break-min').textContent = VI.pacingSettings.breakMinLabel;
  byId<HTMLElement>('lbl-break-max').textContent = VI.pacingSettings.breakMaxLabel;
  byId<HTMLButtonElement>('btn-save-pacing').textContent = VI.pacingSettings.saveBtn;

  byId<HTMLElement>('tab-heading').textContent = VI.currentTabHeading;
  byId<HTMLButtonElement>('btn-scan-now').textContent = VI.actions.scanNow;

  byId<HTMLElement>('stats-section').setAttribute('aria-label', VI.summary.sectionLabel);
  byId<HTMLElement>('stat-groups-label').textContent = VI.summary.groups;
  byId<HTMLElement>('stat-posts-label').textContent = VI.summary.posts;
  byId<HTMLElement>('stat-health-label').textContent = VI.summary.health;

  byId<HTMLElement>('diagnostics-summary').textContent = VI.diagnostics.summary;
  byId<HTMLElement>('diag-explain-html').textContent = VI.diagnostics.explainHtml;
  byId<HTMLElement>('diag-explain-json').textContent = VI.diagnostics.explainJson;
  byId<HTMLButtonElement>('btn-export-fixture').textContent = VI.actions.exportFixture;
  byId<HTMLButtonElement>('btn-export-json').textContent = VI.actions.exportJson;
  byId<HTMLElement>('groups-heading').textContent = VI.groupsTable.heading;
  byId<HTMLElement>('groups-caption').textContent = VI.groupsTable.heading;
  byId<HTMLElement>('groups-empty').textContent = VI.groupsTable.empty;
  byId<HTMLElement>('th-group').textContent = VI.groupsTable.colGroup;
  byId<HTMLElement>('th-state').textContent = VI.groupsTable.colState;
  byId<HTMLElement>('th-posts').textContent = VI.groupsTable.colPosts;
  byId<HTMLElement>('th-health').textContent = VI.groupsTable.colHealth;
  byId<HTMLButtonElement>('btn-clear').textContent = VI.actions.clearData;
}

function renderGroupRow(group: GroupFeasibilityReport): HTMLTableRowElement {
  const tr = document.createElement('tr');

  const tdGroup = document.createElement('td');
  const nameSpan = document.createElement('span');
  nameSpan.className = 'group-name';
  nameSpan.textContent = group.groupName ?? group.groupKey;
  nameSpan.title = group.groupUrl;

  const subSpan = document.createElement('span');
  subSpan.className = 'group-sub';
  const denom = Math.max(group.totalArticlesSeen, 1);
  subSpan.textContent = VI.groupsTable.detailBreakdown(
    Math.round((group.withPermalinkCount / denom) * 100),
    Math.round((group.withContentCount / denom) * 100),
    Math.round((group.withMetricsCount / denom) * 100),
  );
  tdGroup.append(nameSpan, subSpan);

  const tdState = document.createElement('td');
  tdState.textContent = VI.sessionStates[group.sessionState];

  const tdPosts = document.createElement('td');
  tdPosts.textContent = `${group.capturedPostsCount}/${group.totalArticlesSeen}`;

  const tdHealth = document.createElement('td');
  const healthSpan = document.createElement('span');
  healthSpan.className = group.meetsThreshold ? 'pill-ok' : 'pill-low';
  healthSpan.textContent = formatPct(group.parseHealth);
  tdHealth.appendChild(healthSpan);

  tr.append(tdGroup, tdState, tdPosts, tdHealth);
  return tr;
}

function populateSettingsForm(cfg: CollectorConfig): void {
  const activeEl = document.activeElement;
  const isEditingForm =
    activeEl instanceof HTMLInputElement &&
    Boolean(activeEl.closest('#settings-form') || activeEl.closest('#pacing-form'));
  byId<HTMLInputElement>('mode-assist').checked = cfg.mode === 'assist';
  byId<HTMLInputElement>('mode-auto').checked = cfg.mode === 'auto';
  byId<HTMLInputElement>('continuous-mode-toggle').checked = cfg.continuousMode;
  if (isEditingForm) return;

  byId<HTMLInputElement>('inp-worker-url').value = cfg.workerBaseUrl;
  byId<HTMLInputElement>('inp-ingest-token').value = cfg.ingestToken;
  byId<HTMLInputElement>('inp-max-post-age-days').value = String(cfg.maxPostAgeDays);
  byId<HTMLInputElement>('inp-daily-cap').value = String(cfg.dailyCap);
  byId<HTMLInputElement>('inp-session-limit').value = String(cfg.sessionGroupLimit);
  byId<HTMLInputElement>('inp-break-min').value = String(cfg.breakMinMinutes);
  byId<HTMLInputElement>('inp-break-max').value = String(cfg.breakMaxMinutes);
}

function renderState(state: StateResponse): void {
  currentReport = state.report;
  currentConfig = state.collectorConfig;

  populateSettingsForm(state.collectorConfig);

  const runtime = state.collectorRuntime;
  const isStopped = runtime.status === 'stopped' || Boolean(state.lastBlockedReason);
  const isRunning =
    !isStopped &&
    (state.collectorConfig.mode === 'auto'
      ? runtime.status === 'scanning' || runtime.status === 'idle'
      : state.assistEnabled);

  const statusPill = byId<HTMLElement>('runtime-status-pill');
  if (isStopped) {
    statusPill.textContent = VI.modeSection.statuses.stopped;
    statusPill.className = 'pill-danger';
  } else if (runtime.status === 'scanning') {
    statusPill.textContent = VI.modeSection.statuses.scanning;
    statusPill.className = 'pill-low';
  } else if (isRunning) {
    statusPill.textContent = VI.modeSection.statuses.idle;
    statusPill.className = 'pill-ok';
  } else {
    statusPill.textContent = VI.modeSection.statuses.stopped;
    statusPill.className = 'pill-danger';
  }

  // Clear Start / Stop buttons state
  const startBtn = byId<HTMLButtonElement>('btn-start');
  const stopBtn = byId<HTMLButtonElement>('btn-stop');
  startBtn.disabled = runtime.status === 'scanning';
  stopBtn.disabled = isStopped && !state.assistEnabled;

  // Live Activity text
  const activityEl = byId<HTMLParagraphElement>('live-activity');
  if (runtime.status === 'scanning' && runtime.activeScan) {
    activityEl.textContent = VI.modeSection.scanningGroup(runtime.activeScan.groupName);
    activityEl.className = 'activity-line activity-scanning';
  } else if (isStopped) {
    activityEl.textContent = VI.modeSection.stoppedHint;
    activityEl.className = 'activity-line activity-stopped';
  } else if (state.collectorConfig.mode === 'auto') {
    activityEl.textContent = VI.modeSection.idleHintAuto;
    activityEl.className = 'activity-line';
  } else {
    activityEl.textContent = state.assistEnabled
      ? VI.modeSection.idleHintAssist
      : VI.modeSection.stoppedHint;
    activityEl.className = 'activity-line';
  }

  // Round & Scope Progress Bar synced from Worker
  const progressWrap = byId<HTMLDivElement>('scope-progress-wrap');
  if (runtime.scopeTotalGroups > 0 && runtime.scopeName) {
    progressWrap.hidden = false;
    byId<HTMLParagraphElement>('scope-progress-text').textContent = VI.modeSection.roundProgress(
      runtime.scopeName,
      runtime.scopeCurrentRound,
      runtime.scopeScannedInRound,
      runtime.scopeTotalGroups,
      runtime.scopeProgressPct,
    );
    byId<HTMLDivElement>('scope-progress-fill').style.width = `${runtime.scopeProgressPct}%`;
    byId<HTMLDivElement>('scope-progress-bar-role').setAttribute(
      'aria-valuenow',
      String(runtime.scopeProgressPct),
    );
  } else {
    progressWrap.hidden = true;
  }

  byId<HTMLParagraphElement>('runtime-speed').textContent = VI.modeSection.speedSummary(
    state.collectorConfig.maxPostAgeDays,
  );

  byId<HTMLParagraphElement>('runtime-metrics').textContent = [
    VI.modeSection.todayProgress(
      runtime.groupsScannedToday,
      state.collectorConfig.dailyCap,
      state.collectorConfig.continuousMode,
    ),
    VI.modeSection.queuePending(state.uploadQueueCount),
  ].join(' · ');

  const breakEl = byId<HTMLParagraphElement>('runtime-break');
  if (
    !state.collectorConfig.continuousMode &&
    runtime.breakUntil &&
    Date.parse(runtime.breakUntil) > Date.now()
  ) {
    breakEl.textContent = VI.modeSection.breakUntil(formatVnClock(runtime.breakUntil));
    breakEl.hidden = false;
  } else {
    breakEl.hidden = true;
  }

  const blockedBanner = byId<HTMLDivElement>('blocked-banner');
  const blockedText = byId<HTMLParagraphElement>('blocked-banner-text');
  const showStoppedBanner =
    isStopped &&
    runtime.stopReason !== 'manual_stop' &&
    Boolean(runtime.stopReason ?? state.lastBlockedReason);
  if (showStoppedBanner) {
    blockedText.textContent = VI.modeSection.stoppedNotice(
      runtime.stopReason ?? state.lastBlockedReason,
    );
    blockedBanner.hidden = false;
  } else {
    blockedBanner.hidden = true;
  }

  // Only warn when Link or Content extraction actually dropped below 80% (avoid false alarm on 0-like posts)
  const hasRealParseIssue = state.report.groups.some((g) => {
    if (g.totalArticlesSeen === 0) return false;
    const linkRate = g.withPermalinkCount / g.totalArticlesSeen;
    const contentRate = g.withContentCount / g.totalArticlesSeen;
    return linkRate < PARSE_HEALTH_THRESHOLD || contentRate < PARSE_HEALTH_THRESHOLD;
  });
  const lowHealthBanner = byId<HTMLDivElement>('low-health-banner');
  lowHealthBanner.textContent = VI.summary.lowHealthWarning;
  lowHealthBanner.hidden = !hasRealParseIssue;

  byId<HTMLElement>('stat-groups-val').textContent = String(state.report.summary.groupsCount);
  byId<HTMLElement>('stat-posts-val').textContent = String(state.report.summary.totalPosts);
  byId<HTMLElement>('stat-health-val').textContent = formatPct(
    state.report.summary.overallParseHealth,
  );

  const emptyEl = byId<HTMLParagraphElement>('groups-empty');
  const tableWrap = byId<HTMLDivElement>('groups-table-wrap');
  const tbody = byId<HTMLTableSectionElement>('groups-tbody');
  tbody.textContent = '';

  if (state.report.groups.length === 0) {
    emptyEl.hidden = false;
    tableWrap.hidden = true;
  } else {
    emptyEl.hidden = true;
    tableWrap.hidden = false;
    for (const group of state.report.groups) {
      tbody.appendChild(renderGroupRow(group));
    }
  }
}

function isUrlOnFacebook(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return isFacebookHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ?? null;
}

async function findAnyOpenFacebookGroupTab(): Promise<chrome.tabs.Tab | null> {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const groupTab = tabs.find(
    (t) => typeof t.id === 'number' && isUrlOnFacebook(t.url) && /\/groups\//i.test(t.url ?? ''),
  );
  if (groupTab) return groupTab;
  return tabs.find((t) => typeof t.id === 'number' && isUrlOnFacebook(t.url)) ?? null;
}

async function refreshState(): Promise<void> {
  const response = (await chrome.runtime.sendMessage({ type: 'GET_STATE' })) as StateResponse;
  if (response?.ok) {
    renderState(response);
  }
}

async function refreshTabContext(): Promise<void> {
  const statusEl = byId<HTMLParagraphElement>('tab-status');
  const scanBtn = byId<HTMLButtonElement>('btn-scan-now');
  const fixtureBtn = byId<HTMLButtonElement>('btn-export-fixture');
  const fixtureHint = byId<HTMLParagraphElement>('diag-fixture-hint');

  const tab = await getActiveTab();
  const onFacebook = isUrlOnFacebook(tab?.url);

  if (!tab?.id || !onFacebook) {
    statusEl.textContent = VI.notOnGroupPage;
    scanBtn.disabled = true;

    // Even if user opened popup while on the Web App tab, allow exporting HTML from any open Facebook tab!
    const fallbackFbTab = await findAnyOpenFacebookGroupTab();
    if (fallbackFbTab?.id) {
      fixtureTargetTabId = fallbackFbTab.id;
      fixtureBtn.disabled = false;
      fixtureHint.textContent = VI.diagnostics.readyFromOtherTab(
        fallbackFbTab.title || fallbackFbTab.url || 'Facebook',
      );
      fixtureHint.hidden = false;
    } else {
      fixtureTargetTabId = null;
      fixtureBtn.disabled = true;
      fixtureHint.textContent = VI.diagnostics.needFacebookTab;
      fixtureHint.hidden = false;
    }
    return;
  }

  fixtureTargetTabId = tab.id;
  fixtureHint.hidden = true;

  try {
    const context = (await chrome.tabs.sendMessage(tab.id, {
      type: 'GET_TAB_CONTEXT',
    })) as TabContextResponse;

    if (!context?.ok || !context.isGroupPage) {
      statusEl.textContent = VI.notOnGroupPage;
      scanBtn.disabled = true;
      fixtureBtn.disabled = false;
      return;
    }

    const sessionLabel = VI.sessionStates[context.sessionState];
    statusEl.textContent = `${context.groupKey ?? ''} · ${sessionLabel}`;
    scanBtn.disabled = false;
    fixtureBtn.disabled = false;
  } catch {
    statusEl.textContent = VI.statusMessages.scanError;
    scanBtn.disabled = true;
    fixtureBtn.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initStaticLabels();

  const startBtn = byId<HTMLButtonElement>('btn-start');
  const stopBtn = byId<HTMLButtonElement>('btn-stop');
  const modeAssist = byId<HTMLInputElement>('mode-assist');
  const modeAuto = byId<HTMLInputElement>('mode-auto');
  const continuousToggle = byId<HTMLInputElement>('continuous-mode-toggle');
  const settingsForm = byId<HTMLFormElement>('settings-form');
  const pacingForm = byId<HTMLFormElement>('pacing-form');
  const resumeBtn = byId<HTMLButtonElement>('btn-manual-resume');
  const uploadBtn = byId<HTMLButtonElement>('btn-upload-now');
  const scanBtn = byId<HTMLButtonElement>('btn-scan-now');
  const fixtureBtn = byId<HTMLButtonElement>('btn-export-fixture');
  const exportJsonBtn = byId<HTMLButtonElement>('btn-export-json');
  const clearBtn = byId<HTMLButtonElement>('btn-clear');

  const saveConfig = async (next: CollectorConfig) => {
    const res = (await chrome.runtime.sendMessage({
      type: 'SAVE_COLLECTOR_CONFIG',
      config: next,
    })) as { ok: boolean };
    if (res?.ok) {
      setLiveStatus(VI.autoSettings.saved);
      await refreshState();
    }
  };

  startBtn.addEventListener('click', () => {
    void (async () => {
      await chrome.runtime.sendMessage({ type: 'START_COLLECTOR' });
      setLiveStatus(VI.statusMessages.started);
      await refreshState();
    })();
  });

  stopBtn.addEventListener('click', () => {
    void (async () => {
      await chrome.runtime.sendMessage({ type: 'MANUAL_STOP' });
      setLiveStatus(VI.statusMessages.stopped);
      await refreshState();
    })();
  });

  const handleModeChange = (mode: 'assist' | 'auto') => {
    if (!currentConfig) return;
    void saveConfig({ ...currentConfig, mode });
  };
  modeAssist.addEventListener('change', () => {
    if (modeAssist.checked) handleModeChange('assist');
  });
  modeAuto.addEventListener('change', () => {
    if (modeAuto.checked) handleModeChange('auto');
  });
  continuousToggle.addEventListener('change', () => {
    if (!currentConfig) return;
    void saveConfig({ ...currentConfig, continuousMode: continuousToggle.checked });
  });

  settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!currentConfig) return;
    const workerBaseUrl = byId<HTMLInputElement>('inp-worker-url').value.trim();
    if (
      workerBaseUrl &&
      !/^https:\/\/|^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/i.test(workerBaseUrl)
    ) {
      setLiveStatus(VI.autoSettings.invalidUrl);
      return;
    }

    const nextConfig: CollectorConfig = {
      ...currentConfig,
      continuousMode: continuousToggle.checked,
      workerBaseUrl,
      ingestToken: byId<HTMLInputElement>('inp-ingest-token').value.trim(),
      maxPostAgeDays: Math.min(
        30,
        Math.max(1, Number(byId<HTMLInputElement>('inp-max-post-age-days').value) || 30),
      ),
    };
    void saveConfig(nextConfig);
  });

  pacingForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!currentConfig) return;
    const nextConfig: CollectorConfig = {
      ...currentConfig,
      dailyCap: Math.min(
        10000,
        Math.max(0, Number.parseInt(byId<HTMLInputElement>('inp-daily-cap').value, 10) || 0),
      ),
      sessionGroupLimit: Math.min(
        50,
        Math.max(1, Number(byId<HTMLInputElement>('inp-session-limit').value) || 5),
      ),
      breakMinMinutes: Math.max(0, Number(byId<HTMLInputElement>('inp-break-min').value) || 0),
      breakMaxMinutes: Math.max(0, Number(byId<HTMLInputElement>('inp-break-max').value) || 0),
    };
    void saveConfig(nextConfig);
  });

  resumeBtn.addEventListener('click', () => {
    void (async () => {
      await chrome.runtime.sendMessage({ type: 'MANUAL_RESUME' });
      setLiveStatus(VI.statusMessages.resumed);
      await refreshState();
    })();
  });

  uploadBtn.addEventListener('click', () => {
    void (async () => {
      const res = (await chrome.runtime.sendMessage({ type: 'TRIGGER_UPLOAD_NOW' })) as {
        ok: boolean;
        uploaded: number;
        remaining: number;
      };
      if (res?.ok) {
        setLiveStatus(VI.statusMessages.uploaded(res.uploaded, res.remaining));
        await refreshState();
      }
    })();
  });

  scanBtn.addEventListener('click', () => {
    void (async () => {
      const tab = await getActiveTab();
      if (!tab?.id) {
        setLiveStatus(VI.statusMessages.scanNoGroup);
        return;
      }

      scanBtn.disabled = true;
      scanBtn.textContent = VI.actions.scanning;
      try {
        const result = (await chrome.tabs.sendMessage(tab.id, {
          type: 'SCAN_NOW',
        })) as ScanNowResponse;
        if (!result?.ok || !result.isGroupPage) {
          setLiveStatus(VI.statusMessages.scanNoGroup);
        } else {
          setLiveStatus(
            VI.statusMessages.scanDone(
              result.capturedCount,
              result.totalArticlesSeen,
              Math.round(result.parseHealth * 100),
            ),
          );
        }
        await refreshState();
        await refreshTabContext();
      } catch {
        setLiveStatus(VI.statusMessages.scanError);
      } finally {
        scanBtn.textContent = VI.actions.scanNow;
        scanBtn.disabled = false;
      }
    })();
  });

  fixtureBtn.addEventListener('click', () => {
    void (async () => {
      const targetId = fixtureTargetTabId ?? (await findAnyOpenFacebookGroupTab())?.id ?? null;
      if (!targetId) {
        setLiveStatus(VI.statusMessages.exportFixtureError);
        return;
      }
      try {
        const result = (await chrome.tabs.sendMessage(targetId, {
          type: 'EXPORT_FIXTURE',
        })) as FixtureExportResponse;
        if (result?.ok) {
          triggerBlobDownload(result.filename, result.html, 'text/html;charset=utf-8');
          setLiveStatus(VI.statusMessages.exportFixtureDone);
        } else {
          setLiveStatus(VI.statusMessages.exportFixtureError);
        }
      } catch {
        setLiveStatus(VI.statusMessages.exportFixtureError);
      }
    })();
  });

  exportJsonBtn.addEventListener('click', () => {
    if (!currentReport || currentReport.summary.totalPosts === 0) {
      setLiveStatus(VI.statusMessages.exportJsonEmpty);
      return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    triggerBlobDownload(
      `gtr-phase0-report-${stamp}.json`,
      JSON.stringify(currentReport, null, 2),
      'application/json;charset=utf-8',
    );
    setLiveStatus(VI.statusMessages.exportJsonDone(currentReport.summary.totalPosts));
  });

  clearBtn.addEventListener('click', () => {
    if (!awaitingClearConfirm) {
      awaitingClearConfirm = true;
      clearBtn.textContent = VI.actions.confirmClear;
      return;
    }
    awaitingClearConfirm = false;
    clearBtn.textContent = VI.actions.clearData;

    void (async () => {
      await chrome.runtime.sendMessage({ type: 'CLEAR_DATA' });
      await refreshState();
      setLiveStatus(VI.statusMessages.cleared);
    })();
  });

  void Promise.all([refreshState(), refreshTabContext()]);

  // Live refresh while popup is open so user sees currently scanning group & progress %
  window.setInterval(() => {
    void refreshState();
  }, 2500);
});
