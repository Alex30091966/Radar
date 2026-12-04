/**
 * Prioridad inicial de revisión. La falta de datos o un proveedor caído nunca
 * cuentan como hallazgo: «Búsqueda incompleta» no sube la prioridad.
 */
export interface PriorityInput {
  webStatus: string | null;
  hasConfirmedContact: boolean;
  reproducibleFindings: number;
}

export interface Priority {
  level: "alta" | "media" | "baja";
  score: number;
  reason: string;
}

export function computePriority(p: PriorityInput): Priority {
  if (p.hasConfirmedContact && p.reproducibleFindings > 0) {
    return { level: "alta", score: 3, reason: `Contacto confirmado y ${p.reproducibleFindings} hallazgo(s) reproducible(s)` };
  }
  if (p.webStatus === "sin_web") {
    return {
      level: "alta",
      score: p.hasConfirmedContact ? 3 : 2,
      reason: `Sin web encontrada tras completar la búsqueda prevista${p.hasConfirmedContact ? ", con contacto disponible" : ""}`,
    };
  }
  if (p.reproducibleFindings > 0) return { level: "media", score: 1, reason: `${p.reproducibleFindings} hallazgo(s), sin contacto confirmado` };
  if (p.webStatus === "incompleta") return { level: "baja", score: 0, reason: "Búsqueda incompleta: faltan datos (no es un hallazgo)" };
  if (p.webStatus === "sin_verificar") return { level: "baja", score: 0, reason: "Web sin verificar: pendiente de confirmar la atribución" };
  return { level: "baja", score: 0, reason: "Sin hallazgos reproducibles por ahora" };
}

export const FINDING_SEVERITY: Record<string, number> = { posible_incidencia: 3, observado: 2, revision_manual: 1, resuelto: 0, descartado: 0 };
