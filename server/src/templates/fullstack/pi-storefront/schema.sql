-- Pi Storefront D1 schema (SQLite)
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  price_pi REAL NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  pi_uid TEXT NOT NULL,
  username TEXT NOT NULL,
  items_json TEXT NOT NULL,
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

INSERT OR IGNORE INTO products (id, name, description, price_pi, stock) VALUES
  ('cherry-jam', 'Cherry jar', 'Small-batch preserve, paid in Pi.', 1.5, 24),
  ('gold-tin', 'Gold tea tin', 'Loose leaf tin for Pi shoppers.', 2.25, 12),
  ('obsidian-mug', 'Obsidian mug', 'Matte mug with a cherry glaze rim.', 3.0, 8);
