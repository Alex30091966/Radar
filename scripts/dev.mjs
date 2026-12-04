#!/usr/bin/env node
/**
 * Arranque multiplataforma (Windows/PowerShell, macOS, Linux) sin scripts de Bash.
 *   npm run dev    -> Next (desarrollo) + worker + pasarela + fixtures (en demo)
 *   npm start      -> igual, con la app compilada (requiere `npm run build`)
 * Escucha solo en 127.0.0.1.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const prod = process.argv.includes("--prod");

// Carga .env si existe (sin dependencias). Las variables ya definidas tienen prioridad.
const envFile = path.join(root, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const env = { ...process.env };
env.APP_MODE ??= "demo";
const demo = env.APP_MODE === "demo";
if (demo) {
  env.FIXTURES_ENABLED ??= "true";
  env.FIXTURE_SERVER_URL ??= "http://127.0.0.1:8898";
  env.AUDIT_GATE_URL ??= "http://127.0.0.1:8899";
}
const port = env.PORT ?? "3000";
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
const tsx = ["--import", "tsx"];

const procs = [];
function run(name, args, extraEnv = {}) {
  const p = spawn(process.execPath, args, { cwd: root, env: { ...env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe"] });
  const tag = `[${name}]`;
  p.stdout.on("data", (d) => process.stdout.write(d.toString().split(/\r?\n/).filter(Boolean).map((l) => `${tag} ${l}\n`).join("")));
  p.stderr.on("data", (d) => process.stderr.write(d.toString().split(/\r?\n/).filter(Boolean).map((l) => `${tag} ${l}\n`).join("")));
  p.on("exit", (code) => {
    console.log(`${tag} terminó (código ${code})`);
    shutdown();
  });
  procs.push(p);
}

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (p.exitCode === null) p.kill();
  setTimeout(() => process.exit(0), 1500);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

if (demo) {
  run("fixtures", [...tsx, "scripts/fixtures-server.ts"]);
  run("pasarela", [...tsx, "scripts/gate.ts"], { GATE_MODE: "fixtures", GATE_PORT: new URL(env.AUDIT_GATE_URL).port || "8899" });
} else if (env.WEB_VERIFY_ENABLED !== "false" || env.START_LOCAL_GATE === "true") {
  // Modo real: pasarela para comprobar webs (descarga HTML sin navegador). Bloquea IPs privadas.
  env.AUDIT_GATE_URL ??= "http://127.0.0.1:8899";
  // Solo para pruebas: la pasarela por sí sola NO sustituye al aislamiento de red del sistema.
  run("pasarela", [...tsx, "scripts/gate.ts"], { GATE_MODE: "real", GATE_PORT: new URL(env.AUDIT_GATE_URL ?? "http://127.0.0.1:8899").port || "8899" });
}
run("worker", [...tsx, "scripts/worker.ts"]);
run("web", [nextBin, prod ? "start" : "dev", "-H", "127.0.0.1", "-p", port]);
console.log(`\nRadar (${demo ? "Demo" : "Datos reales"}) en http://127.0.0.1:${port}  ·  Ctrl+C para salir\n`);
