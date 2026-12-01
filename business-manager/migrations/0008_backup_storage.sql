DROP INDEX receipts_expense;
ALTER TABLE expense_receipts RENAME TO legacy_expense_receipts;
CREATE TABLE expense_receipts (
  id TEXT PRIMARY KEY, expense_id TEXT NOT NULL REFERENCES expenses(id), name TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png','image/webp')),
  content TEXT NOT NULL CHECK(length(content)<=1000000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  storage_key TEXT UNIQUE,
  CHECK((storage_key IS NULL AND length(content)>0) OR (storage_key IS NOT NULL AND content=''))
);
INSERT INTO expense_receipts(id,expense_id,name,mime,content,created_at)
  SELECT id,expense_id,name,mime,content,created_at FROM legacy_expense_receipts;
DROP TABLE legacy_expense_receipts;
CREATE INDEX receipts_expense ON expense_receipts(expense_id);

CREATE TABLE restore_jobs (
  id TEXT PRIMARY KEY, actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE restore_chunks (
  job_id TEXT NOT NULL REFERENCES restore_jobs(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL CHECK(sequence>=0),
  content TEXT NOT NULL,
  PRIMARY KEY(job_id,sequence)
);
