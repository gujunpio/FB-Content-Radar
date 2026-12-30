import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import {
  SESSION_COOKIE_NAME,
  extractTokenFromRequest,
  getSessionUser,
  requireAdmin,
  type AppEnv,
  type UserRole,
} from '../lib/auth.js';
import {
  generateSecureToken,
  hashPassword,
  sha256Hex,
  timingSafeEqualStrings,
  verifyPassword,
} from '../lib/crypto.js';

const LoginSchema = z.object({
  email: z.email().max(200),
  password: z.string().min(8).max(200),
});

const CreateUserSchema = z.object({
  email: z.email().max(200),
  password: z.string().min(8).max(200),
  role: z.enum(['admin', 'member']).default('member'),
});

const SESSION_TTL_SECONDS = 7 * 24 * 3600; // 7 days
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_MAX_ATTEMPTS = 10;

async function checkAndIncrementRateLimit(
  db: D1Database,
  rateKey: string,
  now: Date,
): Promise<{ blocked: boolean; remaining: number }> {
  const row = await db
    .prepare('SELECT attempts, window_started_at FROM login_rate_limits WHERE key = ?')
    .bind(rateKey)
    .first<{ attempts: number; window_started_at: string }>();

  const nowMs = now.getTime();
  if (!row || nowMs - Date.parse(row.window_started_at) > RATE_LIMIT_WINDOW_MS) {
    return { blocked: false, remaining: RATE_LIMIT_MAX_ATTEMPTS };
  }

  if (row.attempts >= RATE_LIMIT_MAX_ATTEMPTS) {
    return { blocked: true, remaining: 0 };
  }

  return { blocked: false, remaining: RATE_LIMIT_MAX_ATTEMPTS - row.attempts };
}

async function recordFailedLogin(db: D1Database, rateKey: string, now: Date): Promise<void> {
  const row = await db
    .prepare('SELECT attempts, window_started_at FROM login_rate_limits WHERE key = ?')
    .bind(rateKey)
    .first<{ attempts: number; window_started_at: string }>();

  const nowIso = now.toISOString();
  const nowMs = now.getTime();

  if (!row || nowMs - Date.parse(row.window_started_at) > RATE_LIMIT_WINDOW_MS) {
    await db
      .prepare(
        `INSERT INTO login_rate_limits (key, attempts, window_started_at)
         VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET attempts = 1, window_started_at = excluded.window_started_at`,
      )
      .bind(rateKey, nowIso)
      .run();
    return;
  }

  await db
    .prepare('UPDATE login_rate_limits SET attempts = attempts + 1 WHERE key = ?')
    .bind(rateKey)
    .run();
}

async function clearFailedLogin(db: D1Database, rateKey: string): Promise<void> {
  await db.prepare('DELETE FROM login_rate_limits WHERE key = ?').bind(rateKey).run();
}

async function createSessionAndSetCookie(
  db: D1Database,
  userId: string,
  requestUrl: string,
  c: Parameters<typeof setCookie>[0],
): Promise<void> {
  const rawToken = generateSecureToken('gtr_ses_');
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000).toISOString();

  await db
    .prepare(
      'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .bind(crypto.randomUUID(), userId, tokenHash, expiresAt, now.toISOString())
    .run();

  const isHttps = new URL(requestUrl).protocol === 'https:';
  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function createAuthRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  /**
   * GET /api/auth/me
   * Returns current session user, whether initial admin exists, and collector health banner status.
   */
  app.get('/me', async (c) => {
    const user = await getSessionUser(c);
    const userCountRow = await c.env.DB.prepare('SELECT COUNT(*) AS count FROM users').first<{
      count: number;
    }>();

    let collector = null;
    if (user) {
      const row = await c.env.DB.prepare(
        `SELECT last_heartbeat_at, mode, status, stop_reason FROM collector_state WHERE id = 'primary'`,
      ).first<{
        last_heartbeat_at: string;
        mode: string;
        status: string;
        stop_reason: string | null;
      }>();
      if (row) {
        collector = {
          lastHeartbeatAt: row.last_heartbeat_at,
          mode: row.mode,
          status: row.status,
          stopReason: row.stop_reason,
        };
      }
    }

    return c.json({
      user,
      hasUsers: (userCountRow?.count ?? 0) > 0,
      collector,
    });
  });

  /**
   * POST /api/auth/setup
   * One-time initial admin creation when `users` table is empty.
   * Requires ADMIN_BOOTSTRAP_TOKEN when configured in Worker secrets.
   */
  app.post('/setup', async (c) => {
    const countRow = await c.env.DB.prepare('SELECT COUNT(*) AS count FROM users').first<{
      count: number;
    }>();
    if ((countRow?.count ?? 0) > 0) {
      return c.json({ error: 'Initial admin account already exists' }, 409);
    }

    const bootstrapSecret = c.env.ADMIN_BOOTSTRAP_TOKEN?.trim();
    if (bootstrapSecret) {
      const provided = extractTokenFromRequest(c, false);
      if (!provided || !(await timingSafeEqualStrings(provided, bootstrapSecret))) {
        return c.json({ error: 'Forbidden: valid bootstrap token required for initial setup' }, 403);
      }
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = LoginSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const email = parsed.data.email.trim().toLowerCase();
    const id = crypto.randomUUID();
    const passwordHash = await hashPassword(parsed.data.password);

    await c.env.DB.prepare(
      `INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, 'admin')`,
    )
      .bind(id, email, passwordHash)
      .run();

    await createSessionAndSetCookie(c.env.DB, id, c.req.url, c);

    return c.json({ ok: true, user: { id, email, role: 'admin' as UserRole } }, 201);
  });

  /**
   * POST /api/auth/login
   * Email/password login with D1-backed rate limiting and HttpOnly Secure SameSite cookie.
   */
  app.post('/login', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = LoginSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const email = parsed.data.email.trim().toLowerCase();
    const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? 'local';
    const rateKey = await sha256Hex(`${ip}::${email}`);
    const now = new Date();

    const rateStatus = await checkAndIncrementRateLimit(c.env.DB, rateKey, now);
    if (rateStatus.blocked) {
      return c.json({ error: 'Too many login attempts. Please try again later.' }, 429);
    }

    const user = await c.env.DB.prepare(
      'SELECT id, email, password_hash, role FROM users WHERE email = ?',
    )
      .bind(email)
      .first<{ id: string; email: string; password_hash: string; role: UserRole }>();

    if (!user || !(await verifyPassword(parsed.data.password, user.password_hash))) {
      await recordFailedLogin(c.env.DB, rateKey, now);
      return c.json({ error: 'Invalid email or password' }, 401);
    }

    await clearFailedLogin(c.env.DB, rateKey);
    await createSessionAndSetCookie(c.env.DB, user.id, c.req.url, c);

    return c.json({
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
    });
  });

  /**
   * POST /api/auth/logout
   * Revokes current session in D1 and clears cookie.
   */
  app.post('/logout', async (c) => {
    const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
    if (rawCookie) {
      const tokenHash = await sha256Hex(rawCookie);
      await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }
    deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
    return c.json({ ok: true });
  });

  /**
   * POST /api/auth/users (admin only)
   * Create additional `member` or `admin` accounts.
   */
  app.post('/users', requireAdmin(), async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = CreateUserSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const email = parsed.data.email.trim().toLowerCase();
    const id = crypto.randomUUID();
    const passwordHash = await hashPassword(parsed.data.password);

    try {
      await c.env.DB.prepare(
        'INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)',
      )
        .bind(id, email, passwordHash, parsed.data.role)
        .run();
    } catch (error) {
      if (error instanceof Error && /UNIQUE/i.test(error.message)) {
        return c.json({ error: 'User with this email already exists' }, 409);
      }
      throw error;
    }

    return c.json({ ok: true, user: { id, email, role: parsed.data.role } }, 201);
  });

  return app;
}
