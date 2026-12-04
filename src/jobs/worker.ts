import type { DB } from "@/server/db";
import { log, safeError } from "@/server/log";
import { ensureBaseSources } from "@/server/repo";
import { claimNext, finishJob, JobCancelled, recoverStale, type JobKind, type JobRow } from "./queue";
import { refreshSearchCompletion, runResolveJob, runSearchJob, type JobOutcome } from "./handlers";
import { runAuditJob } from "./auditJob";
import { refreshScanCompletion, runScanJob } from "@/scan/scanJob";
import { purgeExpiredEvidence } from "@/audit/persist";

const HANDLERS: Record<JobKind, (db: DB, job: JobRow) => Promise<JobOutcome>> = {
  search: (db, job) => ((JSON.parse(job.payload) as { scanId?: number }).scanId ? runScanJob(db, job) : runSearchJob(db, job)),
  resolve: runResolveJob,
  audit: runAuditJob,
};

/** Procesa un trabajo, si hay. Devuelve true si procesó alguno. */
export async function processOne(db: DB, kinds: JobKind[] = ["search", "resolve", "audit"]): Promise<boolean> {
  const job = claimNext(db, kinds);
  if (!job) return false;
  const t0 = Date.now();
  log("info", "job.inicio", { runId: job.run_id, jobId: job.id, kind: job.kind });
  let out: JobOutcome;
  try {
    out = await HANDLERS[job.kind](db, job);
  } catch (err) {
    out = err instanceof JobCancelled
      ? { status: "cancelado", result: { motivo: "Cancelado por el usuario" } }
      : { status: "fallido", result: null, error: safeError(err) };
  }
  finishJob(db, job.id, out.status, out.result, out.error);
  log(out.status === "fallido" ? "warn" : "info", "job.fin", { runId: job.run_id, jobId: job.id, kind: job.kind, status: out.status, ms: Date.now() - t0, error: out.error });
  const payload = JSON.parse(job.payload) as { searchId?: number; scanId?: number };
  if (payload.scanId && (job.kind === "search" || job.kind === "resolve")) {
    if (job.kind === "search" && out.status !== "completado") {
      db.prepare("UPDATE scans SET status = ?, status_reason = COALESCE(status_reason, ?), finished_at = ? WHERE id = ? AND status IN ('en_cola','en_curso')")
        .run(out.status === "cancelado" ? "cancelado" : "fallido", out.error ?? "Error", new Date().toISOString(), payload.scanId);
    } else refreshScanCompletion(db, payload.scanId);
  }
  if (payload.searchId && (job.kind === "search" || job.kind === "resolve")) {
    if (job.kind === "search" && out.status === "cancelado") {
      db.prepare("UPDATE searches SET status = 'cancelado', finished_at = ? WHERE id = ?").run(new Date().toISOString(), payload.searchId);
    } else if (job.kind === "search" && out.status === "fallido") {
      db.prepare("UPDATE searches SET status = 'fallido', status_reason = COALESCE(status_reason, ?), finished_at = ? WHERE id = ? AND status IN ('en_cola','en_curso')").run(out.error ?? "Error", new Date().toISOString(), payload.searchId);
    } else refreshSearchCompletion(db, payload.searchId);
  }
  return true;
}

/** Bucle del worker. Las búsquedas y resoluciones no esperan a las auditorías. */
export async function startWorker(db: DB, opts: { pollMs?: number; signal?: AbortSignal } = {}) {
  ensureBaseSources(db);
  const recovered = recoverStale(db, 0);
  if (recovered) log("info", "worker.recuperados", { trabajos: recovered });
  purgeExpiredEvidence(db);
  const pollMs = opts.pollMs ?? 700;
  let lastPurge = Date.now();
  const lane = async (kinds: JobKind[]) => {
    while (!opts.signal?.aborted) {
      const did = await processOne(db, kinds).catch((err) => {
        log("error", "worker.error", { error: safeError(err) });
        return false;
      });
      if (Date.now() - lastPurge > 3_600_000) {
        purgeExpiredEvidence(db);
        lastPurge = Date.now();
      }
      if (!did) await new Promise((r) => setTimeout(r, pollMs));
    }
  };
  // Dos carriles: rápido (búsqueda/resolución) y auditorías (una a la vez).
  // Las comprobaciones de web son independientes: tres carriles en paralelo para escanear rápido.
  await Promise.all([lane(["search"]), lane(["search", "resolve"]), lane(["resolve"]), lane(["resolve"]), lane(["resolve"]), lane(["audit"])]);
}
