import net from "node:net";

/**
 * Validación sintáctica de URLs externas (primer filtro). La comprobación
 * definitiva de destino (DNS e IP efectiva) la hace la pasarela de salida al conectar.
 */
export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string };

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home.arpa", ".corp", ".arpa"];
const BLOCKED_HOSTS = new Set(["localhost", "metadata", "metadata.google.internal", "instance-data"]);

export type UrlPolicyMode = "real" | "fixtures";

export const FIXTURE_HOST_SUFFIX = ".radar.test";

export function checkExternalUrl(raw: string, mode: UrlPolicyMode = "real"): UrlCheck {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return { ok: false, reason: "URL vacía o demasiado larga" };
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "URL no válida" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "Esquema no admitido" };
  if (url.username || url.password) return { ok: false, reason: "La URL incluye credenciales" };
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return { ok: false, reason: "Sin host" };

  if (mode === "fixtures") {
    if (!host.endsWith(FIXTURE_HOST_SUFFIX)) return { ok: false, reason: "Destino fuera de los fixtures de prueba" };
    if (url.port && url.port !== "80") return { ok: false, reason: "Puerto no admitido" };
    return { ok: true, url };
  }

  if (url.port && !((url.protocol === "http:" && url.port === "80") || (url.protocol === "https:" && url.port === "443"))) {
    return { ok: false, reason: "Puerto no admitido" };
  }
  const bare = host.replace(/^\[|\]$/g, "");
  if (net.isIP(bare)) return { ok: false, reason: "Destino ambiguo: dirección IP literal" };
  if (BLOCKED_HOSTS.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s)) || host.endsWith(FIXTURE_HOST_SUFFIX)) {
    return { ok: false, reason: "Destino interno o reservado" };
  }
  if (!host.includes(".")) return { ok: false, reason: "Nombre de host sin dominio" };
  if (!/^[a-z0-9.-]+$/.test(host)) return { ok: false, reason: "Nombre de host con caracteres no admitidos" };
  return { ok: true, url };
}

/** Un enlace externo solo se muestra como enlace si pasa la validación; si no, como texto. */
export function safeDisplayHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const mode: UrlPolicyMode = raw.includes(FIXTURE_HOST_SUFFIX) ? "fixtures" : "real";
  const r = checkExternalUrl(raw, mode);
  return r.ok ? r.url.toString() : null;
}
