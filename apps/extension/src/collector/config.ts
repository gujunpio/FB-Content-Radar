import { CollectorModeSchema, CollectorStatusSchema } from '@group-trend-radar/shared';
import { z } from 'zod';

export const COLLECTOR_CONFIG_STORAGE_KEY = 'gtr_collector_config_v1';
export const COLLECTOR_RUNTIME_STORAGE_KEY = 'gtr_collector_runtime_v1';

/**
 * Editable auto-mode settings.
 * Default is Continuous Full-Speed (`continuousMode: true`, `dailyCap: 0`, fast scroll cadence),
 * while break/pacing controls remain available whenever needed in the future.
 */
export const CollectorConfigSchema = z.object({
  mode: CollectorModeSchema.default('assist'),
  workerBaseUrl: z.string().max(300).default(''),
  ingestToken: z.string().max(300).default(''),
  /** When true (default), runs non-stop 24/7 with no daily cap and no session breaks */
  continuousMode: z.boolean().default(true),
  activeStartHour: z.number().int().min(0).max(23).default(8),
  activeEndHour: z.number().int().min(1).max(24).default(22),
  sessionGroupLimit: z.number().int().min(1).max(50).default(5),
  breakMinMinutes: z.number().int().min(0).max(120).default(30),
  breakMaxMinutes: z.number().int().min(0).max(180).default(60),
  dailyCap: z.number().int().min(0).max(10000).default(0),
  maxPostsPerGroup: z.number().int().min(5).max(500).default(500),
  maxGroupDurationSeconds: z.number().int().min(15).max(600).default(600),
  maxPostAgeDays: z.number().int().min(1).max(30).default(30),
  scrollPauseMinSeconds: z.number().int().min(1).max(15).default(2),
  scrollPauseMaxSeconds: z.number().int().min(1).max(20).default(4),
});
export type CollectorConfig = z.infer<typeof CollectorConfigSchema>;

export const DEFAULT_COLLECTOR_CONFIG: CollectorConfig = CollectorConfigSchema.parse({});

export const ActiveScanSchema = z.object({
  scanId: z.uuid(),
  groupId: z.string().min(1),
  groupUrl: z.url(),
  groupName: z.string(),
  tabId: z.number().int().nonnegative(),
  startedAt: z.iso.datetime({ offset: true }),
});
export type ActiveScan = z.infer<typeof ActiveScanSchema>;

/**
 * Persisted scheduler state stored in chrome.storage.local so it survives
 * MV3 service worker suspension and full browser restarts.
 */
export const CollectorRuntimeStateSchema = z.object({
  status: CollectorStatusSchema.default('idle'),
  stopReason: z.string().nullable().default(null),
  stoppedAt: z.iso.datetime({ offset: true }).nullable().default(null),
  dayKeyVn: z.string().default(''),
  groupsScannedToday: z.number().int().nonnegative().default(0),
  groupsInCurrentSession: z.number().int().nonnegative().default(0),
  consecutiveEmptyGroups: z.number().int().nonnegative().default(0),
  breakUntil: z.iso.datetime({ offset: true }).nullable().default(null),
  activeScan: ActiveScanSchema.nullable().default(null),
  seenPostIdsByGroup: z.record(z.string(), z.array(z.string())).default({}),
  lastHeartbeatAt: z.iso.datetime({ offset: true }).nullable().default(null),
  lastParseHealth: z.number().min(0).max(1).nullable().default(null),
  lastError: z.string().nullable().default(null),
  avgSecondsPerGroup: z.number().int().min(5).max(600).default(35),
  lastScanDurationSeconds: z.number().int().nonnegative().nullable().default(null),
  scopeName: z.string().nullable().default(null),
  scopeTotalGroups: z.number().int().nonnegative().default(0),
  scopeScannedInRound: z.number().int().nonnegative().default(0),
  scopeCurrentRound: z.number().int().min(1).default(1),
  scopeProgressPct: z.number().int().min(0).max(100).default(0),
});
export type CollectorRuntimeState = z.infer<typeof CollectorRuntimeStateSchema>;

export function createInitialCollectorRuntimeState(dayKeyVn = ''): CollectorRuntimeState {
  return CollectorRuntimeStateSchema.parse({ dayKeyVn });
}

export async function loadCollectorConfig(): Promise<CollectorConfig> {
  const res = await chrome.storage.local.get(COLLECTOR_CONFIG_STORAGE_KEY);
  const parsed = CollectorConfigSchema.safeParse(res[COLLECTOR_CONFIG_STORAGE_KEY]);
  return parsed.success ? parsed.data : DEFAULT_COLLECTOR_CONFIG;
}

export async function saveCollectorConfig(config: CollectorConfig): Promise<CollectorConfig> {
  const validated = CollectorConfigSchema.parse(config);
  await chrome.storage.local.set({ [COLLECTOR_CONFIG_STORAGE_KEY]: validated });
  return validated;
}

export async function loadCollectorRuntimeState(): Promise<CollectorRuntimeState> {
  const res = await chrome.storage.local.get(COLLECTOR_RUNTIME_STORAGE_KEY);
  const parsed = CollectorRuntimeStateSchema.safeParse(res[COLLECTOR_RUNTIME_STORAGE_KEY]);
  return parsed.success ? parsed.data : createInitialCollectorRuntimeState();
}

export async function saveCollectorRuntimeState(
  state: CollectorRuntimeState,
): Promise<CollectorRuntimeState> {
  const validated = CollectorRuntimeStateSchema.parse(state);
  await chrome.storage.local.set({ [COLLECTOR_RUNTIME_STORAGE_KEY]: validated });
  return validated;
}
