/** Proceso worker: ejecuta búsquedas, resoluciones y auditorías en segundo plano. */
import { getDb } from "@/server/db";
import { startWorker } from "@/jobs/worker";
import { log } from "@/server/log";

const ctrl = new AbortController();
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => ctrl.abort());
log("info", "worker.arranque", { pid: process.pid });
startWorker(getDb(), { signal: ctrl.signal }).then(() => process.exit(0));
