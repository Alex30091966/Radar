import http from "node:http";
import net from "node:net";
import dns from "node:dns/promises";
import { isPublicIp } from "./ipPolicy";
import { checkExternalUrl, FIXTURE_HOST_SUFFIX } from "./urlPolicy";
import { log } from "../server/log";

/**
 * Pasarela de salida (proxy HTTP con CONNECT) por la que pasa TODO el tráfico del
 * navegador de auditoría. Es un proceso independiente de la app:
 *  - Valida esquema, host y puerto de cada conexión (navegación, redirecciones,
 *    iframes, scripts, websockets): el navegador abre una conexión nueva por cada una.
 *  - Resuelve DNS ella misma y conecta a la IP ya validada (evita DNS rebinding).
 *  - Bloquea loopback, redes privadas, link-local, metadatos y reservadas (IPv4/IPv6).
 *  - Limita conexiones simultáneas por destino.
 * En modo "fixtures" solo admite hosts *.radar.test y los envía al servidor de fixtures.
 */
export type GateMode = "real" | "fixtures";

export interface GateOptions {
  mode: GateMode;
  port: number;
  host?: string;
  fixtureTarget?: { host: string; port: number };
  maxConnectionsPerHost?: number;
  resolver?: (host: string) => Promise<string[]>;
}

export interface GateEvent {
  at: string;
  decision: "permitido" | "bloqueado";
  host: string;
  port: number;
  reason: string;
}

async function defaultResolver(host: string): Promise<string[]> {
  const res = await dns.lookup(host, { all: true, verbatim: true });
  return res.map((r) => r.address);
}

export function createEgressGate(opts: GateOptions) {
  const resolver = opts.resolver ?? defaultResolver;
  const perHostLimit = opts.maxConnectionsPerHost ?? 8;
  const active = new Map<string, number>();
  const events: GateEvent[] = [];

  function record(e: Omit<GateEvent, "at">) {
    const ev = { at: new Date().toISOString(), ...e };
    events.push(ev);
    if (events.length > 2000) events.shift();
    if (e.decision === "bloqueado") {
      // Un dominio que no existe es lo normal al probar dominios probables: no es un aviso.
      const missing = /resolver el nombre/i.test(e.reason ?? "");
      log(missing ? "info" : "warn", missing ? "gate.dominio_inexistente" : "gate.bloqueado", { host: e.host, port: e.port, reason: e.reason });
    }
  }

  /** Decide a qué IP:puerto conectar, o por qué no. */
  async function decide(hostname: string, port: number, scheme: "http" | "https"): Promise<
    { ok: true; connectHost: string; connectPort: number } | { ok: false; reason: string }
  > {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (opts.mode === "fixtures") {
      if (!host.endsWith(FIXTURE_HOST_SUFFIX) || !opts.fixtureTarget) return { ok: false, reason: "Destino fuera de los fixtures" };
      if (scheme !== "http" || port !== 80) return { ok: false, reason: "Los fixtures solo usan http:80" };
      return { ok: true, connectHost: opts.fixtureTarget.host, connectPort: opts.fixtureTarget.port };
    }
    const check = checkExternalUrl(`${scheme}://${host}:${port}/`, "real");
    if (!check.ok) return { ok: false, reason: check.reason };
    let addrs: string[];
    try {
      addrs = await resolver(host);
    } catch {
      return { ok: false, reason: "No se pudo resolver el nombre" };
    }
    if (addrs.length === 0) return { ok: false, reason: "Sin direcciones" };
    // Si alguna dirección no es pública, se bloquea el destino completo.
    if (!addrs.every(isPublicIp)) return { ok: false, reason: "El nombre resuelve a una dirección no pública" };
    return { ok: true, connectHost: addrs[0], connectPort: port };
  }

  function acquire(host: string): boolean {
    const n = active.get(host) ?? 0;
    if (n >= perHostLimit) return false;
    active.set(host, n + 1);
    return true;
  }
  function release(host: string) {
    const n = (active.get(host) ?? 1) - 1;
    if (n <= 0) active.delete(host);
    else active.set(host, n);
  }

  const server = http.createServer(async (req, res) => {
    // Petición http en forma absoluta (proxy clásico).
    let target: URL;
    try {
      target = new URL(req.url ?? "");
    } catch {
      res.writeHead(400).end("Solicitud no válida");
      return;
    }
    if (target.protocol !== "http:" || target.username || target.password) {
      record({ decision: "bloqueado", host: target.hostname, port: Number(target.port || 80), reason: "Esquema o credenciales no admitidos" });
      res.writeHead(403, { "x-radar-gate": "bloqueado" }).end("Bloqueado por la pasarela");
      return;
    }
    const port = Number(target.port || 80);
    const d = await decide(target.hostname, port, "http");
    if (!d.ok) {
      record({ decision: "bloqueado", host: target.hostname, port, reason: d.reason });
      res.writeHead(403, { "x-radar-gate": "bloqueado" }).end("Bloqueado por la pasarela");
      return;
    }
    if (!acquire(target.hostname)) {
      res.writeHead(429, { "retry-after": "2", "x-radar-gate": "limite" }).end("Demasiadas conexiones");
      return;
    }
    record({ decision: "permitido", host: target.hostname, port, reason: "ok" });
    const headers = { ...req.headers };
    delete headers["proxy-connection"];
    delete headers["proxy-authorization"];
    headers.host = target.host;
    const upstream = http.request(
      { host: d.connectHost, port: d.connectPort, method: req.method, path: target.pathname + target.search, headers, timeout: 20_000 },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("timeout", () => upstream.destroy(new Error("timeout")));
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "x-radar-gate": "error" }).end("Error de conexión");
      else res.destroy();
    });
    upstream.on("close", () => release(target.hostname));
    req.pipe(upstream);
  });

  server.on("connect", async (req, clientSocket: net.Socket, head) => {
    const [hostPart, portPart] = splitHostPort(req.url ?? "");
    const port = Number(portPart);
    const fail = (reason: string) => {
      record({ decision: "bloqueado", host: hostPart, port, reason });
      clientSocket.end("HTTP/1.1 403 Forbidden\r\nx-radar-gate: bloqueado\r\n\r\n");
    };
    if (!hostPart || !Number.isInteger(port)) return fail("Destino no válido");
    // Túneles solo a los puertos web estándar (80 para http, 443 para https).
    if (port !== 443 && port !== 80) return fail("Solo se admiten los puertos 80 y 443 en túneles");
    const d = await decide(hostPart, port, port === 443 ? "https" : "http");
    if (!d.ok) return fail(d.reason);
    if (!acquire(hostPart)) {
      clientSocket.end("HTTP/1.1 429 Too Many Requests\r\nretry-after: 2\r\n\r\n");
      return;
    }
    record({ decision: "permitido", host: hostPart, port, reason: "ok" });
    const upstream = net.connect({ host: d.connectHost, port: d.connectPort, timeout: 20_000 }, () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head?.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    const cleanup = () => {
      upstream.destroy();
      clientSocket.destroy();
    };
    upstream.on("timeout", cleanup);
    upstream.on("error", () => clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
    clientSocket.on("error", cleanup);
    upstream.on("close", () => release(hostPart));
  });

  return {
    server,
    events,
    listen(): Promise<number> {
      return new Promise((resolve) => {
        server.listen(opts.port, opts.host ?? "127.0.0.1", () => {
          const a = server.address();
          resolve(typeof a === "object" && a ? a.port : opts.port);
        });
      });
    },
    close(): Promise<void> {
      return new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}

function splitHostPort(s: string): [string, string] {
  if (s.startsWith("[")) {
    const end = s.indexOf("]");
    return [s.slice(1, end), s.slice(end + 2)];
  }
  const i = s.lastIndexOf(":");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)];
}
