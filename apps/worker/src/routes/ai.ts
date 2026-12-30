import {
  AiGenerationOutputSchema,
  GeneratePostRequestSchema,
  type AiGenerationOutput,
} from '@group-trend-radar/shared';
import { Hono } from 'hono';
import { requireUser, type AppEnv } from '../lib/auth.js';
import {
  generateVietnameseContent,
  listOpenRouterModels,
  loadPostImagesAsDataUrls,
  type OpenRouterFetcher,
} from '../lib/openrouter.js';
import { getAiSettings, loadDecryptedOpenRouterKey } from '../lib/settings.js';

const VN_OFFSET_MS = 7 * 3_600_000;

/**
 * Compute UTC ISO-8601 start of the current Asia/Ho_Chi_Minh calendar day (00:00:00 ICT).
 */
function getVnTodayStartUtcIso(now: Date = new Date()): string {
  const vnShifted = new Date(now.getTime() + VN_OFFSET_MS);
  const startVnUtcMs =
    Date.UTC(vnShifted.getUTCFullYear(), vnShifted.getUTCMonth(), vnShifted.getUTCDate(), 0, 0, 0) -
    VN_OFFSET_MS;
  return new Date(startVnUtcMs).toISOString();
}

interface GenerationRow {
  id: string;
  post_id: string;
  model: string;
  prompt_version: string;
  output_json: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  created_at: string;
}

function serializeGeneration(row: GenerationRow) {
  let output: AiGenerationOutput | null = null;
  try {
    const parsed = AiGenerationOutputSchema.safeParse(JSON.parse(row.output_json));
    output = parsed.success ? parsed.data : null;
  } catch {
    output = null;
  }
  return {
    id: row.id,
    postId: row.post_id,
    model: row.model,
    promptVersion: row.prompt_version,
    output,
    tokensIn: row.tokens_in,
    tokensOut: row.tokens_out,
    costUsd: row.cost_usd,
    createdAt: row.created_at,
  };
}

export function createAiRoutes(options?: { openRouterFetcher?: OpenRouterFetcher }): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('/ai/*', requireUser());
  app.use('/posts/:id/generate', requireUser());
  app.use('/posts/:id/generations', requireUser());

  /**
   * GET /api/ai/models
   * Lists available models from OpenRouter server-side (key never reaches browser).
   */
  app.get('/ai/models', async (c) => {
    try {
      const apiKey = await loadDecryptedOpenRouterKey(c.env.DB, c.env.ENCRYPTION_KEY);
      const models = await listOpenRouterModels({
        apiKey,
        fetcher: options?.openRouterFetcher,
      });
      return c.json({ models });
    } catch (error) {
      return c.json(
        { error: `Failed to fetch OpenRouter models: ${error instanceof Error ? error.message : String(error)}` },
        502,
      );
    }
  });

  /**
   * GET /api/ai/usage
   * Returns today's (ICT) generation count, daily limit, tokens, and cost USD.
   */
  app.get('/ai/usage', async (c) => {
    const aiSettings = await getAiSettings(c.env.DB);
    const todayStartIso = getVnTodayStartUtcIso();
    const thirtyDaysAgoIso = new Date(Date.now() - 30 * 86_400_000).toISOString();

    const todayStats = await c.env.DB.prepare(
      `SELECT COUNT(*) AS count,
              COALESCE(SUM(tokens_in), 0) AS tokens_in,
              COALESCE(SUM(tokens_out), 0) AS tokens_out,
              COALESCE(SUM(cost_usd), 0) AS cost_usd
       FROM generations
       WHERE created_at >= ?`,
    )
      .bind(todayStartIso)
      .first<{ count: number; tokens_in: number; tokens_out: number; cost_usd: number }>();

    const monthStats = await c.env.DB.prepare(
      `SELECT COUNT(*) AS count,
              COALESCE(SUM(tokens_in), 0) AS tokens_in,
              COALESCE(SUM(tokens_out), 0) AS tokens_out,
              COALESCE(SUM(cost_usd), 0) AS cost_usd
       FROM generations
       WHERE created_at >= ?`,
    )
      .bind(thirtyDaysAgoIso)
      .first<{ count: number; tokens_in: number; tokens_out: number; cost_usd: number }>();

    return c.json({
      dailyLimit: aiSettings?.dailyLimit ?? 50,
      today: {
        count: todayStats?.count ?? 0,
        tokensIn: todayStats?.tokens_in ?? 0,
        tokensOut: todayStats?.tokens_out ?? 0,
        costUsd: Number((todayStats?.cost_usd ?? 0).toFixed(6)),
      },
      last30Days: {
        count: monthStats?.count ?? 0,
        tokensIn: monthStats?.tokens_in ?? 0,
        tokensOut: monthStats?.tokens_out ?? 0,
        costUsd: Number((monthStats?.cost_usd ?? 0).toFixed(6)),
      },
    });
  });

  /**
   * GET /api/posts/:id/generations
   * Returns saved AI generations for a specific post.
   */
  app.get('/posts/:id/generations', async (c) => {
    const postId = c.req.param('id');
    const { results } = await c.env.DB.prepare(
      `SELECT id, post_id, model, prompt_version, output_json, tokens_in, tokens_out, cost_usd, created_at
       FROM generations
       WHERE post_id = ?
       ORDER BY created_at DESC
       LIMIT 10`,
    )
      .bind(postId)
      .all<GenerationRow>();

    return c.json({ generations: results.map(serializeGeneration) });
  });

  /**
   * POST /api/posts/:id/generate
   * Manual-trigger Vietnamese content generation via OpenRouter (server-side only, Section 11).
   */
  app.post('/posts/:id/generate', async (c) => {
    const postId = c.req.param('id');

    let rawBody: unknown = {};
    const contentType = c.req.header('Content-Type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }
    }

    const parsedBody = GeneratePostRequestSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return c.json({ error: 'Validation failed', details: parsedBody.error.flatten() }, 400);
    }

    const aiSettings = await getAiSettings(c.env.DB);
    if (!aiSettings) {
      return c.json({ error: 'AI settings are not configured' }, 503);
    }

    const apiKey = await loadDecryptedOpenRouterKey(c.env.DB, c.env.ENCRYPTION_KEY);
    if (!apiKey) {
      return c.json(
        { error: 'OpenRouter API key is not configured. Ask an admin to set it in Settings.' },
        503,
      );
    }

    // Enforce daily AI generation limit (Asia/Ho_Chi_Minh calendar day)
    const todayStartIso = getVnTodayStartUtcIso();
    const todayCountRow = await c.env.DB.prepare(
      'SELECT COUNT(*) AS count FROM generations WHERE created_at >= ?',
    )
      .bind(todayStartIso)
      .first<{ count: number }>();

    const usedToday = todayCountRow?.count ?? 0;
    if (usedToday >= aiSettings.dailyLimit) {
      return c.json(
        {
          error: `Daily AI generation limit reached (${usedToday}/${aiSettings.dailyLimit})`,
          usedToday,
          dailyLimit: aiSettings.dailyLimit,
        },
        429,
      );
    }

    const post = await c.env.DB.prepare(
      `SELECT p.id, p.text, g.name AS group_name
       FROM posts p
       INNER JOIN groups g ON g.id = p.group_id
       WHERE p.id = ?`,
    )
      .bind(postId)
      .first<{ id: string; text: string; group_name: string }>();

    if (!post) {
      return c.json({ error: 'Post not found' }, 404);
    }

    const imgRows = await c.env.DB.prepare(
      'SELECT r2_key FROM post_images WHERE post_id = ? ORDER BY position ASC LIMIT 2',
    )
      .bind(postId)
      .all<{ r2_key: string }>();

    const imageDataUrls = await loadPostImagesAsDataUrls(
      c.env.IMAGES,
      imgRows.results.map((r) => r.r2_key),
    );

    const model = parsedBody.data.model ?? aiSettings.model;
    const audience = parsedBody.data.audience ?? aiSettings.audience;
    const brandVoice = parsedBody.data.brandVoice ?? aiSettings.brandVoice;

    try {
      const generated = await generateVietnameseContent({
        apiKey,
        model,
        groupName: post.group_name,
        postText: post.text,
        imageDataUrls,
        audience,
        brandVoice,
        fetcher: options?.openRouterFetcher,
      });

      const genId = crypto.randomUUID();
      const createdAt = new Date().toISOString();

      await c.env.DB.prepare(
        `INSERT INTO generations (id, post_id, model, prompt_version, output_json, tokens_in, tokens_out, cost_usd, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          genId,
          postId,
          generated.model,
          generated.promptVersion,
          JSON.stringify(generated.output),
          generated.tokensIn,
          generated.tokensOut,
          generated.costUsd,
          createdAt,
        )
        .run();

      console.log(
        JSON.stringify({
          event: 'ai_generation_completed',
          generationId: genId,
          postId,
          model: generated.model,
          repaired: generated.repaired,
          tokensIn: generated.tokensIn,
          tokensOut: generated.tokensOut,
          costUsd: generated.costUsd,
        }),
      );

      return c.json(
        {
          ok: true,
          repaired: generated.repaired,
          generation: {
            id: genId,
            postId,
            model: generated.model,
            promptVersion: generated.promptVersion,
            output: generated.output,
            tokensIn: generated.tokensIn,
            tokensOut: generated.tokensOut,
            costUsd: generated.costUsd,
            createdAt,
          },
          usage: {
            usedToday: usedToday + 1,
            dailyLimit: aiSettings.dailyLimit,
          },
        },
        201,
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'ai_generation_failed',
          postId,
          model,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(
        {
          error: `AI generation failed: ${error instanceof Error ? error.message : String(error)}`,
        },
        502,
      );
    }
  });

  return app;
}
