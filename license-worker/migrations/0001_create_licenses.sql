CREATE TABLE IF NOT EXISTS licenses (
  device_id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL,
  purchase_token TEXT NOT NULL UNIQUE,
  license_token TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_licenses_created_at ON licenses(created_at);
