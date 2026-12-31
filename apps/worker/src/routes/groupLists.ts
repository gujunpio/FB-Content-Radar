import {
  ActiveScopeSchema,
  GroupTierSchema,
  parseBulkGroupText,
} from '@group-trend-radar/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireUser, type AppEnv } from '../lib/auth.js';
import { resolveScopeAndProgress, saveActiveScope } from '../lib/scope.js';

const CreateGroupListSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(400).default(''),
  groupIds: z.array(z.string().min(1)).max(500).default([]),
  text: z.string().max(200_000).optional(),
  tier: GroupTierSchema.default('B'),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});

const UpdateGroupListSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(400).optional(),
  groupIds: z.array(z.string().min(1)).max(500).optional(),
  addGroupIds: z.array(z.string().min(1)).max(500).optional(),
  text: z.string().max(200_000).optional(),
  tier: GroupTierSchema.default('B'),
});

async function ensurePastedGroupsInDb(
  db: D1Database,
  rawText: string,
  tier: 'A' | 'B' | 'C',
  tags: string[],
): Promise<{ groupIds: string[]; created: number; duplicatesRemoved: number; suffixesCleaned: number }> {
  const parsed = parseBulkGroupText(rawText, { defaultTier: tier, defaultTags: tags });
  const nowIso = new Date().toISOString();
  const groupIds: string[] = [];
  let created = 0;

  for (const entry of parsed.entries) {
    const existing = await db
      .prepare('SELECT id FROM groups WHERE LOWER(fb_url) = LOWER(?)')
      .bind(entry.fbUrl)
      .first<{ id: string }>();

    if (existing) {
      groupIds.push(existing.id);
    } else {
      const id = crypto.randomUUID();
      await db
        .prepare(
          `INSERT INTO groups (id, fb_url, name, tags, tier, active, status, next_scan_at)
           VALUES (?, ?, ?, ?, ?, 1, 'active', ?)`,
        )
        .bind(id, entry.fbUrl, entry.name, JSON.stringify(entry.tags), entry.tier, nowIso)
        .run();
      groupIds.push(id);
      created += 1;
    }
  }

  return {
    groupIds,
    created,
    duplicatesRemoved: parsed.duplicatesRemoved,
    suffixesCleaned: parsed.suffixesCleaned,
  };
}

export function createGroupListRoutes(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  /**
   * GET /api/group-lists (public read so Explore visitors can filter by saved lists)
   */
  app.get('/', async (c) => {
    const listRows = (
      await c.env.DB.prepare(
        'SELECT id, name, description, created_at, updated_at FROM group_lists ORDER BY name ASC',
      ).all<{
        id: string;
        name: string;
        description: string;
        created_at: string;
        updated_at: string;
      }>()
    ).results;

    const memberRows = (
      await c.env.DB.prepare(
        `SELECT m.list_id, g.id AS group_id, g.name AS group_name, g.fb_url, g.last_scanned_at
         FROM group_list_members m
         INNER JOIN groups g ON g.id = m.group_id
         ORDER BY g.name ASC`,
      ).all<{
        list_id: string;
        group_id: string;
        group_name: string;
        fb_url: string;
        last_scanned_at: string | null;
      }>()
    ).results;

    const membersByList = new Map<
      string,
      Array<{ id: string; name: string; fbUrl: string; lastScannedAt: string | null }>
    >();
    for (const row of memberRows) {
      const arr = membersByList.get(row.list_id) ?? [];
      arr.push({
        id: row.group_id,
        name: row.group_name,
        fbUrl: row.fb_url,
        lastScannedAt: row.last_scanned_at,
      });
      membersByList.set(row.list_id, arr);
    }

    const lists = listRows.map((l) => {
      const groups = membersByList.get(l.id) ?? [];
      return {
        id: l.id,
        name: l.name,
        description: l.description,
        createdAt: l.created_at,
        updatedAt: l.updated_at,
        groupIds: groups.map((g) => g.id),
        memberCount: groups.length,
        scannedCount: groups.filter((g) => g.lastScannedAt !== null).length,
        groups,
      };
    });

    const { scope, progress } = await resolveScopeAndProgress(c.env.DB);
    return c.json({ lists, activeScope: scope, progress });
  });

  /**
   * POST /api/group-lists (authenticated)
   * Create a new named collection of groups (from selected groupIds and/or pasted URLs).
   */
  app.post('/', requireUser(), async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = CreateGroupListSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    try {
      await c.env.DB.prepare(
        `INSERT INTO group_lists (id, name, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(id, parsed.data.name, parsed.data.description, nowIso, nowIso)
        .run();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/UNIQUE/i.test(msg)) {
        return c.json({ error: 'Tên danh sách nhóm này đã tồn tại.' }, 409);
      }
      throw error;
    }

    const allGroupIds = new Set<string>(parsed.data.groupIds);
    let createdGroups = 0;
    if (parsed.data.text?.trim()) {
      const res = await ensurePastedGroupsInDb(
        c.env.DB,
        parsed.data.text,
        parsed.data.tier,
        parsed.data.tags,
      );
      createdGroups = res.created;
      for (const gid of res.groupIds) {
        allGroupIds.add(gid);
      }
    }

    for (const gid of allGroupIds) {
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO group_list_members (list_id, group_id, added_at)
         VALUES (?, ?, ?)`,
      )
        .bind(id, gid, nowIso)
        .run();
    }

    return c.json(
      {
        ok: true,
        list: {
          id,
          name: parsed.data.name,
          description: parsed.data.description,
          memberCount: allGroupIds.size,
          createdGroups,
        },
      },
      201,
    );
  });

  /**
   * PATCH /api/group-lists/:id (authenticated)
   */
  app.patch('/:id', requireUser(), async (c) => {
    const id = c.req.param('id');
    const existing = await c.env.DB.prepare(
      'SELECT id, name, description FROM group_lists WHERE id = ?',
    )
      .bind(id)
      .first<{ id: string; name: string; description: string }>();

    if (!existing) {
      return c.json({ error: 'Group list not found' }, 404);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = UpdateGroupListSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const nowIso = new Date().toISOString();
    const nextName = parsed.data.name ?? existing.name;
    const nextDesc = parsed.data.description ?? existing.description;

    try {
      await c.env.DB.prepare(
        'UPDATE group_lists SET name = ?, description = ?, updated_at = ? WHERE id = ?',
      )
        .bind(nextName, nextDesc, nowIso, id)
        .run();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/UNIQUE/i.test(msg)) {
        return c.json({ error: 'Tên danh sách nhóm này đã tồn tại.' }, 409);
      }
      throw error;
    }

    if (parsed.data.groupIds !== undefined) {
      await c.env.DB.prepare('DELETE FROM group_list_members WHERE list_id = ?').bind(id).run();
      for (const gid of new Set(parsed.data.groupIds)) {
        await c.env.DB.prepare(
          'INSERT OR IGNORE INTO group_list_members (list_id, group_id, added_at) VALUES (?, ?, ?)',
        )
          .bind(id, gid, nowIso)
          .run();
      }
    }

    const toAdd = new Set<string>(parsed.data.addGroupIds ?? []);
    if (parsed.data.text?.trim()) {
      const pasted = await ensurePastedGroupsInDb(c.env.DB, parsed.data.text, parsed.data.tier, []);
      for (const gid of pasted.groupIds) {
        toAdd.add(gid);
      }
    }

    for (const gid of toAdd) {
      await c.env.DB.prepare(
        'INSERT OR IGNORE INTO group_list_members (list_id, group_id, added_at) VALUES (?, ?, ?)',
      )
        .bind(id, gid, nowIso)
        .run();
    }

    return c.json({ ok: true, id, name: nextName, description: nextDesc });
  });

  /**
   * DELETE /api/group-lists/:id (authenticated)
   * Deletes the saved collection only — preserves all underlying groups & scanned posts in D1.
   */
  app.delete('/:id', requireUser(), async (c) => {
    const id = c.req.param('id');
    await c.env.DB.prepare('DELETE FROM group_lists WHERE id = ?').bind(id).run();

    const { scope } = await resolveScopeAndProgress(c.env.DB);
    if (scope.mode === 'list' && scope.listId === id) {
      await saveActiveScope(c.env.DB, {
        mode: 'all',
        listId: null,
        groupId: null,
        activatedAt: new Date().toISOString(),
      });
    }

    return c.json({ ok: true, id });
  });

  /**
   * POST /api/group-lists/activate (authenticated)
   * "Nạp danh sách": switches active ranking & collector target to a saved list, a single group, or all groups.
   * Preserves all historical scan data in D1 so switching back is instant.
   */
  app.post('/activate', requireUser(), async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsed = ActiveScopeSchema.safeParse({
      ...(typeof rawBody === 'object' && rawBody !== null ? rawBody : {}),
      activatedAt: new Date().toISOString(),
    });
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    if (parsed.data.mode === 'list') {
      if (!parsed.data.listId) {
        return c.json({ error: 'listId is required when mode is "list"' }, 400);
      }
      const listExists = await c.env.DB.prepare('SELECT id FROM group_lists WHERE id = ?')
        .bind(parsed.data.listId)
        .first<{ id: string }>();
      if (!listExists) {
        return c.json({ error: 'Group list not found' }, 404);
      }
    }

    if (parsed.data.mode === 'group') {
      if (!parsed.data.groupId) {
        return c.json({ error: 'groupId is required when mode is "group"' }, 400);
      }
      const groupExists = await c.env.DB.prepare('SELECT id FROM groups WHERE id = ?')
        .bind(parsed.data.groupId)
        .first<{ id: string }>();
      if (!groupExists) {
        return c.json({ error: 'Group not found' }, 404);
      }
    }

    const saved = await saveActiveScope(c.env.DB, {
      mode: parsed.data.mode,
      listId: parsed.data.mode === 'list' ? parsed.data.listId : null,
      groupId: parsed.data.mode === 'group' ? parsed.data.groupId : null,
      activatedAt: new Date().toISOString(),
    });

    const { progress } = await resolveScopeAndProgress(c.env.DB);
    return c.json({ ok: true, activeScope: saved, progress });
  });

  return app;
}
