import {
  AiSettingsSchema,
  DEFAULT_SCORING_CONFIG,
  ScoringConfigSchema,
  type AiSettings,
  type ScoringConfig,
} from '@group-trend-radar/shared';
import { decryptSecretAesGcm, encryptSecretAesGcm } from './crypto.js';

export const OPENROUTER_KEY_SETTING = 'openrouter_api_key_enc';

export async function getScoringConfig(db: D1Database): Promise<ScoringConfig> {
  const row = await db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .bind('scoring')
    .first<{ value_json: string }>();

  if (!row) {
    return DEFAULT_SCORING_CONFIG;
  }

  try {
    const parsed = ScoringConfigSchema.safeParse(JSON.parse(row.value_json));
    return parsed.success ? parsed.data : DEFAULT_SCORING_CONFIG;
  } catch {
    return DEFAULT_SCORING_CONFIG;
  }
}

export async function getAiSettings(db: D1Database): Promise<AiSettings | null> {
  const row = await db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .bind('ai')
    .first<{ value_json: string }>();

  if (!row) {
    return null;
  }

  try {
    const parsed = AiSettingsSchema.safeParse(JSON.parse(row.value_json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function getSettingJson<T>(db: D1Database, key: string): Promise<T | null> {
  const row = await db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .bind(key)
    .first<{ value_json: string }>();

  if (!row) {
    return null;
  }
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return null;
  }
}

export async function getAllSettings(db: D1Database): Promise<Record<string, unknown>> {
  const { results } = await db
    .prepare('SELECT key, value_json FROM settings ORDER BY key ASC')
    .all<{ key: string; value_json: string }>();

  const out: Record<string, unknown> = {
    openrouterKeyConfigured: false,
  };

  for (const row of results) {
    // Hard security rule (Section 11): NEVER return the encrypted or plaintext OpenRouter key
    if (row.key === OPENROUTER_KEY_SETTING) {
      out.openrouterKeyConfigured = Boolean(row.value_json && row.value_json !== '""' && row.value_json !== 'null');
      continue;
    }
    try {
      out[row.key] = JSON.parse(row.value_json);
    } catch {
      out[row.key] = row.value_json;
    }
  }
  return out;
}

export async function putSetting(db: D1Database, key: string, value: unknown): Promise<void> {
  await db
    .prepare(
      'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
    )
    .bind(key, JSON.stringify(value))
    .run();
}

export async function saveEncryptedOpenRouterKey(
  db: D1Database,
  plaintextKey: string,
  encryptionKey: string,
): Promise<void> {
  const trimmed = plaintextKey.trim();
  if (!trimmed) {
    await db.prepare('DELETE FROM settings WHERE key = ?').bind(OPENROUTER_KEY_SETTING).run();
    return;
  }
  const encrypted = await encryptSecretAesGcm(trimmed, encryptionKey);
  await putSetting(db, OPENROUTER_KEY_SETTING, encrypted);
}

export async function loadDecryptedOpenRouterKey(
  db: D1Database,
  encryptionKey: string | undefined,
): Promise<string | null> {
  if (!encryptionKey?.trim()) {
    return null;
  }
  const encoded = await getSettingJson<string>(db, OPENROUTER_KEY_SETTING);
  if (!encoded || typeof encoded !== 'string') {
    return null;
  }
  return decryptSecretAesGcm(encoded, encryptionKey);
}
