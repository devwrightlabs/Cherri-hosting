-- Pi Community Hub D1 schema (SQLite)
CREATE TABLE IF NOT EXISTS members (
  pi_uid TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  pi_uid TEXT NOT NULL,
  username TEXT NOT NULL,
  body TEXT NOT NULL,
  upvotes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  pi_uid TEXT NOT NULL,
  username TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tips (
  id TEXT PRIMARY KEY,
  from_uid TEXT NOT NULL,
  to_username TEXT NOT NULL,
  amount_pi REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  payment_id TEXT,
  txid TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  pi_uid TEXT NOT NULL,
  username TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO members (pi_uid, username, created_at) VALUES
  ('seed-ada', 'ada', 0),
  ('seed-pi', 'pioneer', 0);

INSERT OR IGNORE INTO posts (id, pi_uid, username, body, upvotes, created_at) VALUES
  ('post-welcome', 'seed-ada', 'ada', 'Welcome to the hub. Sign in with Pi to post.', 3, 0);
