import type { DB } from "./db";
import { getConfig } from "./config";
import {
  createBatch,
  createSearch,
  getBusiness,
  getResolution,
  getSearch,
  latestFindings,
  listCandidates,
  listContacts,
  listRuns,
  type FindingRow,
} from "./repo";
import { activeJobFor, enqueue, getJob } from "@/jobs/queue";
import { computePriority, FINDING_SEVERITY } from "@/domain/priority";
import { visitPolicy } from "@/jobs/visitPolicy";
import { getProvider } from "@/providers/registry";

/** Crea una búsqueda. Doble clic o recarga devuelven la búsqueda en curso. */
export function startSearch(db: DB, q: { postalCode: string; sector: string; source: string; batchId?: number }) {
  const c = getConfig();
  if (!getProvider(db, q.source)) return { error: "La fuente seleccionada no está disponible en este modo." as const };
  const key = `search:${q.source}:${q.postalCode}:${q.sector}`;
  const active = activeJobFor(db, key);
  if (active) return { searchId: (JSON.parse(active.payload) as { searchId: number }).searchId, reused: true };
  const searchId = createSearch(db, { postalCode: q.postalCode, sector: q.sector, sourceId: q.source, mode: c.APP_MODE, limit: c.searchLimit, batchId: q.batchId });
  const { job, created } = enqueue(db, "search", key, { searchId });
  if (!created) {
    // Otra petición simultánea ganó: se descarta la búsqueda recién creada.
    db.prepare("DELETE FROM searches WHERE id = ?").run(searchId);
    return { searchId: (JSON.parse(job.payload) as { searchId: number }).searchId, reused: true };
  }
  db.prepare("UPDATE searches SET job_id = ? WHERE id = ?").run(job.id, searchId);
  return { searchId, reused: false };
}

/** Lote: muchos códigos postales de una vez. Cada CP es una búsqueda normal en la cola. */
export function startBatch(db: DB, q: { postalCodes: string[]; invalid: string[]; sector: string; source: string }) {
  if (!getProvider(db, q.source)) return { error: "La fuente seleccionada no está disponible en este modo." as const };
  const batchId = createBatch(db, { sector: q.sector, sourceId: q.source, total: q.postalCodes.length, invalid: q.invalid });
  for (const cp of q.postalCodes) {
    const r = startSearch(db, { postalCode: cp, sector: q.sector, source: q.source, batchId });
    if ("searchId" in r && r.reused) db.prepare("UPDATE searches SET batch_id = COALESCE(batch_id, ?) WHERE id = ?").run(batchId, r.searchId);
  }
  return { batchId };
}

type Finding = FindingRow & { review_decision: string | null; review_note: string | null };

function effectiveStatus(f: Finding) {
  return f.review_decision === "descartado" ? "descartado" : f.status;
}

export function businessSummary(db: DB, businessId: number) {
  const res = getResolution(db, businessId);
  const contacts = listContacts(db, businessId);
  const { run, findings } = latestFindings(db, businessId);
  const active = findings.filter((f) => ["observado", "posible_incidencia", "revision_manual"].includes(effectiveStatus(f)));
  const reproducible = active.filter((f) => effectiveStatus(f) !== "revision_manual" && f.reproducible);
  const main = [...active].sort((a, b) => (FINDING_SEVERITY[effectiveStatus(b)] ?? 0) - (FINDING_SEVERITY[effectiveStatus(a)] ?? 0))[0];
  const confirmed = contacts.filter((c) => c.kind !== "perfil" && c.verification !== "sin_verificar");
  const auditJob = activeJobFor(db, `audit:${businessId}`);
  const resolveJob = activeJobFor(db, `resolve:${businessId}`);
  const lastCheck = [res?.checked_at, run?.finished_at].filter(Boolean).sort().pop() ?? null;
  return {
    webStatus: res?.status ?? "pendiente",
    officialUrl: res?.official_url ?? null,
    contacts: {
      telefono: contacts.some((c) => c.kind === "telefono"),
      correo: contacts.some((c) => c.kind === "correo"),
      formulario: contacts.some((c) => c.kind === "formulario"),
      perfil: contacts.some((c) => c.kind === "perfil"),
    },
    mainFinding: main ? { title: main.title, status: effectiveStatus(main), category: main.category } : null,
    findingCategories: [...new Set(active.map((f) => f.category))],
    auditStatus: auditJob ? auditJob.status : run?.status ?? null,
    working: !!(auditJob || resolveJob),
    progress: auditJob?.progress || resolveJob?.progress || null,
    lastCheck,
    priority: computePriority({ webStatus: res?.status ?? null, hasConfirmedContact: confirmed.length > 0, reproducibleFindings: reproducible.length }),
  };
}

export function searchView(db: DB, searchId: number) {
  const s = getSearch(db, searchId);
  if (!s) return null;
  const job = s.job_id ? getJob(db, s.job_id) : undefined;
  const rows = db
    .prepare(
      `SELECT sr.location_match, sr.match_reason, sr.position, b.id, b.name, b.sector, b.address, b.locality, b.postal_code,
         b.is_fictitious, COALESCE(r.review_status, 'pendiente') AS review_status
       FROM search_results sr JOIN businesses b ON b.id = sr.business_id
       LEFT JOIN business_reviews r ON r.business_id = b.id
       WHERE sr.search_id = ? ORDER BY sr.position`,
    )
    .all(searchId) as {
    location_match: "exacta" | "por_verificar"; match_reason: string; position: number; id: number; name: string; sector: string;
    address: string | null; locality: string | null; postal_code: string | null; is_fictitious: number; review_status: string;
  }[];
  return {
    search: s,
    progress: job?.progress ?? null,
    results: rows.map((r) => ({ ...r, ...businessSummary(db, r.id) })),
  };
}

export function businessDetail(db: DB, id: number) {
  const b = getBusiness(db, id);
  if (!b) return null;
  const res = getResolution(db, id);
  const { run, findings } = latestFindings(db, id);
  const evidence = run
    ? (db.prepare("SELECT id, label, finding_fingerprint, created_at, expires_at FROM evidence_files WHERE audit_run_id = ?").all(run.id) as {
        id: string; label: string; finding_fingerprint: string | null; created_at: string; expires_at: string;
      }[])
    : [];
  const jobs = db
    .prepare("SELECT id, kind, status, progress, error, created_at, started_at, finished_at FROM jobs WHERE dedupe_key IN (?, ?) ORDER BY id DESC LIMIT 20")
    .all(`resolve:${id}`, `audit:${id}`) as { id: number; kind: string; status: string; progress: string; error: string | null; created_at: string; started_at: string | null; finished_at: string | null }[];
  const vp = visitPolicy();
  return {
    business: b,
    resolution: res ? { ...res, sources_consulted: JSON.parse(res.sources_consulted) as { fuente: string; resultado: string; fecha: string }[] } : null,
    candidates: listCandidates(db, id).map((c) => ({ ...c, signals: JSON.parse(c.signals) as { tipo: string; detalle: string; peso: number }[] })),
    contacts: listContacts(db, id),
    run: run
      ? {
          ...run,
          environment: JSON.parse(run.environment),
          pages: JSON.parse(run.pages),
          scenarios: JSON.parse(run.scenarios),
          observations: JSON.parse(run.observations),
          limitations: JSON.parse(run.limitations) as string[],
        }
      : null,
    findings: findings.map((f) => ({ ...f, evidence: JSON.parse(f.evidence), repro_steps: JSON.parse(f.repro_steps) as string[], effective_status: effectiveStatus(f) })),
    evidence,
    runs: listRuns(db, id).map((r) => ({ id: r.id, status: r.status, started_at: r.started_at, finished_at: r.finished_at, target_url: r.target_url })),
    jobs,
    summary: businessSummary(db, id),
    audits: vp.enabled ? { enabled: true as const, label: vp.label } : { enabled: false as const, reason: vp.reason },
  };
}

/** «Volver a comprobar»: resolución + auditoría, sin duplicar trabajos activos. */
export function recheckBusiness(db: DB, id: number) {
  const active = activeJobFor(db, `resolve:${id}`) ?? activeJobFor(db, `audit:${id}`);
  if (active) return { job: active, reused: true };
  const { job, created } = enqueue(db, "resolve", `resolve:${id}`, { businessId: id, audit: true });
  return { job, reused: !created };
}
