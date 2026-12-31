import {
  CreateGroupSchema,
  GroupTierSchema,
  UpdateGroupSchema,
  canonicalizeFacebookGroupUrl,
  parseBulkGroupText,
} from '@group-trend-radar/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireUser, type AppEnv } from '../lib/auth.js';

const BulkImportRequestSchema = z.object({
  text: z.string().min(1).max(200_000),
  tier: GroupTierSchema.default('B'),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});

interface GroupDbRow {
  id: string;
  fb_url: string;
  name: string;
  tags: string;
  tier: string;
  active: number;
  status: string;
  last_scanned_at: string | null;
  next_scan_at: string | null;
  fail_count: number;
  median_engagement: number;
  last_scan_error?: string | null;
}

function serializeGroup(row: GroupDbRow) {
  let tags: string[] = [];
  try {
    tags = JSON.parse(row.tags) as string[];
  } catch {
    tags = [];
  }
  const lastScanError = row.last_scan_error ?? null;
  return {
    id: row.id,
    fbUrl: row.fb_url,
    name: row.name,
    tags,
    tier: row.tier,
    active: row.active === 1,
    status: row.status,
    lastScannedAt: row.last_scanned_at,
    nextScanAt: row.next_scan_at,
    failCount: row.fail_count,
    medianEngagement: row.median_engagement,
    lastScanError,
    isPrivate: lastScanError === 'private_group',
  };
}

export function createGroupRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  /**
   * GET /api/groups (public read so external Explore visitors can filter by individual group)
   */
  app.get('/', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT g.id, g.fb_url, g.name, g.tags, g.tier, g.active, g.status,
              g.last_scanned_at, g.next_scan_at, g.fail_count, g.median_engagement,
              (SELECT sr.error FROM scan_runs sr WHERE sr.group_id = g.id ORDER BY sr.started_at DESC LIMIT 1) AS last_scan_error
       FROM groups g
       ORDER BY g.active DESC, g.tier ASC, g.name ASC`,
    ).all<GroupDbRow>();

    return c.json({ groups: results.map(serializeGroup) });
  });

  // All mutating group operations require authentication
  app.use('*', requireUser());

  /**
   * POST /api/groups
   */
  app.post('/', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = CreateGroupSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const canonical = canonicalizeFacebookGroupUrl(parsed.data.fbUrl);
    if (!canonical) {
      return c.json({ error: 'URL must be a valid Facebook Group URL (/groups/... or /share/g/...)' }, 400);
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    try {
      await c.env.DB.prepare(
        `INSERT INTO groups (id, fb_url, name, tags, tier, active, status, next_scan_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`,
      )
        .bind(
          id,
          canonical.url,
          parsed.data.name,
          JSON.stringify(parsed.data.tags),
          parsed.data.tier,
          parsed.data.active ? 1 : 0,
          nowIso,
        )
        .run();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/UNIQUE/i.test(msg)) {
        return c.json({ error: 'Group with this fb_url already exists' }, 409);
      }
      throw error;
    }

    const created = await c.env.DB.prepare('SELECT * FROM groups WHERE id = ?')
      .bind(id)
      .first<GroupDbRow>();

    return c.json({ group: created ? serializeGroup(created) : null }, 201);
  });

  /**
   * POST /api/groups/import
   * Accepts JSON { text, tier?, tags? } or raw text/plain list of Facebook group URLs.
   * Automatically strips extra URL suffixes (?locale, ?mibextid, /about, /permalink, m.facebook.com, etc.)
   * and deduplicates both within the pasted text and against existing groups in D1.
   */
  app.post('/import', async (c) => {
    const contentType = c.req.header('Content-Type') ?? '';
    let rawText = '';
    let defaultTier: 'A' | 'B' | 'C' = 'B';
    let defaultTags: string[] = [];

    if (contentType.includes('application/json')) {
      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }

      const parsedBody = BulkImportRequestSchema.safeParse(rawBody);
      if (!parsedBody.success) {
        return c.json({ error: 'Validation failed', details: parsedBody.error.flatten() }, 400);
      }
      rawText = parsedBody.data.text;
      defaultTier = parsedBody.data.tier;
      defaultTags = parsedBody.data.tags;
    } else {
      rawText = await c.req.text();
    }

    const parsed = parseBulkGroupText(rawText, { defaultTier, defaultTags });
    if (parsed.entries.length === 0) {
      return c.json(
        { error: 'Không tìm thấy đường dẫn nhóm Facebook hợp lệ nào trong văn bản đã dán.' },
        400,
      );
    }

    const nowIso = new Date().toISOString();
    let created = 0;
    let alreadyExists = 0;
    let d1RowsRead = 0;
    let d1RowsWritten = 0;

    for (const row of parsed.entries) {
      const existingQuery = await c.env.DB.prepare('SELECT id FROM groups WHERE LOWER(fb_url) = LOWER(?)')
        .bind(row.fbUrl)
        .all<{ id: string }>();
      d1RowsRead += existingQuery.meta?.rows_read ?? 0;

      if (existingQuery.results.length > 0) {
        alreadyExists += 1;
        continue;
      }

      const insertRes = await c.env.DB.prepare(
        `INSERT INTO groups (id, fb_url, name, tags, tier, active, status, next_scan_at)
         VALUES (?, ?, ?, ?, ?, 1, 'active', ?)`,
      )
        .bind(crypto.randomUUID(), row.fbUrl, row.name, JSON.stringify(row.tags), row.tier, nowIso)
        .run();
      d1RowsWritten += insertRes.meta?.rows_written ?? 0;
      created += 1;
    }

    return c.json({
      ok: true,
      totalDetected: parsed.totalDetected,
      uniqueInInput: parsed.entries.length,
      created,
      alreadyExists,
      duplicatesRemovedInInput: parsed.duplicatesRemoved,
      suffixesCleaned: parsed.suffixesCleaned,
      ignoredLines: parsed.ignoredLines,
      usage: { d1RowsRead, d1RowsWritten },
    });
  });

  /**
   * PATCH /api/groups/:id
   */
  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = UpdateGroupSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const existing = await c.env.DB.prepare('SELECT * FROM groups WHERE id = ?')
      .bind(id)
      .first<GroupDbRow>();
    if (!existing) {
      return c.json({ error: 'Group not found' }, 404);
    }

    const nextName = parsed.data.name ?? existing.name;
    const nextTags = parsed.data.tags ? JSON.stringify(parsed.data.tags) : existing.tags;
    const nextTier = parsed.data.tier ?? existing.tier;
    const nextActive =
      parsed.data.active !== undefined ? (parsed.data.active ? 1 : 0) : existing.active;
    const nextStatus = parsed.data.status ?? existing.status;

    await c.env.DB.prepare(
      'UPDATE groups SET name = ?, tags = ?, tier = ?, active = ?, status = ? WHERE id = ?',
    )
      .bind(nextName, nextTags, nextTier, nextActive, nextStatus, id)
      .run();

    const updated = await c.env.DB.prepare('SELECT * FROM groups WHERE id = ?')
      .bind(id)
      .first<GroupDbRow>();

    return c.json({ group: updated ? serializeGroup(updated) : null });
  });

  /**
   * POST /api/groups/:id/scan
   * Moves the group to the front of the collector queue (Section 8).
   */
  app.post('/:id/scan', async (c) => {
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare('SELECT id FROM groups WHERE id = ?')
      .bind(id)
      .first<{ id: string }>();

    if (!existing) {
      return c.json({ error: 'Group not found' }, 404);
    }

    const priorityIso = '1970-01-01T00:00:00.000Z';
    await c.env.DB.prepare(
      `UPDATE groups
       SET next_scan_at = ?, active = 1, status = 'active'
       WHERE id = ?`,
    )
      .bind(priorityIso, id)
      .run();

    return c.json({ ok: true, id, nextScanAt: priorityIso });
  });

  return app;
}
