CREATE TABLE IF NOT EXISTS purchase_tokens (
  purchase_token TEXT PRIMARY KEY NOT NULL,
  device_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purchase_tokens_device_id ON purchase_tokens(device_id);
