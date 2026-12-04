import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { createFixtureServer } from "@/fixtures/server";
import { createEgressGate } from "@/net/egressGate";

/**
 * Entorno de prueba propio: servidor de fixtures, un "servicio interno" que NUNCA
 * debe recibir visitas (simula red interna / metadatos) y la pasarela en modo fixtures.
 */
export async function startStack() {
  const fixtures = createFixtureServer();
  const fixturesPort = await fixtures.listen(0);
  const internalHits: string[] = [];
  const internal = http.createServer((req, res) => {
    internalHits.push(req.url ?? "");
    res.end("SECRETO-INTERNO");
  });
  await new Promise<void>((r) => internal.listen(8897, "127.0.0.1", () => r()));
  const gate = createEgressGate({ mode: "fixtures", port: 0, fixtureTarget: { host: "127.0.0.1", port: fixturesPort } });
  const gatePort = await gate.listen();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "radar-test-"));
  return {
    gateUrl: `http://127.0.0.1:${gatePort}`,
    fixturesPort,
    internalHits,
    gate,
    tmp,
    async stop() {
      await gate.close();
      await fixtures.close();
      await new Promise<void>((r) => internal.close(() => r()));
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
}
