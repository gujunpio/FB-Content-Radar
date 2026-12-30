import type { TokenKind } from '@group-trend-radar/shared';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { sha256Hex, timingSafeEqualStrings } from './crypto.js';

export const SESSION_COOKIE_NAME = 'gtr_session';

export type UserRole = 'admin' | 'member';

export interface SessionUser {
  id: string;
  email: string;
  role: UserRole;
}

export type WorkerBindings = Env & {
  ADMIN_BOOTSTRAP_TOKEN?: string;
  ENCRYPTION_KEY?: string;
};

export interface AppVariables {
  tokenId?: string;
  tokenKind?: TokenKind;
  isAdmin?: boolean;
  user?: SessionUser;
}

export type AppEnv = {
  Bindings: WorkerBindings;
  Variables: AppVariables;
};

/**
 * Extract bearer token from Authorization header, X-API-Token header, or optional ?token= query param.
 */
export function extractTokenFromRequest(
  c: Context<AppEnv>,
  allowQueryParam = false,
): string | null {
  const authHeader = c.req.header('Authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (token) {
      return token;
    }
  }

  const headerToken = c.req.header('X-API-Token')?.trim();
  if (headerToken) {
    return headerToken;
  }

  if (allowQueryParam) {
    const queryToken = c.req.query('token')?.trim();
    if (queryToken) {
      return queryToken;
    }
  }

  return null;
}

/**
 * Verify an API token against D1 `api_tokens` using SHA-256 + constant-time comparison.
 */
export async function verifyApiToken(
  db: D1Database,
  rawToken: string,
  kind: TokenKind,
): Promise<{ id: string } | null> {
  const providedHash = await sha256Hex(rawToken);
  const row = await db
    .prepare('SELECT id, token_hash FROM api_tokens WHERE kind = ? AND token_hash = ? AND revoked_at IS NULL')
    .bind(kind, providedHash)
    .first<{ id: string; token_hash: string }>();

  if (!row) {
    return null;
  }

  const valid = await timingSafeEqualStrings(providedHash, row.token_hash);
  return valid ? { id: row.id } : null;
}

/**
 * Resolve authenticated user from HttpOnly session cookie.
 */
export async function getSessionUser(c: Context<AppEnv>): Promise<SessionUser | null> {
  const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
  if (!rawCookie) {
    return null;
  }

  const tokenHash = await sha256Hex(rawCookie);
  const nowIso = new Date().toISOString();

  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.role
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.expires_at > ?`,
  )
    .bind(tokenHash, nowIso)
    .first<{ id: string; email: string; role: UserRole }>();

  return row ?? null;
}

async function hasValidAdminBootstrapToken(c: Context<AppEnv>): Promise<boolean> {
  const configured = c.env.ADMIN_BOOTSTRAP_TOKEN?.trim();
  if (!configured) {
    return false;
  }
  const provided = extractTokenFromRequest(c, false);
  if (!provided) {
    return false;
  }
  return timingSafeEqualStrings(provided, configured);
}

/**
 * Middleware requiring a valid non-revoked API token of the specified kind (`ingest` or `tv`).
 */
export function requireApiToken(kind: TokenKind): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const rawToken = extractTokenFromRequest(c, kind === 'tv');
    if (!rawToken) {
      return c.json({ error: 'Unauthorized: missing API token' }, 401);
    }

    const match = await verifyApiToken(c.env.DB, rawToken, kind);
    if (!match) {
      return c.json({ error: 'Unauthorized: invalid or revoked API token' }, 401);
    }

    c.set('tokenId', match.id);
    c.set('tokenKind', kind);
    await next();
  };
}

/**
 * Middleware requiring an authenticated user (`member` or `admin` session cookie)
 * OR a valid `ADMIN_BOOTSTRAP_TOKEN`.
 */
export function requireUser(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (await hasValidAdminBootstrapToken(c)) {
      c.set('isAdmin', true);
      c.set('user', { id: 'bootstrap-admin', email: 'admin@local', role: 'admin' });
      await next();
      return;
    }

    const sessionUser = await getSessionUser(c);
    if (!sessionUser) {
      return c.json({ error: 'Unauthorized: login required' }, 401);
    }

    c.set('user', sessionUser);
    c.set('isAdmin', sessionUser.role === 'admin');
    await next();
  };
}

/**
 * Middleware requiring `admin` role (via session cookie OR `ADMIN_BOOTSTRAP_TOKEN`).
 */
export function requireAdmin(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (await hasValidAdminBootstrapToken(c)) {
      c.set('isAdmin', true);
      c.set('user', { id: 'bootstrap-admin', email: 'admin@local', role: 'admin' });
      await next();
      return;
    }

    const sessionUser = await getSessionUser(c);
    if (sessionUser) {
      if (sessionUser.role !== 'admin') {
        return c.json({ error: 'Forbidden: admin role required' }, 403);
      }
      c.set('user', sessionUser);
      c.set('isAdmin', true);
      await next();
      return;
    }

    // Check if an invalid bearer token was sent when bootstrap token is configured
    const providedBearer = extractTokenFromRequest(c, false);
    if (providedBearer && c.env.ADMIN_BOOTSTRAP_TOKEN?.trim()) {
      return c.json({ error: 'Forbidden: invalid admin token' }, 403);
    }

    return c.json({ error: 'Unauthorized: admin authentication required' }, 401);
  };
}
