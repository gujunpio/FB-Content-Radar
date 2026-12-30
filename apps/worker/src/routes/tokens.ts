import { CreateTokenSchema } from '@group-trend-radar/shared';
import { Hono } from 'hono';
import { requireAdmin, type AppEnv } from '../lib/auth.js';
import { generateSecureToken, sha256Hex } from '../lib/crypto.js';

export function createTokenRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', requireAdmin());

  /**
   * GET /api/tokens
   * Lists token metadata only (never returns raw tokens or hashes).
   */
  app.get('/', async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT id, kind, revoked_at FROM api_tokens ORDER BY revoked_at IS NOT NULL ASC, id ASC',
    ).all<{ id: string; kind: string; revoked_at: string | null }>();

    return c.json({
      tokens: results.map((r) => ({
        id: r.id,
        kind: r.kind,
        revokedAt: r.revoked_at,
      })),
    });
  });

  /**
   * POST /api/tokens
   * Issues a new `ingest` or `tv` token; stores only SHA-256 hash and returns plaintext token once.
   */
  app.post('/', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = CreateTokenSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const id = crypto.randomUUID();
    const rawToken = generateSecureToken(parsed.data.kind === 'ingest' ? 'gtr_ing_' : 'gtr_tv_');
    const tokenHash = await sha256Hex(rawToken);

    await c.env.DB.prepare(
      'INSERT INTO api_tokens (id, kind, token_hash, revoked_at) VALUES (?, ?, ?, NULL)',
    )
      .bind(id, parsed.data.kind, tokenHash)
      .run();

    return c.json(
      {
        id,
        kind: parsed.data.kind,
        token: rawToken,
      },
      201,
    );
  });

  /**
   * DELETE /api/tokens/:id
   * Revokes an API token.
   */
  app.delete('/:id', async (c) => {
    const id = c.req.param('id');
    const nowIso = new Date().toISOString();

    const res = await c.env.DB.prepare(
      'UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
    )
      .bind(nowIso, id)
      .run();

    if ((res.meta?.changes ?? 0) === 0) {
      return c.json({ error: 'Token not found or already revoked' }, 404);
    }

    return c.json({ ok: true, id, revokedAt: nowIso });
  });

  return app;
}
