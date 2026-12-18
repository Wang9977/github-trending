ALTER TABLE summary_cache ADD COLUMN limited INTEGER NOT NULL DEFAULT 0;

ALTER TABLE notification_runs RENAME TO notification_runs_old;
CREATE TABLE notification_runs (
  day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('digest', 'delay', 'admin')),
  status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'unknown')),
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  lease_until INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  PRIMARY KEY (day, kind)
);
INSERT INTO notification_runs SELECT * FROM notification_runs_old;
DROP TABLE notification_runs_old;
