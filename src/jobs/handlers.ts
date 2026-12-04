import type { DB } from "@/server/db";
import { getConfig } from "@/server/config";
import { log, safeError } from "@/server/log";
import { getProvider, getWebSearch } from "@/providers/registry";
import { demoProvider } from "@/providers/demo";
import type { SearchQuery, SourceBusiness } from "@/providers/types";
import {
  addSearchResult,
  decideCandidateManually,
  ensureBaseSources,
  ensureSource,
  getResolution,
  getSearch,
  setSearchStatus,
  upsertBusiness,
  upsertSourceContacts,
} from "@/server/repo";
import { resolveBusinessWeb } from "@/resolver/resolveWeb";
import { fetchViaGate } from "@/net/fetchViaGate";
import { enqueue, isCancelRequested, JobCancelled, setProgress, type JobRow } from "./queue";
import { resolutionPolicy, visitPolicy } from "./visitPolicy";
import type { SectorId } from "@/domain/labels";

export interface JobOutcome {
  status: "completado" | "parcial" | "fallido" | "cancelado";
  result: unknown;
  error?: string;
}

/* ------------------------------------------------------------- búsqueda */

export async function runSearchJob(db: DB, job: JobRow): Promise<JobOutcome> {
  const { searchId } = JSON.parse(job.payload) as { searchId: number };
  const search = getSearch(db, searchId);
  if (!search) return { status: "fallido", result: null, error: "Búsqueda no encontrada" };
  setSearchStatus(db, searchId, "en_curso", null);
  ensureBaseSources(db);
  const provider = getProvider(db, search.source_id);
  if (!provider) {
    setSearchStatus(db, searchId, "fallido", "La fuente seleccionada no está disponible en este modo", true);
    return { status: "fallido", result: null, error: "Fuente no disponible" };
  }
  if (provider.id === "osm" || provider.id === "google") ensureSource(db, { id: provider.id, kind: "provider", label: provider.label, persist: provider.permissions.persist, export: provider.permissions.export, note: provider.permissions.note });
  if (provider.id === "demo") ensureSource(db, { id: "demo", kind: "demo", label: demoProvider.label, persist: true, export: true, note: demoProvider.permissions.note });

  const q: SearchQuery = { country: "ES", postalCode: search.postal_code, sector: search.sector as SectorId, limit: search.result_limit };
  setProgress(db, job.id, "Consultando la fuente");
  let outcome;
  try {
    outcome = await provider.search(q);
  } catch (err) {
    log("error", "busqueda.proveedor", { runId: job.run_id, error: safeError(err) });
    setSearchStatus(db, searchId, "fallido", "Error del proveedor de negocios", true);
    return { status: "fallido", result: null, error: "Error del proveedor" };
  }
  if (outcome.kind === "ambito_no_confirmado") {
    setSearchStatus(db, searchId, "ambito_no_confirmado", outcome.reason, true);
    return { status: "completado", result: { encontrados: 0 } };
  }
  if (outcome.kind === "no_disponible") {
    setSearchStatus(db, searchId, "fallido", `Proveedor no disponible: ${outcome.reason}`, true);
    return { status: "fallido", result: null, error: outcome.reason };
  }

  let position = 0;
  let closed = 0;
  const ids: number[] = [];
  for (const b of outcome.businesses as (SourceBusiness & { sourceId?: string })[]) {
    if (isCancelRequested(db, job.id)) throw new JobCancelled();
    const sourceId = b.sourceId ?? provider.id;
    const { id, created } = db.transaction(() => {
      const r = upsertBusiness(db, sourceId, b);
      upsertSourceContacts(db, r.id, sourceId, b);
      return r;
    })();
    // Caso demo: atribución manual previa de una web que luego cae.
    if (created && sourceId === "demo" && b.sourceRef === "demo-010" && b.website) {
      decideCandidateManually(db, id, b.website, true, "Atribución manual previa incluida en la demo");
    }
    if (b.businessStatus === "cerrado_permanente") {
      closed++;
      continue; // fuera del listado principal; el registro y su procedencia se conservan
    }
    const exact = b.postalCode === q.postalCode;
    addSearchResult(
      db, searchId, id, exact ? "exacta" : "por_verificar",
      exact ? `La fuente declara el código postal ${q.postalCode}` : "La fuente lo asocia a la zona, pero no declara ni se pudo verificar el código postal",
      position++,
    );
    ids.push(id);
  }

  // Resolución de web de cada negocio (trabajos independientes, deduplicados).
  for (const id of ids) enqueue(db, "resolve", `resolve:${id}`, { businessId: id, searchId, audit: true });

  const reasons: string[] = [];
  if (closed) reasons.push(`${closed} negocio(s) cerrado(s) permanentemente excluido(s) del listado`);
  if (outcome.partialReason) reasons.push(outcome.partialReason);
  setSearchStatus(db, searchId, "en_curso", reasons.join(" · ") || null);
  setProgress(db, job.id, `${ids.length} negocio(s) encontrados; comprobando webs`);
  return { status: "completado", result: { encontrados: ids.length, excluidos: closed } };
}

/** Cierra la búsqueda cuando ya no quedan trabajos de resolución pendientes. */
export function refreshSearchCompletion(db: DB, searchId: number) {
  const s = getSearch(db, searchId);
  if (!s || s.status !== "en_curso") return;
  const searchJobActive = db
    .prepare("SELECT 1 FROM jobs WHERE kind = 'search' AND json_extract(payload, '$.searchId') = ? AND status IN ('en_cola','en_curso')")
    .get(searchId);
  if (searchJobActive) return;
  const ids = (db.prepare("SELECT business_id FROM search_results WHERE search_id = ?").all(searchId) as { business_id: number }[]).map((r) => r.business_id);
  const pending = ids.some((id) => db.prepare("SELECT 1 FROM jobs WHERE dedupe_key = ? AND status IN ('en_cola','en_curso')").get(`resolve:${id}`));
  if (pending) return;
  const incomplete = ids.filter((id) => getResolution(db, id)?.status === "incompleta").length;
  if (incomplete > 0) {
    const reason = [s.status_reason, `${incomplete} negocio(s) con búsqueda de web incompleta`].filter(Boolean).join(" · ");
    setSearchStatus(db, searchId, "parcial", reason, true);
  } else setSearchStatus(db, searchId, "completado", s.status_reason, true);
}

/* ------------------------------------------------------------ resolución */

export async function runResolveJob(db: DB, job: JobRow): Promise<JobOutcome> {
  const { businessId, searchId, audit, scanId } = JSON.parse(job.payload) as { businessId: number; searchId?: number; audit?: boolean; scanId?: number };
  const c = getConfig();
  const vp = visitPolicy();
  const rp = resolutionPolicy();
  {
    const res = await resolveBusinessWeb(
      {
        db,
        webSearch: getWebSearch(),
        fetcher: rp.enabled
          ? (url) => fetchViaGate(url, { gateUrl: rp.gateUrl, mode: rp.mode, timeoutMs: Math.min(c.AUDIT_NAV_TIMEOUT_MS, 10_000), maxBytes: 2_000_000 })
          : null,
        fetchDisabledReason: rp.enabled ? undefined : rp.reason,
        presence: scanId != null,
      },
      businessId,
    );
    if (audit && res.status === "encontrada" && res.officialUrl && vp.enabled) {
      enqueue(db, "audit", `audit:${businessId}`, { businessId, url: res.officialUrl });
    }
    void searchId; // el worker cierra la búsqueda al terminar este trabajo
    return { status: res.status === "incompleta" ? "parcial" : "completado", result: res };
  }
}
