-- Lista local de municipios de Cataluña (OpenStreetMap, límites admin_level=8), para encontrar el
-- municipio aunque el nombre se escriba sin acentos, castellanizado o con alguna falta.
CREATE TABLE municipalities (
  relation_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '',   -- otros nombres (name:es, name:ca, official_name…) separados por |
  norm TEXT NOT NULL,                 -- nombres normalizados separados por |
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  population INTEGER,
  updated_at TEXT NOT NULL
);
CREATE INDEX municipalities_name ON municipalities(name);
