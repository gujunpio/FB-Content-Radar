-- Group Trend Radar: Initial D1 Schema (Section 7)
-- All timestamps are stored as UTC ISO-8601 strings.

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  fb_url TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  tier TEXT NOT NULL DEFAULT 'B' CHECK (tier IN ('A', 'B', 'C')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'error', 'archived')),
  last_scanned_at TEXT,
  next_scan_at TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0,
  median_engagement REAL NOT NULL DEFAULT 10
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  fb_post_id TEXT NOT NULL UNIQUE,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  author_name TEXT,
  text TEXT NOT NULL DEFAULT '',
  text_hash TEXT,
  type TEXT NOT NULL CHECK (type IN ('text', 'image', 'video', 'link')),
  posted_at TEXT,
  reactions INTEGER,
  comments INTEGER,
  shares INTEGER,
  hot_score REAL NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1))
);

CREATE TABLE IF NOT EXISTS post_images (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  source_url TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0 AND position < 2),
  UNIQUE (post_id, position)
);

CREATE TABLE IF NOT EXISTS metric_snapshots (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  captured_at TEXT NOT NULL,
  reactions INTEGER,
  comments INTEGER,
  shares INTEGER,
  PRIMARY KEY (post_id, captured_at)
);

CREATE TABLE IF NOT EXISTS scan_runs (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  posts_count INTEGER NOT NULL DEFAULT 0,
  parse_health REAL NOT NULL DEFAULT 0,
  error TEXT
);

CREATE TABLE IF NOT EXISTS collector_state (
  id TEXT PRIMARY KEY,
  last_heartbeat_at TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('assist', 'auto')),
  status TEXT NOT NULL CHECK (status IN ('idle', 'scanning', 'paused', 'stopped', 'error')),
  stop_reason TEXT
);

CREATE TABLE IF NOT EXISTS generations (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  output_json TEXT NOT NULL,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member'))
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('ingest', 'tv')),
  token_hash TEXT NOT NULL UNIQUE,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);

-- Required indexes (Section 7) + supporting query indexes for D1 Free Plan efficiency
CREATE INDEX IF NOT EXISTS idx_posts_hot_score ON posts(hot_score DESC);
CREATE INDEX IF NOT EXISTS idx_posts_posted_at ON posts(posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_group_id ON posts(group_id);
CREATE INDEX IF NOT EXISTS idx_groups_next_scan_at ON groups(next_scan_at);
CREATE INDEX IF NOT EXISTS idx_posts_text_hash ON posts(text_hash);
CREATE INDEX IF NOT EXISTS idx_posts_first_seen_at ON posts(first_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_post_images_post_id ON post_images(post_id);
CREATE INDEX IF NOT EXISTS idx_metric_snapshots_post_time ON metric_snapshots(post_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_runs_group_id ON scan_runs(group_id, started_at DESC);

-- Seed default configurable settings (no hardcoded scoring weights in logic)
INSERT OR IGNORE INTO settings (key, value_json) VALUES (
  'scoring',
  '{"reactionWeight":1,"commentWeight":3,"shareWeight":5,"halfLifeHours":36,"minMedianFloor":10,"maxOutlierMultiplier":10,"outlierDivisor":5,"velocityDivisor":5}'
);
INSERT OR IGNORE INTO settings (key, value_json) VALUES (
  'tv',
  '{"intervalSeconds":20,"window":"3d"}'
);
