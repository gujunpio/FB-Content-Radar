-- Migration 0004: Saved Group Lists (Collections), Active Scope, and Collector Progress Telemetry

CREATE TABLE IF NOT EXISTS group_lists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS group_list_members (
  list_id TEXT NOT NULL REFERENCES group_lists(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL,
  PRIMARY KEY (list_id, group_id)
);

CREATE INDEX IF NOT EXISTS idx_group_list_members_group_id ON group_list_members(group_id);

-- Extend collector_state with live scan progress telemetry
ALTER TABLE collector_state ADD COLUMN current_group_id TEXT;
ALTER TABLE collector_state ADD COLUMN current_group_name TEXT;
ALTER TABLE collector_state ADD COLUMN groups_scanned_today INTEGER NOT NULL DEFAULT 0;
ALTER TABLE collector_state ADD COLUMN avg_seconds_per_group REAL NOT NULL DEFAULT 30;
ALTER TABLE collector_state ADD COLUMN max_post_age_days INTEGER NOT NULL DEFAULT 14;

-- Seed default active scope ('all') and default TV settings with 7d window + Top 20
INSERT OR IGNORE INTO settings (key, value_json)
VALUES (
  'active_scope',
  '{"mode":"all","listId":null,"groupId":null,"activatedAt":null}'
);

UPDATE settings
SET value_json = '{"intervalSeconds":20,"window":"7d","topLimit":20}'
WHERE key = 'tv' AND value_json NOT LIKE '%topLimit%';
