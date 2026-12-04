/**
 * Código postal español: 5 dígitos como texto. Los dos primeros son la provincia (01–52).
 * - "formato": no son 5 dígitos.
 * - "ambito": formato correcto pero provincia inexistente; el ámbito no se puede confirmar.
 */
export type PostalCodeCheck =
  | { ok: true; value: string; province: string }
  | { ok: false; kind: "formato" | "ambito"; message: string };

export function checkPostalCode(input: unknown): PostalCodeCheck {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!/^\d{5}$/.test(raw)) {
    return { ok: false, kind: "formato", message: "El código postal debe tener exactamente 5 dígitos (por ejemplo, 28012)." };
  }
  const prov = Number(raw.slice(0, 2));
  if (prov < 1 || prov > 52) {
    return {
      ok: false,
      kind: "ambito",
      message: "El formato es correcto, pero no corresponde a ninguna provincia española: no se puede confirmar su ámbito.",
    };
  }
  return { ok: true, value: raw, province: raw.slice(0, 2) };
}

/** Separa una lista pegada (comas, espacios, saltos de línea, punto y coma) en CP válidos únicos e inválidos. */
export function parsePostalCodeList(text: string): { valid: string[]; invalid: string[] } {
  const valid = new Set<string>();
  const invalid = new Set<string>();
  for (const raw of text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean)) {
    const cp = checkPostalCode(raw);
    if (cp.ok) valid.add(cp.value);
    else invalid.add(raw.slice(0, 20));
  }
  return { valid: [...valid], invalid: [...invalid] };
}

