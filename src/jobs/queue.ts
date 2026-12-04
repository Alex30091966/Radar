import crypto from "node:crypto";
import type { DB } from "@/server/db";
import { nowIso } from "@/server/db";

/**
 * Cola de trabajos persistente en SQLite. El índice único parcial sobre
 * dedupe_key (estados en_cola/en_curso) impide dos trabajos iguales activos:
 * un doble clic, una recarga o un reintento devuelven el trabajo existente.
 */
export type JobKind = "search" | "resolve" | "audit";
export type JobStatus = "en_cola" | "en_curso" | "completado" | "parcial" | "fallido" | "cancelado";

export interface JobRow {
  id: number;
  kind: JobKind;
  dedupe_key: string;
  status: JobStatus;
  payload: string;
  progress: string;
  result: string | null;
  error: string | null;
  attempts: number;
  cancel_requested: number;
  run_id: string;
  created_at: string;
  started_at: string | null;
  heartbeat_at: string | null;
  finished_at: string | null;
}

export function enqueue(db: DB, kind: JobKind, dedupeKey: string, payload: unknown): { job: JobRow; created: boolean } {
  const tx = db.transaction(() => {
    const active = db
      .prepare("SELECT * FROM jobs WHERE dedupe_key = ? AND status IN ('en_cola', 'en_curso')")
      .get(dedupeKey) as JobRow | undefined;
    if (active) return { job: active, created: false };
    const info = db
      .prepare("INSERT INTO jobs (kind, dedupe_key, status, payload, run_id, created_at) VALUES (?, ?, 'en_cola', ?, ?, ?)")
      .run(kind, dedupeKey, JSON.stringify(payload), crypto.randomUUID(), nowIso());
    return { job: getJob(db, Number(info.lastInsertRowid))!, created: true };
  });
  return tx.immediate();
}

export function getJob(db: DB, id: number): JobRow | undefined {
  return db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
}

export function activeJobFor(db: DB, dedupeKey: string): JobRow | undefined {
  return db.prepare("SELECT * FROM jobs WHERE dedupe_key = ? AND status IN ('en_cola', 'en_curso')").get(dedupeKey) as JobRow | undefined;
}

/** Reclama el siguiente trabajo en cola de forma atómica. */
/**
 * Siguiente trabajo: primero los escaneos/búsquedas (para que nunca esperen tras cientos de comprobaciones
 * de webs), después las comprobaciones (las del escaneo más reciente primero) y por último las auditorías.
 */
export function claimNext(db: DB, kinds: JobKind[]): JobRow | undefined {
  const placeholders = kinds.map(() => "?").join(",");
  const tx = db.transaction(() => {
    const row = db
      .prepare(`SELECT * FROM jobs WHERE status = 'en_cola' AND kind IN (${placeholders})
        ORDER BY CASE kind WHEN 'search' THEN 0 WHEN 'resolve' THEN 1 ELSE 2 END,
                 CASE WHEN kind = 'resolve' AND json_extract(payload, '$.scanId') IS NOT NULL THEN -id ELSE id END
        LIMIT 1`)
      .get(...kinds) as JobRow | undefined;
    if (!row) return undefined;
    const now = nowIso();
    const r = db
      .prepare("UPDATE jobs SET status = 'en_curso', started_at = ?, heartbeat_at = ?, attempts = attempts + 1 WHERE id = ? AND status = 'en_cola'")
      .run(now, now, row.id);
    return r.changes ? getJob(db, row.id) : undefined;
  });
  return tx.immediate();
}

export function setProgress(db: DB, id: number, progress: string) {
  db.prepare("UPDATE jobs SET progress = ?, heartbeat_at = ? WHERE id = ?").run(progress, nowIso(), id);
}

export function finishJob(db: DB, id: number, status: Exclude<JobStatus, "en_cola" | "en_curso">, result: unknown, error?: string) {
  db.prepare("UPDATE jobs SET status = ?, result = ?, error = ?, finished_at = ? WHERE id = ?").run(
    status,
    result === undefined ? null : JSON.stringify(result),
    error ?? null,
    nowIso(),
    id,
  );
}

export function requestCancel(db: DB, id: number): JobRow | undefined {
  const job = getJob(db, id);
  if (!job) return undefined;
  if (job.status === "en_cola") {
    finishJob(db, id, "cancelado", { motivo: "Cancelado antes de empezar" });
  } else if (job.status === "en_curso") {
    db.prepare("UPDATE jobs SET cancel_requested = 1 WHERE id = ?").run(id);
  }
  return getJob(db, id);
}

export function isCancelRequested(db: DB, id: number): boolean {
  const r = db.prepare("SELECT cancel_requested FROM jobs WHERE id = ?").get(id) as { cancel_requested: number } | undefined;
  return !!r?.cancel_requested;
}

/**
 * Recupera trabajos que quedaron "en curso" porque el proceso se detuvo
 * (apagado del PC, cierre de la terminal). Se vuelven a poner en cola una vez;
 * si ya se reintentaron, se marcan como fallidos.
 */
export function recoverStale(db: DB, staleMs = 5 * 60_000) {
  const limit = new Date(Date.now() - staleMs).toISOString();
  const stale = db
    .prepare("SELECT id, attempts FROM jobs WHERE status = 'en_curso' AND (heartbeat_at IS NULL OR heartbeat_at < ?)")
    .all(limit) as { id: number; attempts: number }[];
  for (const j of stale) {
    if (j.attempts < 2) db.prepare("UPDATE jobs SET status = 'en_cola', progress = 'Reanudado tras interrupción' WHERE id = ?").run(j.id);
    else finishJob(db, j.id, "fallido", undefined, "Interrumpido repetidamente");
  }
  return stale.length;
}

export class JobCancelled extends Error {
  constructor() {
    super("Cancelado por el usuario");
  }
}
