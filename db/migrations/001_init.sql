-- Esquema inicial de Radar. SQLite. Fechas en ISO 8601 UTC.

-- Fuentes de datos y sus permisos de uso.
CREATE TABLE sources (
  id TEXT PRIMARY KEY,                 -- 'demo', 'csv:<lote>', 'places', ...
  kind TEXT NOT NULL CHECK (kind IN ('demo', 'csv', 'provider', 'manual', 'web')),
  label TEXT NOT NULL,
  allow_persist INTEGER NOT NULL DEFAULT 1,
  allow_export INTEGER NOT NULL DEFAULT 0,
  terms_note TEXT,
  created_at TEXT NOT NULL
);

-- Negocio y su ubicación. Los campos vienen de la fuente indicada.
CREATE TABLE businesses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL REFERENCES sources(id),
  source_ref TEXT NOT NULL,            -- identificador estable dentro de la fuente
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,              -- nombre normalizado para deduplicar
  sector TEXT NOT NULL,
  address TEXT,
  locality TEXT,
  postal_code TEXT,                    -- texto: conserva ceros iniciales
  postal_code_basis TEXT NOT NULL CHECK (postal_code_basis IN ('declarado', 'direccion', 'sin_confirmar')),
  country TEXT NOT NULL DEFAULT 'ES',
  phone_raw TEXT,
  business_status TEXT NOT NULL DEFAULT 'desconocido'
    CHECK (business_status IN ('operativo', 'cerrado_temporal', 'cerrado_permanente', 'desconocido')),
  source_url TEXT,                     -- enlace web aportado por la fuente (candidato)
  brand_key TEXT,                      -- agrupa sucursales de una misma marca
  is_fictitious INTEGER NOT NULL DEFAULT 0,
  retrieved_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source_id, source_ref)
);
CREATE INDEX idx_businesses_cp ON businesses (postal_code, sector);

-- Trabajo del usuario sobre el negocio: nunca lo sobrescribe una ejecución.
CREATE TABLE business_reviews (
  business_id INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  review_status TEXT NOT NULL DEFAULT 'pendiente' CHECK (review_status IN ('pendiente', 'revisado', 'descartado')),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

-- Búsquedas.
CREATE TABLE searches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  country TEXT NOT NULL,
  postal_code TEXT NOT NULL,
  sector TEXT NOT NULL,
  source_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('demo', 'real')),
  result_limit INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('en_cola', 'en_curso', 'completado', 'parcial', 'fallido', 'cancelado', 'ambito_no_confirmado')),
  status_reason TEXT,
  job_id INTEGER,
  created_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE search_results (
  search_id INTEGER NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  location_match TEXT NOT NULL CHECK (location_match IN ('exacta', 'por_verificar')),
  match_reason TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (search_id, business_id)
);

-- Resolución de la web oficial (estado de atribución).
CREATE TABLE web_resolutions (
  business_id INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('encontrada', 'inaccesible', 'sin_verificar', 'sin_web', 'incompleta', 'pendiente')),
  official_url TEXT,
  location_url TEXT,                   -- página de la sucursal, si se distingue
  reason TEXT NOT NULL,
  sources_consulted TEXT NOT NULL DEFAULT '[]', -- JSON [{fuente, resultado, fecha}]
  last_error TEXT,
  checked_at TEXT NOT NULL
);

-- Candidatos web y decisión de atribución.
CREATE TABLE web_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('fuente', 'buscador', 'manual')),
  url_kind TEXT NOT NULL,              -- 'web', 'directorio', 'red_social', 'agregador'
  signals TEXT NOT NULL DEFAULT '[]',  -- JSON de señales observadas
  score INTEGER NOT NULL DEFAULT 0,
  decision TEXT NOT NULL CHECK (decision IN ('aceptado', 'descartado', 'dudoso')),
  decision_reason TEXT NOT NULL,
  decided_by TEXT NOT NULL CHECK (decided_by IN ('automatico', 'manual')),
  checked_at TEXT NOT NULL,
  UNIQUE (business_id, url)
);

-- Contactos comerciales publicados, con procedencia y permisos propios.
CREATE TABLE contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('telefono', 'correo', 'formulario', 'perfil')),
  value_raw TEXT NOT NULL,
  value_normalized TEXT NOT NULL,
  source_label TEXT NOT NULL,
  source_url TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('importado', 'observado', 'manual')),
  verification TEXT NOT NULL CHECK (verification IN ('verificado_en_web', 'declarado_por_fuente', 'manual', 'sin_verificar')),
  allow_persist INTEGER NOT NULL DEFAULT 1,
  allow_export INTEGER NOT NULL DEFAULT 0,
  retrieved_at TEXT NOT NULL,
  deleted_at TEXT,                     -- borrado por el usuario: no se reimporta
  UNIQUE (business_id, kind, value_normalized)
);

-- Cola de trabajos persistente.
CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('search', 'resolve', 'audit')),
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('en_cola', 'en_curso', 'completado', 'parcial', 'fallido', 'cancelado')),
  payload TEXT NOT NULL,
  progress TEXT NOT NULL DEFAULT '',
  result TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  run_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  started_at TEXT,
  heartbeat_at TEXT,
  finished_at TEXT
);
-- Evita dos trabajos iguales activos a la vez (doble clic, recarga, reintento).
CREATE UNIQUE INDEX idx_jobs_active_dedupe ON jobs (dedupe_key) WHERE status IN ('en_cola', 'en_curso');
CREATE INDEX idx_jobs_status ON jobs (status, id);

-- Ejecuciones de auditoría.
CREATE TABLE audit_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  job_id INTEGER REFERENCES jobs(id),
  target_url TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('en_curso', 'completado', 'parcial', 'fallido', 'cancelado')),
  mode TEXT NOT NULL,                  -- 'fixtures' o 'real'
  rules_version TEXT NOT NULL,
  environment TEXT NOT NULL,           -- JSON: idioma, zona, tamaños, tiempos
  pages TEXT NOT NULL DEFAULT '[]',    -- JSON de páginas revisadas y resultado
  scenarios TEXT NOT NULL DEFAULT '[]',-- JSON de escenarios de cookies y resultado
  observations TEXT NOT NULL DEFAULT '{}', -- JSON: cookies, solicitudes, https, etc.
  limitations TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL,
  finished_at TEXT
);

-- Hallazgos.
CREATE TABLE findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  audit_run_id INTEGER NOT NULL REFERENCES audit_runs(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,           -- regla + url + detalle: enlaza hallazgos entre ejecuciones
  rule_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('cookies', 'privacidad', 'aviso_legal', 'funcionamiento', 'contenido')),
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('observado', 'posible_incidencia', 'revision_manual', 'descartado', 'resuelto')),
  url TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  device TEXT,
  explanation TEXT NOT NULL,
  evidence TEXT NOT NULL,              -- JSON con evidencia mínima
  repro_steps TEXT NOT NULL,           -- JSON lista de pasos
  limitations TEXT NOT NULL,
  reproducible INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_findings_business ON findings (business_id, fingerprint);

-- Decisión del revisor sobre un hallazgo (por huella: sobrevive a nuevas ejecuciones).
CREATE TABLE finding_reviews (
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('pendiente', 'confirmado', 'descartado')),
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, fingerprint)
);

-- Evidencias en disco (capturas recortadas), con retención.
CREATE TABLE evidence_files (
  id TEXT PRIMARY KEY,                 -- aleatorio, no adivinable
  audit_run_id INTEGER NOT NULL REFERENCES audit_runs(id) ON DELETE CASCADE,
  finding_fingerprint TEXT,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Importaciones CSV.
CREATE TABLE import_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL REFERENCES sources(id),
  filename TEXT NOT NULL,
  total_rows INTEGER NOT NULL,
  valid_rows INTEGER NOT NULL,
  invalid_rows INTEGER NOT NULL,
  duplicate_rows INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE import_rows (
  batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('valida', 'invalida', 'duplicada')),
  errors TEXT NOT NULL DEFAULT '[]',
  raw TEXT NOT NULL,                   -- fila original recortada (se muestra como texto)
  business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
  PRIMARY KEY (batch_id, row_number)
);
