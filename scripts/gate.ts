/**
 * Pasarela de salida del navegador de auditoría.
 *   GATE_MODE=fixtures  -> solo *.radar.test, enviados al servidor de fixtures.
 *   GATE_MODE=real      -> solo destinos públicos (DNS + IP verificadas al conectar).
 */
import { createEgressGate } from "@/net/egressGate";
import { log } from "@/server/log";

const mode = (process.env.GATE_MODE ?? "fixtures") as "fixtures" | "real";
const port = Number(process.env.GATE_PORT ?? 8899);
const fixture = new URL(process.env.FIXTURE_SERVER_URL ?? "http://127.0.0.1:8898");
const gate = createEgressGate({
  mode,
  port,
  host: process.env.GATE_HOST ?? "127.0.0.1",
  fixtureTarget: mode === "fixtures" ? { host: fixture.hostname, port: Number(fixture.port || 80) } : undefined,
});
gate.listen().then((p) => log("info", "gate.arranque", { mode, port: p }));
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => gate.close().then(() => process.exit(0)));
