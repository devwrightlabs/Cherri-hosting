-- Pi Booking D1 schema (SQLite)
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  deposit_pi REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL,
  pi_uid TEXT NOT NULL,
  username TEXT NOT NULL,
  slot_start TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'held',
  payment_id TEXT,
  txid TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (service_id, slot_start)
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  pi_uid TEXT NOT NULL,
  username TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO services (id, name, duration_min, deposit_pi) VALUES
  ('consult', '30-min consult', 30, 1.0),
  ('studio', 'Studio session', 60, 2.5),
  ('review', 'Portfolio review', 45, 1.75);
