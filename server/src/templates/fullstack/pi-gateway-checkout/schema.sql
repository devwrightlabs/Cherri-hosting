-- Pi Gateway Checkout D1 schema (SQLite)
CREATE TABLE IF NOT EXISTS checkout_sessions (
  id TEXT PRIMARY KEY,
  merchant_ref TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_pi REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  pi_uid TEXT,
  username TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  checkout_id TEXT NOT NULL,
  payment_id TEXT,
  txid TEXT,
  amount_pi REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  verified_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  pi_uid TEXT NOT NULL,
  username TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
