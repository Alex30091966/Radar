import http from "node:http";
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEgressGate } from "@/net/egressGate";
import { startStack } from "./helpers/stack";

/** Caso 15: destinos restringidos bloqueados por el control de red en un entorno propio. */
function httpViaProxy(proxyPort: number, url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ host: "127.0.0.1", port: proxyPort, method: "GET", path: url, headers: { host: u.host } }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

function connectViaProxy(proxyPort: number, target: string): Promise<string> {
  return new Promise((resolve) => {
    const s = net.connect(proxyPort, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    s.once("data", (d) => {
      resolve(d.toString().split("\r\n")[0]);
      s.destroy();
    });
  });
}

describe("pasarela de salida (modo fixtures)", () => {
  let st: Awaited<ReturnType<typeof startStack>>;
  beforeAll(async () => {
    st = await startStack();
  });
  afterAll(async () => st.stop());

  it("sirve fixtures y bloquea loopback, metadatos y redirecciones internas", async () => {
    const port = Number(new URL(st.gateUrl).port);
    expect((await httpViaProxy(port, "http://aurora.radar.test/")).status).toBe(200);
    expect((await httpViaProxy(port, "http://127.0.0.1:8897/secreto")).status).toBe(403);
    expect((await httpViaProxy(port, "http://localhost:8897/secreto")).status).toBe(403);
    expect((await httpViaProxy(port, "http://169.254.169.254/latest/meta-data/")).status).toBe(403);
    expect(await connectViaProxy(port, "127.0.0.1:8897")).toContain("403");
    // La redirección del fixture apunta a un servicio interno: el salto vuelve a pasar por la pasarela y se bloquea.
    const r = await httpViaProxy(port, "http://salir.radar.test/");
    expect(r.status).toBe(302);
    expect((await httpViaProxy(port, "http://127.0.0.1:8897/secreto")).status).toBe(403);
    expect(st.internalHits).toEqual([]);
  });
});

describe("pasarela de salida (modo real, DNS simulado)", () => {
  const dns: Record<string, string[]> = {
    "interno.example.com": ["10.0.0.5"],
    "mixto.example.com": ["93.184.216.34", "127.0.0.1"],
    "rebind.example.com": ["169.254.169.254"],
    "v6.example.com": ["::1"],
  };
  const gate = createEgressGate({ mode: "real", port: 0, resolver: async (h) => dns[h] ?? [] });
  let port = 0;
  beforeAll(async () => {
    port = await gate.listen();
  });
  afterAll(async () => gate.close());

  it("bloquea nombres que resuelven a direcciones no públicas", async () => {
    for (const h of Object.keys(dns)) {
      expect(await connectViaProxy(port, `${h}:443`), h).toContain("403");
      expect((await httpViaProxy(port, `http://${h}/`)).status, h).toBe(403);
    }
    expect(await connectViaProxy(port, "ejemplo.es:22")).toContain("403");
    expect(await connectViaProxy(port, "93.184.216.34:443")).toContain("403"); // IP literal
    expect(gate.events.filter((e) => e.decision === "permitido")).toHaveLength(0);
  });
});
