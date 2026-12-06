CREATE TABLE posts (
  post_id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('rakuten', 'yahoo')),
  item_key TEXT,
  title TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('room','threads','instagram')),
  state TEXT NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared', 'posted')),
  reintro_of TEXT REFERENCES posts(post_id) ON DELETE RESTRICT,
  target_url TEXT,
  post_url TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  submitted_at TEXT,
  UNIQUE(owner_id, operation_id)
);
CREATE UNIQUE INDEX posts_first_unique ON posts(owner_id, source, item_key, channel)
WHERE reintro_of IS NULL AND item_key IS NOT NULL;
CREATE INDEX posts_owner_date ON posts(owner_id, created_at DESC);
CREATE TABLE results (
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('rakuten','yahoo')),
  report_period TEXT NOT NULL,
  confirmed_count INTEGER NOT NULL CHECK (confirmed_count >= 0),
  confirmed_amount INTEGER NOT NULL CHECK (confirmed_amount >= 0),
  observed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(owner_id, provider, report_period)
);
