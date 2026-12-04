import type { DB } from "@/server/db";
import { toCsv } from "@/importer/csv";
import { businessSummary } from "@/server/services";
import { WEB_STATUS, REVIEW_STATUS, LOCATION_MATCH, sectorLabel, type WebStatus } from "@/domain/labels";

/**
 * Exportación CSV de una búsqueda. Solo incluye negocios cuya fuente permite
 * exportar, y contactos con permiso de exportación. Las evidencias privadas y las
 * notas quedan fuera por defecto. Cada celda se neutraliza frente a fórmulas.
 */
export function exportSearchCsv(db: DB, searchId: number, opts: { includeNotes?: boolean } = {}) {
  const rows = db
    .prepare(
      `SELECT b.id, b.name, b.sector, b.address, b.locality, b.postal_code, s.allow_export, s.label AS source_label,
         sr.location_match, COALESCE(r.review_status, 'pendiente') AS review_status, COALESCE(r.notes, '') AS notes
       FROM search_results sr JOIN businesses b ON b.id = sr.business_id JOIN sources s ON s.id = b.source_id
       LEFT JOIN business_reviews r ON r.business_id = b.id
       WHERE sr.search_id = ? ORDER BY sr.position`,
    )
    .all(searchId) as {
    id: number; name: string; sector: string; address: string | null; locality: string | null; postal_code: string | null;
    allow_export: number; source_label: string; location_match: "exacta" | "por_verificar"; review_status: keyof typeof REVIEW_STATUS; notes: string;
  }[];
  const header = ["negocio", "sector", "direccion", "localidad", "codigo_postal", "coincidencia_cp", "estado_web", "web_oficial", "telefono", "correo", "formulario", "hallazgo_principal", "prioridad", "estado_revision", "ultima_comprobacion", "fuente"];
  if (opts.includeNotes) header.push("notas_privadas");
  const out: (string | null)[][] = [header];
  let excluded = 0;
  for (const r of rows) {
    if (!r.allow_export) {
      excluded++;
      continue;
    }
    const contacts = db
      .prepare("SELECT kind, value_raw FROM contacts WHERE business_id = ? AND deleted_at IS NULL AND allow_export = 1 ORDER BY id")
      .all(r.id) as { kind: string; value_raw: string }[];
    const pick = (k: string) => contacts.filter((c) => c.kind === k).map((c) => c.value_raw).join(" | ");
    const s = businessSummary(db, r.id);
    const line = [
      r.name, sectorLabel(r.sector), r.address, r.locality, r.postal_code, LOCATION_MATCH[r.location_match],
      WEB_STATUS[s.webStatus as WebStatus] ?? s.webStatus, s.officialUrl, pick("telefono"), pick("correo"), pick("formulario"),
      s.mainFinding?.title ?? "", `${s.priority.level}: ${s.priority.reason}`, REVIEW_STATUS[r.review_status], s.lastCheck, r.source_label,
    ];
    if (opts.includeNotes) line.push(r.notes);
    out.push(line);
  }
  return { csv: toCsv(out), exported: out.length - 1, excluded };
}
