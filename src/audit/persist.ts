import fs from "node:fs";
import path from "node:path";
import type { DB } from "@/server/db";
import { nowIso } from "@/server/db";
import { getConfig } from "@/server/config";
import { getResolution, saveResolution, type FindingRow } from "@/server/repo";
import type { AuditReport } from "./runner";
import { RULES_VERSION } from "./rules";

export function evidenceRoot() {
  return path.join(getConfig().dataDir, "evidence");
}

export function startRun(db: DB, businessId: number, jobId: number | null, url: string, mode: string): number {
  const info = db
    .prepare(
      "INSERT INTO audit_runs (business_id, job_id, target_url, status, mode, rules_version, environment, started_at) VALUES (?, ?, ?, 'en_curso', ?, ?, '{}', ?)",
    )
    .run(businessId, jobId, url, mode, RULES_VERSION, nowIso());
  return Number(info.lastInsertRowid);
}

/**
 * Guarda el resultado de una ejecución. El histórico se conserva: cada ejecución
 * tiene sus propios hallazgos. Si un hallazgo de la ejecución anterior ya no se
 * observa y la comprobación correspondiente se completó, se registra como «Resuelto».
 * Las notas y decisiones del revisor viven aparte (finding_reviews) y no se tocan.
 */
export function saveRun(db: DB, runId: number, businessId: number, report: AuditReport) {
  const now = nowIso();
  const retentionDays = getConfig().EVIDENCE_RETENTION_DAYS;
  const expires = new Date(Date.now() + retentionDays * 86_400_000).toISOString();
  const prev = db
    .prepare("SELECT id FROM audit_runs WHERE business_id = ? AND id < ? AND status IN ('completado','parcial') ORDER BY id DESC LIMIT 1")
    .get(businessId, runId) as { id: number } | undefined;

  db.transaction(() => {
    db.prepare(
      "UPDATE audit_runs SET status = ?, environment = ?, pages = ?, scenarios = ?, observations = ?, limitations = ?, finished_at = ? WHERE id = ?",
    ).run(
      report.status,
      JSON.stringify(report.environment),
      JSON.stringify(report.pages),
      JSON.stringify(report.scenarios),
      JSON.stringify(report.observations),
      JSON.stringify(report.limitations),
      now,
      runId,
    );
    const evidenceByHint = new Map<string, string[]>();
    for (const e of report.evidence) {
      db.prepare(
        "INSERT INTO evidence_files (id, audit_run_id, finding_fingerprint, kind, label, rel_path, bytes, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(e.id, runId, null, e.kind, e.label, path.join(String(runId), e.relPath), e.bytes, now, expires);
      if (e.fingerprintHint) evidenceByHint.set(e.fingerprintHint, [...(evidenceByHint.get(e.fingerprintHint) ?? []), e.id]);
    }
    const seen = new Set<string>();
    for (const f of report.findings) {
      if (seen.has(f.fingerprint)) continue;
      seen.add(f.fingerprint);
      db.prepare(
        `INSERT INTO findings (business_id, audit_run_id, fingerprint, rule_id, rule_version, category, title, status, url, observed_at,
           device, explanation, evidence, repro_steps, limitations, reproducible)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      ).run(
        businessId, runId, f.fingerprint, f.rule.id, f.rule.version, f.rule.category, f.title ?? f.rule.title, f.status ?? f.rule.defaultStatus,
        f.url, now, f.device, f.rule.explanation,
        JSON.stringify({ ...f.evidence, capturas: f.evidenceIds ?? [] }),
        JSON.stringify(f.steps),
        [f.rule.limitations, f.extraLimitations].filter(Boolean).join(" "),
      );
      for (const id of f.evidenceIds ?? []) db.prepare("UPDATE evidence_files SET finding_fingerprint = ? WHERE id = ?").run(f.fingerprint, id);
    }
    // Resueltos: estaban en la ejecución anterior y ahora no aparecen (solo si esta terminó bien).
    if (prev && report.status === "completado") {
      const old = db.prepare("SELECT * FROM findings WHERE audit_run_id = ? AND status <> 'resuelto'").all(prev.id) as FindingRow[];
      for (const o of old) {
        if (seen.has(o.fingerprint)) continue;
        db.prepare(
          `INSERT INTO findings (business_id, audit_run_id, fingerprint, rule_id, rule_version, category, title, status, url, observed_at,
             device, explanation, evidence, repro_steps, limitations, reproducible)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'resuelto', ?, ?, ?, ?, ?, ?, ?, 0)`,
        ).run(
          businessId, runId, o.fingerprint, o.rule_id, RULES_VERSION, o.category, o.title, o.url, now, o.device,
          `Ya no se observa en la comprobación del ${now.slice(0, 10)}. Observado anteriormente el ${o.observed_at.slice(0, 10)}.`,
          o.evidence, o.repro_steps, o.limitations,
        );
      }
    }
    // Estado de la web: una portada que no responde marca la web como inaccesible.
    const res = getResolution(db, businessId);
    if (res && report.homeInaccessible && (res.status === "encontrada" || res.status === "inaccesible")) {
      saveResolution(db, {
        business_id: businessId, status: "inaccesible", official_url: res.official_url, location_url: res.location_url,
        reason: "La web estaba atribuida, pero la portada no respondió en la auditoría", last_error: report.homeInaccessible.error,
        sources: JSON.parse(res.sources_consulted),
      });
    }
  })();
}

/** Borra evidencias caducadas (disco y base). */
export function purgeExpiredEvidence(db: DB): number {
  const rows = db.prepare("SELECT id, rel_path FROM evidence_files WHERE expires_at < ?").all(nowIso()) as { id: string; rel_path: string }[];
  const root = evidenceRoot();
  for (const r of rows) {
    const file = path.resolve(root, r.rel_path);
    if (file.startsWith(root + path.sep)) fs.rmSync(file, { force: true });
    db.prepare("DELETE FROM evidence_files WHERE id = ?").run(r.id);
  }
  return rows.length;
}

/** Borra todas las evidencias de un negocio (al eliminarlo o a petición). */
export function deleteBusinessEvidence(db: DB, businessId: number) {
  const runs = db.prepare("SELECT id FROM audit_runs WHERE business_id = ?").all(businessId) as { id: number }[];
  const root = evidenceRoot();
  for (const r of runs) {
    const dir = path.resolve(root, String(r.id));
    if (dir.startsWith(root + path.sep)) fs.rmSync(dir, { recursive: true, force: true });
  }
  db.prepare("DELETE FROM evidence_files WHERE audit_run_id IN (SELECT id FROM audit_runs WHERE business_id = ?)").run(businessId);
}
