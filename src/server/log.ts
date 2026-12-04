/**
 * Logs estructurados en JSON. Nunca se registran cuerpos, cabeceras, cookies
 * ni parámetros de consulta: las URLs se recortan con safeUrl().
 */
type Level = "info" | "warn" | "error";

export function safeUrl(raw: string | null | undefined): string {
  if (!raw) return "";
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return "[url no válida]";
  }
}

export function safeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  // Quita URLs con query, posibles tokens largos y saltos de línea.
  return msg
    .replace(/https?:\/\/[^\s'"]+/g, (m) => safeUrl(m))
    .replace(/[A-Za-z0-9_\-]{32,}/g, "[recortado]")
    .replace(/\s+/g, " ")
    .slice(0, 300);
}

export function log(level: Level, event: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else if (process.env.NODE_ENV !== "test" && !process.env.VITEST) console.log(line);
}
