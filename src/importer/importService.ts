import crypto from "node:crypto";
import { z } from "zod";
import type { DB } from "@/server/db";
import { nowIso } from "@/server/db";
import { ensureBaseSources, ensureSource, upsertBusiness, upsertSourceContacts } from "@/server/repo";
import { SECTORS } from "@/domain/labels";
import { addressKey, nameKey, normalizeEmail, normalizePhone, stripAccents } from "@/domain/normalize";
import type { SourceBusiness } from "@/providers/types";
import { parseCsv } from "./csv";

/** Columnas admitidas (cabecera en minúsculas; el orden no importa). */
export const CSV_COLUMNS = [
  "nombre", "sector", "direccion", "localidad", "codigo_postal", "telefono", "correo", "web", "perfil", "estado", "id_externo", "marca",
] as const;
export const CSV_REQUIRED = ["nombre", "sector"] as const;

const sectorByText = new Map<string, SourceBusiness["sector"]>();
for (const s of SECTORS) {
  if (s.id === "todos") continue;
  sectorByText.set(s.id, s.id);
  sectorByText.set(stripAccents(s.label.toLowerCase()), s.id);
}

const text = (max: number) => z.string().trim().max(max);
const Row = z.object({
  nombre: text(200).min(2, "nombre obligatorio"),
  sector: z.string().transform((v, ctx) => {
    const s = sectorByText.get(stripAccents(v.trim().toLowerCase()));
    if (!s) ctx.addIssue({ code: "custom", message: `sector no reconocido (usa: ${SECTORS.filter((x) => x.id !== "todos").map((x) => x.id).join(", ")})` });
    return s as SourceBusiness["sector"];
  }),
  direccion: text(300).optional().default(""),
  localidad: text(120).optional().default(""),
  codigo_postal: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => v === "" || /^\d{5}$/.test(v), "código postal debe tener 5 dígitos (como texto, con ceros iniciales)"),
  telefono: text(40).optional().default("").refine((v) => v === "" || normalizePhone(v) !== null, "teléfono no válido"),
  correo: text(200).optional().default("").refine((v) => v === "" || normalizeEmail(v) !== null, "correo no válido"),
  web: text(500).optional().default("").refine((v) => v === "" || /^https?:\/\/[^\s]+$/i.test(v), "web debe empezar por http:// o https://"),
  perfil: text(500).optional().default("").refine((v) => v === "" || /^https?:\/\/[^\s]+$/i.test(v), "perfil debe ser una URL http(s)"),
  estado: z
    .string()
    .trim()
    .optional()
    .default("")
    .transform((v) => (({ "": "desconocido", operativo: "operativo", abierto: "operativo", "cerrado temporalmente": "cerrado_temporal", cerrado_temporal: "cerrado_temporal", "cerrado permanentemente": "cerrado_permanente", cerrado_permanente: "cerrado_permanente" }) as Record<string, SourceBusiness["businessStatus"]>)[stripAccents(v.toLowerCase())] ?? "desconocido"),
  id_externo: text(120).optional().default(""),
  marca: text(120).optional().default(""),
});

export interface ImportOptions {
  filename: string;
  sourceName: string;
  allowExport: boolean;
  authorizationConfirmed: boolean;
  maxRows: number;
  maxBytes: number;
}

export interface ImportResult {
  batchId: number;
  sourceId: string;
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  rows: { row: number; status: "valida" | "invalida" | "duplicada"; errors: string[]; businessId?: number }[];
}

export function slug(s: string) {
  return stripAccents(s.toLowerCase()).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "importacion";
}

export function importCsv(db: DB, content: string, o: ImportOptions): ImportResult {
  if (!o.authorizationConfirmed) throw new Error("Debes confirmar que tienes autorización para usar estos datos");
  if (Buffer.byteLength(content, "utf8") > o.maxBytes) throw new Error(`El archivo supera ${Math.round(o.maxBytes / 1000)} KB`);
  const table = parseCsv(content, { maxRows: o.maxRows, maxField: 600 });
  if (table.length < 2) throw new Error("El archivo no tiene filas de datos");
  const header = table[0].map((h) => stripAccents(h.trim().toLowerCase()).replace(/\s+/g, "_"));
  const missing = CSV_REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) throw new Error(`Faltan columnas obligatorias: ${missing.join(", ")}`);
  const unknown = header.filter((h) => h && !(CSV_COLUMNS as readonly string[]).includes(h));

  ensureBaseSources(db);
  const sourceId = `csv:${slug(o.sourceName)}`;
  ensureSource(db, {
    id: sourceId,
    kind: "csv",
    label: `CSV: ${o.sourceName.slice(0, 80)}`,
    persist: true,
    export: o.allowExport,
    note: `Importado por el usuario declarando autorización. Exportación ${o.allowExport ? "permitida" : "no permitida"}.`,
  });

  const result: ImportResult = { batchId: 0, sourceId, total: table.length - 1, valid: 0, invalid: 0, duplicates: 0, rows: [] };
  const seenRefs = new Set<string>();
  const tx = db.transaction(() => {
    const batch = db
      .prepare("INSERT INTO import_batches (source_id, filename, total_rows, valid_rows, invalid_rows, duplicate_rows, created_at) VALUES (?, ?, ?, 0, 0, 0, ?)")
      .run(sourceId, o.filename.slice(0, 200), result.total, nowIso());
    result.batchId = Number(batch.lastInsertRowid);
    const insRow = db.prepare("INSERT INTO import_rows (batch_id, row_number, status, errors, raw, business_id) VALUES (?, ?, ?, ?, ?, ?)");
    for (let i = 1; i < table.length; i++) {
      const cells = table[i];
      const obj: Record<string, string> = {};
      header.forEach((h, idx) => {
        if ((CSV_COLUMNS as readonly string[]).includes(h)) obj[h] = cells[idx] ?? "";
      });
      const raw = JSON.stringify(cells.slice(0, header.length).map((c) => c.slice(0, 300)));
      const errors: string[] = [];
      if (cells.length > header.length && cells.slice(header.length).some((c) => c.trim())) errors.push("la fila tiene más columnas que la cabecera");
      const parsed = Row.safeParse(obj);
      if (!parsed.success || errors.length) {
        if (!parsed.success) errors.push(...parsed.error.issues.map((x) => `${String(x.path[0] ?? "fila")}: ${x.message}`));
        insRow.run(result.batchId, i + 1, "invalida", JSON.stringify(errors), raw, null);
        result.invalid++;
        result.rows.push({ row: i + 1, status: "invalida", errors });
        continue;
      }
      const r = parsed.data;
      const ref = r.id_externo || crypto.createHash("sha256").update(`${nameKey(r.nombre)}|${addressKey(r.direccion)}|${r.codigo_postal}`).digest("hex").slice(0, 20);
      if (seenRefs.has(ref)) {
        insRow.run(result.batchId, i + 1, "duplicada", JSON.stringify(["duplicada dentro del archivo (mismo id_externo o mismo nombre y dirección)"]), raw, null);
        result.duplicates++;
        result.rows.push({ row: i + 1, status: "duplicada", errors: ["duplicada dentro del archivo"] });
        continue;
      }
      seenRefs.add(ref);
      const sb: SourceBusiness = {
        sourceRef: ref, name: r.nombre, sector: r.sector, address: r.direccion || null, locality: r.localidad || null,
        postalCode: r.codigo_postal || null, phone: r.telefono || null, email: r.correo || null, website: r.web || null,
        profileUrl: r.perfil || null, businessStatus: r.estado, brandKey: r.marca || null, fictitious: false,
      };
      const up = upsertBusiness(db, sourceId, sb);
      upsertSourceContacts(db, up.id, sourceId, sb);
      const status = up.mergedByIdentity ? "duplicada" : "valida";
      insRow.run(result.batchId, i + 1, status, JSON.stringify(up.mergedByIdentity ? ["coincide con un negocio ya importado: se actualizó"] : []), raw, up.id);
      if (status === "duplicada") result.duplicates++;
      else result.valid++;
      result.rows.push({ row: i + 1, status, errors: [], businessId: up.id });
    }
    db.prepare("UPDATE import_batches SET valid_rows = ?, invalid_rows = ?, duplicate_rows = ? WHERE id = ?").run(result.valid, result.invalid, result.duplicates, result.batchId);
  });
  tx();
  if (unknown.length) result.rows.unshift({ row: 1, status: "valida", errors: [`columnas ignoradas: ${unknown.join(", ")}`] });
  return result;
}
