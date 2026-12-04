import crypto from "node:crypto";
import { getConfig } from "./config";

/**
 * Autenticación mínima para uso privado:
 * - Modo local (por defecto): solo se aceptan peticiones dirigidas a localhost.
 * - REQUIRE_AUTH=true: contraseña única (APP_PASSWORD) y sesión firmada (SESSION_SECRET).
 * La cookie es HttpOnly y SameSite=Strict; las mutaciones exigen además mismo origen.
 */
export const SESSION_COOKIE = "radar_sesion";
const SESSION_HOURS = 12;

export function isLoopbackHost(hostHeader: string | null): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function sign(payload: string, secret: string) {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createSessionToken(now = Date.now()): string {
  const c = getConfig();
  if (!c.SESSION_SECRET || c.SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET debe tener al menos 32 caracteres");
  const payload = `v1.${now + SESSION_HOURS * 3600_000}`;
  return `${payload}.${sign(payload, c.SESSION_SECRET)}`;
}

export function verifySessionToken(token: string | undefined, now = Date.now()): boolean {
  const c = getConfig();
  if (!token || !c.SESSION_SECRET) return false;
  const i = token.lastIndexOf(".");
  if (i < 0) return false;
  const payload = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = sign(payload, c.SESSION_SECRET);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  const exp = Number(payload.split(".")[1]);
  return Number.isFinite(exp) && exp > now;
}

export function checkPassword(input: string): boolean {
  const c = getConfig();
  if (!c.APP_PASSWORD) return false;
  const a = crypto.createHash("sha256").update(input).digest();
  const b = crypto.createHash("sha256").update(c.APP_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

export type AccessDecision = { ok: true } | { ok: false; status: 401 | 403; message: string };

/** Decide si una petición puede acceder. Se llama en el proxy y en cada ruta. */
export function accessDecision(host: string | null, cookieToken: string | undefined): AccessDecision {
  const c = getConfig();
  if (c.REQUIRE_AUTH) {
    if (!c.APP_PASSWORD || !c.SESSION_SECRET) return { ok: false, status: 403, message: "Autenticación mal configurada (APP_PASSWORD / SESSION_SECRET)." };
    return verifySessionToken(cookieToken) ? { ok: true } : { ok: false, status: 401, message: "Inicia sesión para continuar." };
  }
  if (!isLoopbackHost(host)) {
    return { ok: false, status: 403, message: "Acceso no local sin autenticación. Activa REQUIRE_AUTH para publicar la app." };
  }
  return { ok: true };
}
