-- D1 schema matching Cherri Hosting core project / deployment / version tables.
-- Apply with: wrangler d1 execute cherri-hosting --file=workers/schema.sql
-- Do NOT run this against production from this PR.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  pi_user_id TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  user_id TEXT NOT NULL,
  ipfs_addon_enabled INTEGER NOT NULL DEFAULT 0,
  lifecycle_status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deployments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  cid TEXT NOT NULL DEFAULT '',
  gateway TEXT NOT NULL DEFAULT '',
  preview_url TEXT NOT NULL DEFAULT '',
  hosting_target TEXT NOT NULL DEFAULT 'CLOUDFLARE',
  version_number INTEGER NOT NULL DEFAULT 1,
  cloudflare_deployment_id TEXT,
  is_current INTEGER NOT NULL DEFAULT 0,
  ipfs_pinned INTEGER NOT NULL DEFAULT 0,
  ipfs_addon_message TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING',
  failure_reason TEXT,
  entry_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE TABLE IF NOT EXISTS deployment_versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  deployment_id TEXT NOT NULL UNIQUE,
  version_number INTEGER NOT NULL,
  hosting_target TEXT NOT NULL DEFAULT 'CLOUDFLARE',
  preview_url TEXT NOT NULL DEFAULT '',
  cloudflare_deployment_id TEXT,
  cid TEXT NOT NULL DEFAULT '',
  is_current INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (project_id) REFERENCES projects(id),
  UNIQUE (project_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_deployments_project ON deployments(project_id, version_number);
CREATE INDEX IF NOT EXISTS idx_versions_current ON deployment_versions(project_id, is_current);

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
