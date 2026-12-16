CREATE TABLE notification_runs (
  day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('digest', 'delay')),
  status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'unknown')),
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  lease_until INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  PRIMARY KEY (day, kind)
);
