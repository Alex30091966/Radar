-- Lotes de búsquedas (muchos códigos postales de una vez) y consumo de APIs de pago.
CREATE TABLE search_batches (
  id INTEGER PRIMARY KEY,
  sector TEXT NOT NULL,
  source_id TEXT NOT NULL,
  total INTEGER NOT NULL,
  invalid_codes TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
ALTER TABLE searches ADD COLUMN batch_id INTEGER REFERENCES search_batches(id);
CREATE INDEX idx_searches_batch ON searches (batch_id);

CREATE TABLE api_usage (
  month TEXT NOT NULL,          -- AAAA-MM
  source_id TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (month, source_id)
);
