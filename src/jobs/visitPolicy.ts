import { getConfig, realAuditsAvailable } from "@/server/config";
import type { UrlPolicyMode } from "@/net/urlPolicy";

/**
 * ¿Se pueden visitar webs en este entorno, y con qué política?
 * - Demo: solo fixtures locales (*.radar.test) a través de la pasarela en modo fixtures.
 * - Real: solo si el operador habilitó auditorías y confirmó el aislamiento de red.
 */
export type VisitPolicy =
  | { enabled: true; mode: UrlPolicyMode; gateUrl: string; label: string }
  | { enabled: false; reason: string };

export function visitPolicy(): VisitPolicy {
  const c = getConfig();
  if (c.APP_MODE === "demo") {
    if (!c.FIXTURES_ENABLED) return { enabled: false, reason: "Fixtures de demostración desactivados (FIXTURES_ENABLED=false)." };
    if (!c.AUDIT_GATE_URL) return { enabled: false, reason: "Falta la pasarela de salida (AUDIT_GATE_URL)." };
    return { enabled: true, mode: "fixtures", gateUrl: c.AUDIT_GATE_URL, label: "Fixtures locales (demo)" };
  }
  const r = realAuditsAvailable(c);
  if (!r.ok) return { enabled: false, reason: r.reason };
  return { enabled: true, mode: "real", gateUrl: c.AUDIT_GATE_URL!, label: "Webs públicas (modo real)" };
}

/**
 * Visitas sencillas para comprobar si un negocio tiene web (descarga HTML por la pasarela,
 * sin navegador ni JavaScript). En modo real se permiten con WEB_VERIFY_ENABLED aunque las
 * auditorías con navegador sigan desactivadas.
 */
export function resolutionPolicy(): VisitPolicy {
  const c = getConfig();
  const audit = visitPolicy();
  if (audit.enabled || c.APP_MODE === "demo") return audit;
  if (!c.WEB_VERIFY_ENABLED) return { enabled: false, reason: "Comprobación de webs desactivada (WEB_VERIFY_ENABLED=false)." };
  if (!c.AUDIT_GATE_URL) return { enabled: false, reason: "Falta la pasarela de salida (AUDIT_GATE_URL)." };
  return { enabled: true, mode: "real", gateUrl: c.AUDIT_GATE_URL, label: "Comprobación de webs públicas (sin navegador)" };
}
