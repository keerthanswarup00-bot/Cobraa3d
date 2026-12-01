CREATE TABLE system_errors (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  route TEXT NOT NULL,
  message TEXT NOT NULL,
  actor TEXT NOT NULL
);
CREATE TABLE system_status (
  key TEXT PRIMARY KEY,
  recorded_at TEXT NOT NULL
);
