CREATE TABLE snapshots (
  date TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  published_at TEXT NOT NULL
);

CREATE TABLE summary_cache (
  cache_key TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE sync_runs (
  day TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
  started_at TEXT NOT NULL,
  lease_until INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  error TEXT
);
