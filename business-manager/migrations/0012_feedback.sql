CREATE TABLE problem_notes (
  id TEXT PRIMARY KEY,
  page TEXT NOT NULL,
  note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 2000),
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX problem_notes_created ON problem_notes(created_at DESC,id DESC);
