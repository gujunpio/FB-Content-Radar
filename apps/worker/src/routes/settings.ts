import {
  AiSettingsSchema,
  FeedWindowSchema,
  ScoringConfigSchema,
  TvTopLimitSchema,
} from '@group-trend-radar/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAdmin, type AppEnv } from '../lib/auth.js';
import {
  getAllSettings,
  putSetting,
  saveEncryptedOpenRouterKey,
} from '../lib/settings.js';

const TvSettingsSchema = z.object({
  intervalSeconds: z.number().int().min(5).max(120),
  window: FeedWindowSchema,
  topLimit: TvTopLimitSchema.optional(),
});

const PutSettingsSchema = z.object({
  scoring: ScoringConfigSchema.optional(),
  tv: TvSettingsSchema.optional(),
  ai: AiSettingsSchema.optional(),
  /** Write-only OpenRouter API key; encrypted with AES-GCM via ENCRYPTION_KEY and never returned */
  openrouterApiKey: z.string().max(400).optional(),
});

export function createSettingsRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAdmin());

  app.get('/', async (c) => {
    const settings = await getAllSettings(c.env.DB);
    return c.json({ settings });
  });

  app.put('/', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = PutSettingsSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    if (parsed.data.scoring) {
      await putSetting(c.env.DB, 'scoring', parsed.data.scoring);
    }
    if (parsed.data.tv) {
      await putSetting(c.env.DB, 'tv', parsed.data.tv);
    }
    if (parsed.data.ai) {
      await putSetting(c.env.DB, 'ai', parsed.data.ai);
    }
    if (parsed.data.openrouterApiKey !== undefined) {
      const encKey = c.env.ENCRYPTION_KEY?.trim();
      if (!encKey) {
        return c.json(
          { error: 'Server misconfigured: ENCRYPTION_KEY secret is not set' },
          503,
        );
      }
      await saveEncryptedOpenRouterKey(c.env.DB, parsed.data.openrouterApiKey, encKey);
    }

    const settings = await getAllSettings(c.env.DB);
    return c.json({ ok: true, settings });
  });

  return app;
}
