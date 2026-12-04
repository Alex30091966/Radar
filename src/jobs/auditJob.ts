import path from "node:path";
import type { DB } from "@/server/db";
import { getConfig } from "@/server/config";
import { runAudit } from "@/audit/runner";
import { evidenceRoot, saveRun, startRun } from "@/audit/persist";
import { isCancelRequested, setProgress, type JobRow } from "./queue";
import { visitPolicy } from "./visitPolicy";
import type { JobOutcome } from "./handlers";

export async function runAuditJob(db: DB, job: JobRow): Promise<JobOutcome> {
  const { businessId, url } = JSON.parse(job.payload) as { businessId: number; url: string };
  const vp = visitPolicy();
  if (!vp.enabled) return { status: "fallido", result: null, error: vp.reason };
  const c = getConfig();
  const runId = startRun(db, businessId, job.id, url, vp.mode);
  const report = await runAudit({
    url,
    mode: vp.mode,
    gateUrl: vp.gateUrl,
    evidenceDir: path.join(evidenceRoot(), String(runId)),
    allowNoSandbox: c.AUDIT_ALLOW_NO_SANDBOX_FOR_FIXTURES,
    limits: {
      navTimeoutMs: c.AUDIT_NAV_TIMEOUT_MS,
      observeMs: c.AUDIT_OBSERVE_MS,
      maxPages: c.AUDIT_MAX_PAGES,
      maxRequests: c.AUDIT_MAX_REQUESTS,
      maxBytes: c.AUDIT_MAX_BYTES,
      jobTimeoutMs: c.AUDIT_JOB_TIMEOUT_MS,
    },
    isCancelled: () => isCancelRequested(db, job.id),
    onProgress: (m) => setProgress(db, job.id, m),
  });
  saveRun(db, runId, businessId, report);
  return {
    status: report.status,
    result: { runId, hallazgos: report.findings.length, estado: report.status },
    error: report.status === "fallido" ? report.limitations.join(" ") || "Portada inaccesible" : undefined,
  };
}
