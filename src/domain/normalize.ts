/** Normalizaciones deterministas para comparar datos de distintas fuentes. */

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

const STOP = new Set(["de", "del", "la", "el", "los", "las", "y", "sl", "s.l.", "sa", "s.a.", "slu", "cb"]);

/** Clave de nombre comercial: minúsculas, sin tildes ni signos ni palabras vacías. */
export function nameKey(name: string): string {
  return stripAccents(name.toLowerCase())
    .replace(/(^|[\s,])(s\.\s?l\.?(\s?u\.?)?|s\.\s?a\.?|s\.\s?c\.?)(?=\s|$)/g, " ")
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .join(" ");
}

export function nameTokens(name: string): string[] {
  return nameKey(name).split(" ").filter((w) => w.length >= 3);
}

/**
 * Teléfono español: devuelve +34 seguido de 9 dígitos, o null si no encaja.
 * Conserva el valor original aparte.
 */
export function normalizePhone(raw: string): string | null {
  let d = raw.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) {
    if (!d.startsWith("+34")) return d.length >= 8 && d.length <= 16 ? d : null;
    d = d.slice(3);
  } else if (d.startsWith("0034")) d = d.slice(4);
  d = d.replace(/\D/g, "");
  if (!/^[6789]\d{8}$/.test(d)) return null;
  return `+34${d}`;
}

const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;

export function normalizeEmail(raw: string): string | null {
  const v = raw.trim().replace(/^mailto:/i, "").split("?")[0].trim().toLowerCase();
  return EMAIL_RE.test(v) ? v : null;
}

/** Partes locales que indican buzón de empresa (no personal). */
const ROLE_LOCALPARTS = [
  "info", "informacion", "contacto", "contact", "hola", "hello", "reservas", "citas", "cita",
  "pedidos", "ventas", "comercial", "admin", "administracion", "recepcion", "atencion",
  "clientes", "taller", "clinica", "oficina", "tienda", "general", "consultas",
];

export function isRoleEmail(email: string): boolean {
  const local = email.split("@")[0];
  return ROLE_LOCALPARTS.some((r) => local === r || local.startsWith(`${r}.`) || local.startsWith(`${r}-`) || local.startsWith(`${r}_`) || local.endsWith(`.${r}`));
}

export function addressKey(address: string | null | undefined): string {
  if (!address) return "";
  return stripAccents(address.toLowerCase())
    .replace(/\b(calle|c\/|c\.|avenida|avda\.?|av\.?|plaza|pza\.?|paseo|pº)\b/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extrae un código postal de 5 dígitos de una dirección completa. */
export function postalCodeFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const m = address.match(/(?:^|\D)(\d{5})(?:\D|$)/);
  return m ? m[1] : null;
}
