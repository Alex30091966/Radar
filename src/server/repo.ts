import type { DB } from "./db";
import { nowIso } from "./db";
import type { SourceBusiness } from "@/providers/types";
import { addressKey, nameKey, normalizePhone, postalCodeFromAddress } from "@/domain/normalize";
import type { ContactKind, WebStatus } from "@/domain/labels";

/* ---------------------------------------------------------------- fuentes */

export interface SourceRow {
  id: string;
  kind: string;
  label: string;
  allow_persist: number;
  allow_export: number;
  terms_note: string | null;
}

export function ensureSource(db: DB, s: { id: string; kind: SourceRow["kind"]; label: string; persist: boolean; export: boolean; note?: string }) {
  db.prepare(
    `INSERT INTO sources (id, kind, label, allow_persist, allow_export, terms_note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET label = excluded.label, allow_persist = excluded.allow_persist,
       allow_export = excluded.allow_export, terms_note = excluded.terms_note`,
  ).run(s.id, s.kind, s.label, s.persist ? 1 : 0, s.export ? 1 : 0, s.note ?? null, nowIso());
}

export function getSource(db: DB, id: string): SourceRow | undefined {
  return db.prepare("SELECT * FROM sources WHERE id = ?").get(id) as SourceRow | undefined;
}

/** Fuente para contactos observados en la web oficial del negocio. */
export const WEB_SOURCE_ID = "web-oficial";
/** Fuente para datos introducidos a mano por el usuario. */
export const MANUAL_SOURCE_ID = "manual";

export function ensureBaseSources(db: DB) {
  ensureSource(db, {
    id: WEB_SOURCE_ID,
    kind: "web",
    label: "Web oficial del negocio (observado)",
    persist: true,
    export: true,
    note: "Canales comerciales publicados por el propio negocio en su web.",
  });
  ensureSource(db, { id: MANUAL_SOURCE_ID, kind: "manual", label: "Corrección manual", persist: true, export: true });
}

/* --------------------------------------------------------------- negocios */

export interface BusinessRow {
  id: number;
  source_id: string;
  source_ref: string;
  name: string;
  name_key: string;
  sector: string;
  address: string | null;
  locality: string | null;
  postal_code: string | null;
  postal_code_basis: "declarado" | "direccion" | "sin_confirmar";
  country: string;
  phone_raw: string | null;
  business_status: string;
  source_url: string | null;
  brand_key: string | null;
  is_fictitious: number;
  retrieved_at: string;
  created_at: string;
  updated_at: string;
}

/**
 * Inserta o actualiza un negocio con deduplicación:
 * 1) identificador estable de la fuente (source_id + source_ref);
 * 2) identidad comercial + ubicación (nombre normalizado + dirección + CP) dentro de
 *    la misma fuente. Sucursales con distinta dirección NO se fusionan aunque
 *    compartan nombre, dominio o centralita.
 * Devuelve { id, duplicateOf } cuando se fusionó por identidad.
 */
export function upsertBusiness(db: DB, sourceId: string, b: SourceBusiness): { id: number; created: boolean; mergedByIdentity: boolean } {
  const now = nowIso();
  const nk = nameKey(b.name);
  const declaredCp = b.postalCode && /^\d{5}$/.test(b.postalCode) ? b.postalCode : null;
  const addrCp = postalCodeFromAddress(b.address);
  const postal = declaredCp ?? addrCp;
  const basis = declaredCp ? "declarado" : addrCp ? "direccion" : "sin_confirmar";

  let existing = db.prepare("SELECT id FROM businesses WHERE source_id = ? AND source_ref = ?").get(sourceId, b.sourceRef) as
    | { id: number }
    | undefined;
  let mergedByIdentity = false;
  if (!existing && b.address) {
    const candidates = db
      .prepare("SELECT id, address, postal_code FROM businesses WHERE source_id = ? AND name_key = ?")
      .all(sourceId, nk) as { id: number; address: string | null; postal_code: string | null }[];
    const ak = addressKey(b.address);
    const hit = candidates.find((c) => addressKey(c.address) === ak && (c.postal_code ?? null) === (postal ?? null));
    if (hit) {
      existing = { id: hit.id };
      mergedByIdentity = true;
    }
  }

  if (existing) {
    db.prepare(
      `UPDATE businesses SET name = ?, name_key = ?, sector = ?, address = ?, locality = ?, postal_code = ?,
         postal_code_basis = ?, phone_raw = ?, business_status = ?, source_url = ?, brand_key = ?,
         is_fictitious = ?, retrieved_at = ?, updated_at = ? WHERE id = ?`,
    ).run(b.name, nk, b.sector, b.address, b.locality, postal, basis, b.phone, b.businessStatus, b.website, b.brandKey, b.fictitious ? 1 : 0, now, now, existing.id);
    return { id: existing.id, created: false, mergedByIdentity };
  }
  const info = db
    .prepare(
      `INSERT INTO businesses (source_id, source_ref, name, name_key, sector, address, locality, postal_code,
         postal_code_basis, country, phone_raw, business_status, source_url, brand_key, is_fictitious,
         retrieved_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ES', ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(sourceId, b.sourceRef, b.name, nk, b.sector, b.address, b.locality, postal, basis, b.phone, b.businessStatus, b.website, b.brandKey, b.fictitious ? 1 : 0, now, now, now);
  const id = Number(info.lastInsertRowid);
  db.prepare("INSERT OR IGNORE INTO business_reviews (business_id, updated_at) VALUES (?, ?)").run(id, now);
  return { id, created: true, mergedByIdentity: false };
}

/** Registra los contactos aportados por la fuente (teléfono, correo, perfil). */
export function upsertSourceContacts(db: DB, businessId: number, sourceId: string, b: SourceBusiness) {
  const src = getSource(db, sourceId);
  const allowExport = !!src?.allow_export;
  const label = src?.label ?? sourceId;
  if (b.phone) {
    const n = normalizePhone(b.phone);
    if (n) upsertContact(db, { businessId, kind: "telefono", raw: b.phone, normalized: n, sourceLabel: label, sourceUrl: null, origin: "importado", verification: "declarado_por_fuente", allowExport });
  }
  if (b.email) {
    upsertContact(db, { businessId, kind: "correo", raw: b.email, normalized: b.email.trim().toLowerCase(), sourceLabel: label, sourceUrl: null, origin: "importado", verification: "declarado_por_fuente", allowExport });
  }
  if (b.profileUrl) {
    upsertContact(db, { businessId, kind: "perfil", raw: b.profileUrl, normalized: b.profileUrl.trim(), sourceLabel: label, sourceUrl: null, origin: "importado", verification: "declarado_por_fuente", allowExport });
  }
}

export function getBusiness(db: DB, id: number) {
  return db
    .prepare(
      `SELECT b.*, s.label AS source_label, s.allow_export AS source_allow_export,
         r.review_status, r.notes, r.updated_at AS review_updated_at
       FROM businesses b JOIN sources s ON s.id = b.source_id
       LEFT JOIN business_reviews r ON r.business_id = b.id WHERE b.id = ?`,
    )
    .get(id) as (BusinessRow & { source_label: string; source_allow_export: number; review_status: string; notes: string; review_updated_at: string }) | undefined;
}

export function updateReview(db: DB, businessId: number, patch: { reviewStatus?: string; notes?: string }) {
  const now = nowIso();
  db.prepare("INSERT OR IGNORE INTO business_reviews (business_id, updated_at) VALUES (?, ?)").run(businessId, now);
  if (patch.reviewStatus !== undefined)
    db.prepare("UPDATE business_reviews SET review_status = ?, updated_at = ? WHERE business_id = ?").run(patch.reviewStatus, now, businessId);
  if (patch.notes !== undefined) db.prepare("UPDATE business_reviews SET notes = ?, updated_at = ? WHERE business_id = ?").run(patch.notes, now, businessId);
}

/* --------------------------------------------------------------- contactos */

export interface ContactInput {
  businessId: number;
  kind: ContactKind;
  raw: string;
  normalized: string;
  sourceLabel: string;
  sourceUrl: string | null;
  origin: "importado" | "observado" | "manual";
  verification: "verificado_en_web" | "declarado_por_fuente" | "manual" | "sin_verificar";
  allowExport: boolean;
}

/**
 * Inserta o refresca un contacto. Un contacto borrado por el usuario no se
 * resucita, y una corrección manual no se sobrescribe con datos automáticos.
 */
export function upsertContact(db: DB, c: ContactInput) {
  const existing = db
    .prepare("SELECT id, origin, deleted_at FROM contacts WHERE business_id = ? AND kind = ? AND value_normalized = ?")
    .get(c.businessId, c.kind, c.normalized) as { id: number; origin: string; deleted_at: string | null } | undefined;
  const now = nowIso();
  if (existing) {
    if (existing.deleted_at) return existing.id;
    if (existing.origin === "manual" && c.origin !== "manual") return existing.id;
    // Si se ve en la web oficial, se sube el nivel de verificación.
    db.prepare(
      `UPDATE contacts SET value_raw = ?, source_label = ?, source_url = ?, origin = ?, verification = ?,
         allow_export = ?, retrieved_at = ? WHERE id = ?`,
    ).run(c.raw, c.sourceLabel, c.sourceUrl, c.origin, c.verification, c.allowExport ? 1 : 0, now, existing.id);
    return existing.id;
  }
  const info = db
    .prepare(
      `INSERT INTO contacts (business_id, kind, value_raw, value_normalized, source_label, source_url, origin,
         verification, allow_persist, allow_export, retrieved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(c.businessId, c.kind, c.raw, c.normalized, c.sourceLabel, c.sourceUrl, c.origin, c.verification, c.allowExport ? 1 : 0, now);
  return Number(info.lastInsertRowid);
}

export interface ContactRow {
  id: number;
  business_id: number;
  kind: ContactKind;
  value_raw: string;
  value_normalized: string;
  source_label: string;
  source_url: string | null;
  origin: string;
  verification: string;
  allow_export: number;
  retrieved_at: string;
  deleted_at: string | null;
}

export function listContacts(db: DB, businessId: number): ContactRow[] {
  return db
    .prepare("SELECT * FROM contacts WHERE business_id = ? AND deleted_at IS NULL ORDER BY kind, id")
    .all(businessId) as ContactRow[];
}

export function softDeleteContact(db: DB, businessId: number, contactId: number): boolean {
  const r = db.prepare("UPDATE contacts SET deleted_at = ? WHERE id = ? AND business_id = ? AND deleted_at IS NULL").run(nowIso(), contactId, businessId);
  return r.changes > 0;
}

export function correctContact(db: DB, businessId: number, contactId: number, raw: string, normalized: string): boolean {
  const old = db.prepare("SELECT * FROM contacts WHERE id = ? AND business_id = ? AND deleted_at IS NULL").get(contactId, businessId) as ContactRow | undefined;
  if (!old) return false;
  db.transaction(() => {
    // El dato original queda marcado como borrado y se crea la corrección manual.
    db.prepare("UPDATE contacts SET deleted_at = ? WHERE id = ?").run(nowIso(), contactId);
    upsertContact(db, { businessId, kind: old.kind, raw, normalized, sourceLabel: `Corrección manual (antes: ${old.source_label})`, sourceUrl: null, origin: "manual", verification: "manual", allowExport: true });
  })();
  return true;
}

/* ------------------------------------------------------- resolución web */

export interface ResolutionRow {
  business_id: number;
  status: WebStatus;
  official_url: string | null;
  location_url: string | null;
  reason: string;
  sources_consulted: string;
  last_error: string | null;
  checked_at: string;
}

export function saveResolution(db: DB, r: Omit<ResolutionRow, "checked_at" | "sources_consulted"> & { sources: unknown[] }) {
  db.prepare(
    `INSERT INTO web_resolutions (business_id, status, official_url, location_url, reason, sources_consulted, last_error, checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(business_id) DO UPDATE SET status = excluded.status, official_url = excluded.official_url,
       location_url = excluded.location_url, reason = excluded.reason, sources_consulted = excluded.sources_consulted,
       last_error = excluded.last_error, checked_at = excluded.checked_at`,
  ).run(r.business_id, r.status, r.official_url, r.location_url, r.reason, JSON.stringify(r.sources), r.last_error, nowIso());
}

export function getResolution(db: DB, businessId: number): ResolutionRow | undefined {
  return db.prepare("SELECT * FROM web_resolutions WHERE business_id = ?").get(businessId) as ResolutionRow | undefined;
}

export interface CandidateRow {
  id: number;
  business_id: number;
  url: string;
  origin: "fuente" | "buscador" | "manual";
  url_kind: string;
  signals: string;
  score: number;
  decision: "aceptado" | "descartado" | "dudoso";
  decision_reason: string;
  decided_by: "automatico" | "manual";
  checked_at: string;
}

export function listCandidates(db: DB, businessId: number): CandidateRow[] {
  return db.prepare("SELECT * FROM web_candidates WHERE business_id = ? ORDER BY score DESC, id").all(businessId) as CandidateRow[];
}

/** Guarda un candidato automático sin pisar una decisión manual previa. */
export function saveCandidate(
  db: DB,
  c: Omit<CandidateRow, "id" | "checked_at" | "signals"> & { signals: unknown[] },
) {
  const existing = db.prepare("SELECT id, decided_by FROM web_candidates WHERE business_id = ? AND url = ?").get(c.business_id, c.url) as
    | { id: number; decided_by: string }
    | undefined;
  const now = nowIso();
  if (existing) {
    if (existing.decided_by === "manual" && c.decided_by !== "manual") {
      db.prepare("UPDATE web_candidates SET signals = ?, score = ?, checked_at = ? WHERE id = ?").run(JSON.stringify(c.signals), c.score, now, existing.id);
      return existing.id;
    }
    db.prepare(
      "UPDATE web_candidates SET origin = ?, url_kind = ?, signals = ?, score = ?, decision = ?, decision_reason = ?, decided_by = ?, checked_at = ? WHERE id = ?",
    ).run(c.origin, c.url_kind, JSON.stringify(c.signals), c.score, c.decision, c.decision_reason, c.decided_by, now, existing.id);
    return existing.id;
  }
  const info = db
    .prepare(
      `INSERT INTO web_candidates (business_id, url, origin, url_kind, signals, score, decision, decision_reason, decided_by, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(c.business_id, c.url, c.origin, c.url_kind, JSON.stringify(c.signals), c.score, c.decision, c.decision_reason, c.decided_by, now);
  return Number(info.lastInsertRowid);
}

/** Decisión manual del usuario sobre un candidato (confirmar o descartar). */
export function decideCandidateManually(db: DB, businessId: number, url: string, accept: boolean, note: string) {
  const prev = db.prepare("SELECT decision, decided_by FROM web_candidates WHERE business_id = ? AND url = ?").get(businessId, url) as
    | { decision: string; decided_by: string }
    | undefined;
  const reason = `${accept ? "Confirmado" : "Descartado"} manualmente${note ? `: ${note}` : ""}${prev ? ` (antes: ${prev.decision}, ${prev.decided_by})` : ""}`;
  db.transaction(() => {
    if (accept) {
      // Solo una web oficial aceptada por negocio: las demás aceptadas pasan a dudosas.
      db.prepare("UPDATE web_candidates SET decision = 'dudoso', decision_reason = decision_reason || ' · sustituido por decisión manual' WHERE business_id = ? AND decision = 'aceptado' AND url <> ?").run(businessId, url);
    }
    saveCandidate(db, {
      business_id: businessId,
      url,
      origin: prev ? ((db.prepare("SELECT origin FROM web_candidates WHERE business_id = ? AND url = ?").get(businessId, url) as { origin: CandidateRow["origin"] }).origin) : "manual",
      url_kind: "web",
      signals: [],
      score: 0,
      decision: accept ? "aceptado" : "descartado",
      decision_reason: reason,
      decided_by: "manual",
    });
  })();
}

/* ------------------------------------------------------------- búsquedas */

export function createSearch(db: DB, s: { postalCode: string; sector: string; sourceId: string; mode: "demo" | "real"; limit: number; batchId?: number | null }) {
  const info = db
    .prepare(
      "INSERT INTO searches (country, postal_code, sector, source_id, mode, result_limit, status, created_at, batch_id) VALUES ('ES', ?, ?, ?, ?, ?, 'en_cola', ?, ?)",
    )
    .run(s.postalCode, s.sector, s.sourceId, s.mode, s.limit, nowIso(), s.batchId ?? null);
  return Number(info.lastInsertRowid);
}

export interface SearchRow {
  id: number;
  country: string;
  postal_code: string;
  sector: string;
  source_id: string;
  mode: string;
  result_limit: number;
  status: string;
  status_reason: string | null;
  job_id: number | null;
  created_at: string;
  finished_at: string | null;
}

export function getSearch(db: DB, id: number): SearchRow | undefined {
  return db.prepare("SELECT * FROM searches WHERE id = ?").get(id) as SearchRow | undefined;
}

export function listRecentSearches(db: DB, limit = 10): SearchRow[] {
  return db.prepare("SELECT * FROM searches ORDER BY id DESC LIMIT ?").all(limit) as SearchRow[];
}

export function setSearchStatus(db: DB, id: number, status: string, reason: string | null, finished = false) {
  db.prepare("UPDATE searches SET status = ?, status_reason = ?, finished_at = CASE WHEN ? THEN ? ELSE finished_at END WHERE id = ?").run(
    status,
    reason,
    finished ? 1 : 0,
    nowIso(),
    id,
  );
}

export function addSearchResult(db: DB, searchId: number, businessId: number, match: "exacta" | "por_verificar", reason: string, position: number) {
  db.prepare(
    "INSERT OR REPLACE INTO search_results (search_id, business_id, location_match, match_reason, position) VALUES (?, ?, ?, ?, ?)",
  ).run(searchId, businessId, match, reason, position);
}

/* --------------------------------------------------------------- hallazgos */

export interface FindingRow {
  id: number;
  business_id: number;
  audit_run_id: number;
  fingerprint: string;
  rule_id: string;
  rule_version: string;
  category: string;
  title: string;
  status: string;
  url: string;
  observed_at: string;
  device: string | null;
  explanation: string;
  evidence: string;
  repro_steps: string;
  limitations: string;
  reproducible: number;
}

/** Hallazgos de la última auditoría terminada del negocio, con la decisión del revisor aplicada. */
export function latestFindings(db: DB, businessId: number) {
  const run = latestFinishedRun(db, businessId);
  if (!run) return { run: undefined, findings: [] as (FindingRow & { review_decision: string | null; review_note: string | null })[] };
  const findings = db
    .prepare(
      `SELECT f.*, fr.decision AS review_decision, fr.note AS review_note FROM findings f
       LEFT JOIN finding_reviews fr ON fr.business_id = f.business_id AND fr.fingerprint = f.fingerprint
       WHERE f.audit_run_id = ? ORDER BY f.category, f.id`,
    )
    .all(run.id) as (FindingRow & { review_decision: string | null; review_note: string | null })[];
  return { run, findings };
}

export interface AuditRunRow {
  id: number;
  business_id: number;
  job_id: number | null;
  target_url: string;
  status: string;
  mode: string;
  rules_version: string;
  environment: string;
  pages: string;
  scenarios: string;
  observations: string;
  limitations: string;
  started_at: string;
  finished_at: string | null;
}

export function latestFinishedRun(db: DB, businessId: number): AuditRunRow | undefined {
  return db
    .prepare("SELECT * FROM audit_runs WHERE business_id = ? AND status <> 'en_curso' ORDER BY id DESC LIMIT 1")
    .get(businessId) as AuditRunRow | undefined;
}

export function listRuns(db: DB, businessId: number): AuditRunRow[] {
  return db.prepare("SELECT * FROM audit_runs WHERE business_id = ? ORDER BY id DESC LIMIT 20").all(businessId) as AuditRunRow[];
}

export function reviewFinding(db: DB, businessId: number, fingerprint: string, decision: "pendiente" | "confirmado" | "descartado", note: string) {
  db.prepare(
    `INSERT INTO finding_reviews (business_id, fingerprint, decision, note, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(business_id, fingerprint) DO UPDATE SET decision = excluded.decision, note = excluded.note, updated_at = excluded.updated_at`,
  ).run(businessId, fingerprint, decision, note, nowIso());
}

/* ------------------------------------------------------ consumo y lotes */

const month = () => nowIso().slice(0, 7);

export function addApiUsage(db: DB, sourceId: string, n = 1) {
  db.prepare(
    "INSERT INTO api_usage (month, source_id, requests) VALUES (?, ?, ?) ON CONFLICT(month, source_id) DO UPDATE SET requests = requests + excluded.requests",
  ).run(month(), sourceId, n);
}

export function apiUsageThisMonth(db: DB, sourceId: string): number {
  const r = db.prepare("SELECT requests FROM api_usage WHERE month = ? AND source_id = ?").get(month(), sourceId) as { requests: number } | undefined;
  return r?.requests ?? 0;
}

export interface BatchRow { id: number; sector: string; source_id: string; total: number; invalid_codes: string; created_at: string }

export function createBatch(db: DB, b: { sector: string; sourceId: string; total: number; invalid: string[] }): number {
  return Number(
    db.prepare("INSERT INTO search_batches (sector, source_id, total, invalid_codes, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(b.sector, b.sourceId, b.total, JSON.stringify(b.invalid), nowIso()).lastInsertRowid,
  );
}

export function getBatch(db: DB, id: number): BatchRow | undefined {
  return db.prepare("SELECT * FROM search_batches WHERE id = ?").get(id) as BatchRow | undefined;
}

export function listBatchSearches(db: DB, batchId: number) {
  return db
    .prepare(
      `SELECT s.id, s.postal_code, s.status, s.status_reason,
         (SELECT COUNT(*) FROM search_results r WHERE r.search_id = s.id) AS found,
         (SELECT COUNT(*) FROM search_results r JOIN web_resolutions w ON w.business_id = r.business_id
            WHERE r.search_id = s.id AND w.status = 'encontrada') AS with_web,
         (SELECT COUNT(*) FROM search_results r JOIN web_resolutions w ON w.business_id = r.business_id
            WHERE r.search_id = s.id AND w.status = 'sin_web') AS without_web
       FROM searches s WHERE s.batch_id = ? ORDER BY s.postal_code`,
    )
    .all(batchId) as { id: number; postal_code: string; status: string; status_reason: string | null; found: number; with_web: number; without_web: number }[];
}

export function listRecentBatches(db: DB, limit = 5): BatchRow[] {
  return db.prepare("SELECT * FROM search_batches ORDER BY id DESC LIMIT ?").all(limit) as BatchRow[];
}
