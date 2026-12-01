CREATE TABLE sheet_dashboard_imports (
  id TEXT PRIMARY KEY,
  imported_at TEXT NOT NULL,
  summary TEXT NOT NULL CHECK(json_valid(summary))
);
