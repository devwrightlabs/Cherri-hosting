-- One isolated D1 database per paid full-stack tenant. Never shared.
CREATE TABLE IF NOT EXISTS tenant_databases (
  project_id TEXT PRIMARY KEY,
  database_name TEXT NOT NULL UNIQUE,
  database_id TEXT,
  status TEXT NOT NULL DEFAULT 'STUBBED',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (project_id) REFERENCES projects(id)
);
