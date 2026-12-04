import http from "node:http";
import fs from "node:fs";
import path from "node:path";

/**
 * Servidor de FIXTURES para la demo y las pruebas. Sirve webs ficticias por
 * nombre de host (*.radar.test). Solo escucha en 127.0.0.1 y solo es alcanzable
 * por el navegador de auditoría a través de la pasarela en modo "fixtures".
 * No existe ninguna excepción equivalente en el modo real.
 */
const ROOT = path.resolve(process.cwd(), "fixtures");

interface SiteConfig {
  name: string;
  phone: string;
  address: string;
  email?: string;
  /** Rutas con comportamiento especial. */
  behavior?: {
    allStatus?: number;
    alternate503?: string[];
    redirects?: Record<string, string>;
    setCookie?: string;
    missing?: string[];
  };
}

function loadSite(site: string): SiteConfig | null {
  const f = path.join(ROOT, "sites", site, "site.json");
  if (!/^[a-z0-9-]+$/.test(site) || !fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, "utf8")) as SiteConfig;
}

function render(tpl: string, s: SiteConfig) {
  return tpl
    .replaceAll("{{NOMBRE}}", s.name)
    .replaceAll("{{TELEFONO}}", s.phone)
    .replaceAll("{{TEL_HREF}}", `+34${s.phone.replace(/\D/g, "")}`)
    .replaceAll("{{DIRECCION}}", s.address)
    .replaceAll("{{CORREO}}", s.email ?? "");
}

export function createFixtureServer() {
  const counters = new Map<string, number>();
  const server = http.createServer((req, res) => {
    const host = (req.headers.host ?? "").split(":")[0].toLowerCase();
    const url = new URL(req.url ?? "/", "http://x");
    const site = host.replace(/\.radar\.test$/, "");
    if (!host.endsWith(".radar.test")) {
      res.writeHead(404).end("Host desconocido");
      return;
    }
    // Recursos compartidos (analítica simulada, script de consentimiento).
    if (site === "analytics" || site === "ads" || site === "static") {
      const file = path.join(ROOT, "shared", site, path.basename(url.pathname));
      if (url.pathname === "/collect") {
        res.writeHead(204, { "cache-control": "no-store" }).end();
        return;
      }
      if (fs.existsSync(file)) {
        res.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" }).end(fs.readFileSync(file));
        return;
      }
      res.writeHead(404).end();
      return;
    }
    const cfg = loadSite(site);
    if (!cfg) {
      res.writeHead(404).end("Sitio de prueba inexistente");
      return;
    }
    const b = cfg.behavior ?? {};
    if (b.allStatus) {
      res.writeHead(b.allStatus, { "content-type": "text/html; charset=utf-8" }).end("<h1>Error interno</h1>");
      return;
    }
    let p = url.pathname.replace(/\/+$/, "") || "/index";
    if (b.redirects?.[p]) {
      res.writeHead(302, { location: b.redirects[p] }).end();
      return;
    }
    if (b.alternate503?.includes(p)) {
      const key = `${site}${p}`;
      const n = (counters.get(key) ?? 0) + 1;
      counters.set(key, n);
      if (n % 2 === 1) {
        res.writeHead(503, { "content-type": "text/html; charset=utf-8", "retry-after": "1" }).end("<h1>Servicio no disponible</h1>");
        return;
      }
    }
    if (b.missing?.includes(p)) {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" }).end("<h1>Página no encontrada</h1>");
      return;
    }
    p = p.replace(/^\//, "");
    const own = path.join(ROOT, "sites", site, `${p}.html`);
    const shared = path.join(ROOT, "shared", "pages", `${p}.html`);
    const file = [own, shared].find((f) => f.startsWith(ROOT + path.sep) && fs.existsSync(f));
    if (!file) {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" }).end("<h1>Página no encontrada</h1>");
      return;
    }
    const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" };
    if (b.setCookie && p === "index") headers["set-cookie"] = b.setCookie;
    res.writeHead(200, headers).end(render(fs.readFileSync(file, "utf8"), cfg));
  });
  return {
    server,
    listen(port: number, host = "127.0.0.1"): Promise<number> {
      return new Promise((r) => server.listen(port, host, () => r((server.address() as { port: number }).port)));
    },
    close(): Promise<void> {
      return new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      });
    },
  };
}
