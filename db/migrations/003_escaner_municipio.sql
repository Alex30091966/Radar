-- Escáner por municipio: categoría y posición de cada negocio, escaneos y presencia digital.
ALTER TABLE businesses ADD COLUMN category TEXT;
ALTER TABLE businesses ADD COLUMN lat REAL;
ALTER TABLE businesses ADD COLUMN lon REAL;
ALTER TABLE businesses ADD COLUMN source_tags TEXT;   -- etiquetas OSM útiles (JSON), sin datos personales

CREATE TABLE scans (
  id INTEGER PRIMARY KEY,
  query TEXT NOT NULL,
  place_name TEXT,
  osm_relation INTEGER,
  lat REAL,
  lon REAL,
  bbox TEXT,                                  -- [sur, oeste, norte, este]
  population INTEGER,
  status TEXT NOT NULL,                       -- en_cola, en_curso, completado, parcial, fallido, no_encontrado
  status_reason TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE scan_businesses (
  scan_id INTEGER NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  PRIMARY KEY (scan_id, business_id)
);

-- Lo observado en la web oficial (portada y página de contacto).
CREATE TABLE web_presence (
  business_id INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  whatsapp INTEGER NOT NULL,
  booking INTEGER NOT NULL,
  chat INTEGER NOT NULL,
  form INTEGER NOT NULL,
  email TEXT,
  evidence TEXT NOT NULL,                     -- JSON: qué se encontró y dónde
  checked_at TEXT NOT NULL
);
