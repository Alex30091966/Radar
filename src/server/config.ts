import path from "node:path";
import { z } from "zod";

/**
 * Configuración del servidor. Se lee solo en servidor y nunca se envía al cliente.
 * Los valores por defecto corresponden al modo demo local sin claves.
 */
const boolish = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  APP_MODE: z.enum(["demo", "real"]).default("demo"),
  DATA_DIR: z.string().min(1).default("./data"),
  SEARCH_RESULT_LIMIT: z.coerce.number().int().min(1).default(20),
  // Credenciales de acceso a la app (obligatorias si REQUIRE_AUTH=true).
  REQUIRE_AUTH: boolish,
  APP_PASSWORD: z.string().optional(),
  SESSION_SECRET: z.string().optional(),
  // Auditorías.
  AUDITS_ENABLED: boolish,                 // auditorías contra webs reales
  AUDIT_ISOLATION_CONFIRMED: boolish,      // el operador confirma el aislamiento de red externo
  AUDIT_GATE_URL: z.string().optional(),   // pasarela de salida, p. ej. http://127.0.0.1:8899
  FIXTURES_ENABLED: boolish,               // auditorías demo contra fixtures locales
  FIXTURE_SERVER_URL: z.string().default("http://127.0.0.1:8898"),
  AUDIT_ALLOW_NO_SANDBOX_FOR_FIXTURES: boolish,
  AUDIT_MAX_PAGES: z.coerce.number().int().min(1).max(10).default(5),
  AUDIT_MAX_REQUESTS: z.coerce.number().int().min(10).max(1000).default(300),
  AUDIT_MAX_BYTES: z.coerce.number().int().min(100_000).max(100_000_000).default(15_000_000),
  AUDIT_NAV_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),
  AUDIT_JOB_TIMEOUT_MS: z.coerce.number().int().min(10_000).max(600_000).default(180_000),
  AUDIT_OBSERVE_MS: z.coerce.number().int().min(200).max(10_000).default(1500),
  EVIDENCE_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  CSV_MAX_BYTES: z.coerce.number().int().min(1000).max(10_000_000).default(2_000_000),
  CSV_MAX_ROWS: z.coerce.number().int().min(1).max(20_000).default(2000),
  // Fuente real OpenStreetMap (Overpass): sin clave. Solo en modo real.
  OSM_ENABLED: z.enum(["true", "false", "1", "0", ""]).optional().transform((v) => v === undefined || v === "" || v === "true" || v === "1"),
  OSM_OVERPASS_URL: z
    .string()
    .default("https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter,https://overpass.kumi.systems/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter,https://overpass.openstreetmap.ru/api/interpreter")
    .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.string().url().refine((u) => u.startsWith("https://"), "Solo https")).min(1)),
  // Comprobación gratuita de webs en modo real (descarga HTML por la pasarela, sin navegador).
  WEB_VERIFY_ENABLED: z.enum(["true", "false", "1", "0", ""]).optional().transform((v) => v === undefined || v === "" || v === "true" || v === "1"),
  /** Overture Maps (places) como fuente principal del escáner (gratuita). */
  OVERTURE_ENABLED: z.enum(["true", "false", "1", "0", ""]).optional().transform((v) => v === undefined || v === "" || v === "true" || v === "1"),
  /** Confianza mínima de Overture (0-1) para aceptar un lugar. */
  OVERTURE_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.6),
  // Google Places API (New). Secreto: solo en .env, nunca en Git.
  GOOGLE_PLACES_API_KEY: z.string().optional(),
  // Tope de peticiones a Google Places al mes. 1000 = cuota gratuita de «Text Search Enterprise»: no se paga nada. 0 = sin tope.
  GOOGLE_MONTHLY_REQUEST_CAP: z.coerce.number().int().min(0).default(1000),
  // Máximo de códigos postales por lote.
  BATCH_MAX_POSTAL_CODES: z.coerce.number().int().min(1).max(20000).default(2000),
  // Escáner por municipio: máximo de negocios por escaneo y días de validez de una comprobación de web.
  SCAN_MAX_BUSINESSES: z.coerce.number().int().min(10).max(5000).default(600),
  WEB_RECHECK_DAYS: z.coerce.number().int().min(0).max(365).default(14),
  NOMINATIM_URL: z.string().url().refine((u) => u.startsWith("https://"), "Solo https").default("https://nominatim.openstreetmap.org/search"),
  OSM_USER_AGENT: z.string().min(3).default("Radar/0.1 (herramienta privada de revision de webs)"),
  // Proveedor de demostración: simula caída del buscador web.
  DEMO_WEBSEARCH_DOWN: boolish,
});

/** Máximo explícito de resultados por búsqueda, aunque se configure más. */
export const SEARCH_RESULT_LIMIT_MAX = 50;

export type AppConfig = z.infer<typeof schema> & { dataDir: string; searchLimit: number };

let cached: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // No se incluyen valores en el mensaje para no filtrar secretos.
    const keys = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Configuración inválida en: ${keys}`);
  }
  const c = parsed.data;
  cached = {
    ...c,
    dataDir: path.resolve(c.DATA_DIR),
    searchLimit: Math.min(c.SEARCH_RESULT_LIMIT, SEARCH_RESULT_LIMIT_MAX),
  };
  return cached;
}

/** Solo para pruebas. */
export function resetConfigForTests() {
  cached = null;
}

/** ¿Están permitidas las auditorías contra webs reales? */
export function realAuditsAvailable(c = getConfig()): { ok: boolean; reason: string } {
  if (!c.AUDITS_ENABLED) return { ok: false, reason: "Auditorías reales desactivadas (AUDITS_ENABLED=false)." };
  if (!c.AUDIT_ISOLATION_CONFIRMED)
    return { ok: false, reason: "Falta confirmar el aislamiento de red del navegador (AUDIT_ISOLATION_CONFIRMED)." };
  if (!c.AUDIT_GATE_URL) return { ok: false, reason: "Falta la pasarela de salida (AUDIT_GATE_URL)." };
  return { ok: true, reason: "Auditorías reales habilitadas." };
}
