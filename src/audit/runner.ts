import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { checkExternalUrl, type UrlPolicyMode } from "@/net/urlPolicy";
import { safeUrl, safeError } from "@/server/log";
import { classifyCookie, classifyRequest, PURPOSE_LABEL, TRACKER_RULES_VERSION, type Purpose } from "./trackers";
import { RULES, RULES_VERSION, type Rule } from "./rules";

/**
 * Motor de auditoría: visitas acotadas con Playwright a páginas públicas,
 * siempre a través de la pasarela de salida. Observa lo que ve un visitante;
 * no rellena formularios, no inicia sesión ni intenta eludir bloqueos.
 */

export interface AuditLimits {
  navTimeoutMs: number;
  observeMs: number;
  maxPages: number;
  maxRequests: number;
  maxBytes: number;
  jobTimeoutMs: number;
}

export interface AuditInput {
  url: string;
  mode: UrlPolicyMode;
  gateUrl: string;
  evidenceDir: string; // carpeta privada de esta ejecución
  limits: AuditLimits;
  allowNoSandbox: boolean;
  isCancelled: () => boolean;
  onProgress?: (msg: string) => void;
  now?: Date;
}

export interface Evidence {
  id: string;
  kind: "captura";
  label: string;
  relPath: string;
  bytes: number;
  fingerprintHint?: string;
}

export interface ObservedCookie {
  name: string;
  domain: string;
  purpose: Purpose;
  vendor: string | null;
}

export interface ObservedRequest {
  url: string; // sin parámetros
  domain: string;
  type: string;
  purpose: Purpose;
  vendor: string | null;
}

export interface FindingDraft {
  rule: Rule;
  fingerprint: string;
  url: string;
  device: string | null;
  title?: string;
  status?: Rule["defaultStatus"];
  evidence: Record<string, unknown>;
  steps: string[];
  extraLimitations?: string;
  evidenceIds?: string[];
}

export interface ScenarioResult {
  id: "antes" | "rechazar" | "aceptar" | "cambiar" | "presentacion_movil";
  label: string;
  device: "escritorio" | "movil";
  status: "completado" | "parcial" | "no_aplicable" | "fallido";
  notes: string[];
  cookies?: ObservedCookie[];
  requests?: ObservedRequest[];
  storageKeys?: string[];
}

export interface PageResult {
  kind: "portada" | "contacto" | "privacidad" | "cookies" | "aviso_legal";
  url: string;
  finalUrl?: string;
  status: number | null;
  ok: boolean;
  note: string;
  transient?: boolean;
}

export interface AuditReport {
  status: "completado" | "parcial" | "fallido" | "cancelado";
  environment: Record<string, unknown>;
  pages: PageResult[];
  scenarios: ScenarioResult[];
  observations: {
    banner: { detected: boolean; inIframe: boolean; firstLayer: string[]; secondLayer: string[] };
    https: string;
    blocked: { url: string; reason: string }[];
    transient: string[];
    contained_overflow: boolean;
    cookies_unknown: ObservedCookie[];
    limits_hit: string[];
  };
  findings: FindingDraft[];
  limitations: string[];
  evidence: Evidence[];
  homeInaccessible: { status: number | null; error: string } | null;
}

const DESKTOP = { width: 1366, height: 850 };
const MOBILE = { width: 390, height: 844 };

const ACCEPT_RE = /^\s*(aceptar|acepto|aceptar (todo|todas|todas las cookies|cookies)|permitir (todo|todas)|accept( all)?|de acuerdo,? aceptar)\s*$/i;
const REJECT_RE = /^\s*(rechazar|rechazo|rechazar (todo|todas|todas las cookies|cookies)|denegar|no acepto|solo (las )?(necesarias|esenciales|técnicas)|reject( all)?)\s*$/i;
const CONFIG_RE = /^\s*(configurar|configuración|personalizar|preferencias|ajustes|más opciones|gestionar( cookies)?|settings)\s*$/i;
const REOPEN_RE = /(configuraci[oó]n|preferencias|ajustes|gestionar|cambiar).{0,20}cookies|cookies.{0,20}(configuraci[oó]n|preferencias|ajustes)/i;

class Cancelled extends Error {}

function fp(...parts: string[]) {
  return crypto.createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 24);
}

export async function runAudit(input: AuditInput): Promise<AuditReport> {
  const startedAt = input.now ?? new Date();
  const L = input.limits;
  const report: AuditReport = {
    status: "completado",
    environment: {
      idioma: "es-ES",
      zona_horaria: "Europe/Madrid",
      hora_prueba_utc: startedAt.toISOString(),
      escritorio: DESKTOP,
      movil: MOBILE,
      tiempo_navegacion_ms: L.navTimeoutMs,
      tiempo_observacion_ms: L.observeMs,
      max_paginas: L.maxPages,
      max_solicitudes: L.maxRequests,
      max_bytes: L.maxBytes,
      reglas: RULES_VERSION,
      reglas_rastreadores: TRACKER_RULES_VERSION,
      modo_red: input.mode === "fixtures" ? "Fixtures locales a través de la pasarela" : "Webs públicas a través de la pasarela",
    },
    pages: [],
    scenarios: [],
    observations: {
      banner: { detected: false, inIframe: false, firstLayer: [], secondLayer: [] },
      https: "",
      blocked: [],
      transient: [],
      contained_overflow: false,
      cookies_unknown: [],
      limits_hit: [],
    },
    findings: [],
    limitations: [],
    evidence: [],
    homeInaccessible: null,
  };

  const start = checkExternalUrl(input.url, input.mode);
  if (!start.ok) {
    report.status = "fallido";
    report.limitations.push(`URL rechazada por la política de red: ${start.reason}`);
    return report;
  }
  const home = start.url.toString();
  fs.mkdirSync(input.evidenceDir, { recursive: true });

  let browser: Browser | null = null;
  const contexts = new Set<BrowserContext>();
  const deadline = Date.now() + L.jobTimeoutMs;
  const guard = () => {
    if (input.isCancelled()) throw new Cancelled();
    if (Date.now() > deadline) throw new Error("Tiempo máximo de auditoría agotado");
  };

  let totalRequests = 0;
  let totalBytes = 0;

  async function newContext(device: "escritorio" | "movil", sink?: { requests: ObservedRequest[] }) {
    guard();
    const ctx = await browser!.newContext({
      locale: "es-ES",
      timezoneId: "Europe/Madrid",
      viewport: device === "escritorio" ? DESKTOP : MOBILE,
      isMobile: device === "movil",
      hasTouch: device === "movil",
      deviceScaleFactor: 1,
      acceptDownloads: false,
      permissions: [],
      serviceWorkers: "block",
      ignoreHTTPSErrors: false,
      extraHTTPHeaders: { "accept-language": "es-ES,es;q=0.9" },
    });
    contexts.add(ctx);
    // tsx/esbuild añade __name() a las funciones evaluadas en la página: se define un no-op.
    await ctx.addInitScript("if(!('__name' in window)){Object.defineProperty(window,'__name',{value:function(f){return f},configurable:true})}");
    ctx.setDefaultNavigationTimeout(L.navTimeoutMs);
    ctx.setDefaultTimeout(4000);
    // Sin ventanas emergentes: cualquier página nueva que no sea la principal se cierra.
    let mainPage: Page | null = null;
    ctx.on("page", (p) => {
      if (!mainPage) mainPage = p;
      else void p.close().catch(() => undefined);
    });
    // Sin websockets: la auditoría no los necesita.
    await ctx.routeWebSocket(/.*/, (ws) => ws.close());
    // Segunda capa (en el proceso del worker): esquema/host/puerto y límites.
    await ctx.route("**/*", async (route) => {
      const req = route.request();
      const u = req.url();
      if (u.startsWith("data:") || u.startsWith("blob:")) return route.continue();
      const c = checkExternalUrl(u, input.mode);
      if (!c.ok) {
        report.observations.blocked.push({ url: safeUrl(u) || u.slice(0, 60), reason: c.reason });
        return route.abort("blockedbyclient");
      }
      if (++totalRequests > L.maxRequests) {
        if (!report.observations.limits_hit.includes("solicitudes")) report.observations.limits_hit.push("solicitudes");
        return route.abort("blockedbyclient");
      }
      if (totalBytes > L.maxBytes) {
        if (!report.observations.limits_hit.includes("bytes")) report.observations.limits_hit.push("bytes");
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });
    ctx.on("response", (r) => {
      totalBytes += Number(r.headers()["content-length"] ?? 0) || 0;
      if (r.headers()["x-radar-gate"] === "bloqueado") {
        report.observations.blocked.push({ url: safeUrl(r.url()), reason: "Bloqueado por la pasarela de red" });
      }
    });
    ctx.on("requestfailed", (req) => {
      const f = req.failure()?.errorText ?? "";
      if (/TUNNEL_CONNECTION_FAILED|ERR_PROXY/i.test(f)) report.observations.blocked.push({ url: safeUrl(req.url()), reason: "Bloqueado por la pasarela de red" });
    });
    if (sink) {
      ctx.on("request", (req) => {
        const u = req.url();
        if (!/^https?:/.test(u)) return;
        const cls = classifyRequest(u);
        sink.requests.push({ url: safeUrl(u), domain: new URL(u).hostname, type: req.resourceType(), purpose: cls.purpose, vendor: cls.vendor });
      });
    }
    return ctx;
  }

  async function closeContext(ctx: BrowserContext) {
    contexts.delete(ctx);
    await ctx.close().catch(() => undefined);
  }

  async function snapshotCookies(ctx: BrowserContext): Promise<ObservedCookie[]> {
    // Solo nombre y dominio: nunca se leen ni guardan valores.
    const cs = await ctx.cookies();
    return cs.map((c) => ({ name: c.name, domain: c.domain, ...classifyCookie(c.name) }));
  }

  async function storageKeys(page: Page): Promise<string[]> {
    try {
      return await page.evaluate(() => {
        const keys: string[] = [];
        try {
          for (let i = 0; i < localStorage.length; i++) keys.push(`local:${localStorage.key(i)}`);
          for (let i = 0; i < sessionStorage.length; i++) keys.push(`session:${sessionStorage.key(i)}`);
        } catch {
          /* almacenamiento no disponible */
        }
        return keys.slice(0, 100);
      });
    } catch {
      return [];
    }
  }

  async function gotoWithRetry(page: Page, url: string): Promise<{ status: number | null; ok: boolean; error?: string; transient?: boolean; finalUrl: string }> {
    const attempt = async () => {
      try {
        const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: L.navTimeoutMs });
        const status = resp?.status() ?? null;
        return { status, ok: status !== null && status < 400, finalUrl: page.url() };
      } catch (err) {
        return { status: null, ok: false, error: safeError(err), finalUrl: url };
      }
    };
    let r = await attempt();
    const transientErr = (x: typeof r) =>
      (!x.ok && (x.status === null || x.status === 429 || x.status >= 500) && !/CERT|blockedbyclient|TUNNEL/i.test(x.error ?? ""));
    if (transientErr(r)) {
      guard();
      await new Promise((res) => setTimeout(res, r.status === 429 ? 2000 : 800)); // espera progresiva
      const second = await attempt();
      if (second.ok) {
        report.observations.transient.push(`${safeUrl(url)}: fallo transitorio (${r.error ?? `HTTP ${r.status}`}); el reintento respondió HTTP ${second.status}`);
        return { ...second, transient: true };
      }
      r = second;
    }
    return r;
  }

  async function saveShot(target: Page | ReturnType<Page["locator"]>, label: string, hint?: string, viewportOnly = true): Promise<string | null> {
    try {
      const id = crypto.randomBytes(16).toString("hex");
      const rel = `${id}.png`;
      const file = path.join(input.evidenceDir, rel);
      if ("screenshot" in target && "goto" in target) await (target as Page).screenshot({ path: file, fullPage: !viewportOnly, animations: "disabled" });
      else await (target as ReturnType<Page["locator"]>).screenshot({ path: file, animations: "disabled", timeout: 3000 });
      const bytes = fs.statSync(file).size;
      report.evidence.push({ id, kind: "captura", label, relPath: rel, bytes, fingerprintHint: hint });
      return id;
    } catch {
      return null;
    }
  }

  /** Marca en el DOM el aviso de cookies y sus botones para localizarlos. */
  async function detectBanner(page: Page) {
    return page.evaluate(
      ({ acc, rej, cfg }) => {
        const A = new RegExp(acc, "i");
        const R = new RegExp(rej, "i");
        const C = new RegExp(cfg, "i");
        document.querySelectorAll("[data-radar-banner],[data-radar-btn]").forEach((el) => {
          el.removeAttribute("data-radar-banner");
          el.removeAttribute("data-radar-btn");
        });
        const visible = (el: Element) => {
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0.05 && r.width > 40 && r.height > 15;
        };
        const iframe = [...document.querySelectorAll("iframe")].find(
          (f) => visible(f) && /consent|cookie|cmp|gdpr/i.test((f.getAttribute("src") ?? "") + " " + f.id + " " + f.className),
        );
        const all = [...document.querySelectorAll("body *")].filter((el) => {
          if (!visible(el)) return false;
          const s = getComputedStyle(el);
          const hint = /cookie|consent|gdpr|cmp/i.test(`${el.id} ${typeof el.className === "string" ? el.className : ""}`);
          const overlay = s.position === "fixed" || s.position === "sticky" || el.getAttribute("role") === "dialog" || el.tagName === "DIALOG";
          if (!(hint || overlay) || !/cookie/i.test((el as HTMLElement).innerText ?? "")) return false;
          // Un aviso real contiene controles (botones); un simple enlace «cookies» no cuenta.
          return !!el.querySelector("button, [role=button], input[type=button]");
        });
        // El contenedor más externo que cumple los criterios.
        const banner = all.find((el) => !all.some((o) => o !== el && o.contains(el)));
        if (!banner) return { found: false, inIframe: !!iframe, buttons: [] as { text: string; kind: string }[] };
        banner.setAttribute("data-radar-banner", "1");
        const buttons = [...banner.querySelectorAll("button, [role=button], a, input[type=button]")].filter(visible);
        const out: { text: string; kind: string }[] = [];
        for (const b of buttons) {
          const text = ((b as HTMLElement).innerText || (b as HTMLInputElement).value || "").trim().slice(0, 60);
          // Nunca se pulsan controles dentro de formularios ni enlaces de navegación externa.
          const inForm = !!b.closest("form");
          const kind = inForm ? "otro" : A.test(text) ? "aceptar" : R.test(text) ? "rechazar" : C.test(text) ? "configurar" : "otro";
          b.setAttribute("data-radar-btn", kind);
          out.push({ text, kind });
        }
        return { found: true, inIframe: false, buttons: out };
      },
      { acc: ACCEPT_RE.source, rej: REJECT_RE.source, cfg: CONFIG_RE.source },
    );
  }

  async function clickMarked(page: Page, kind: string): Promise<boolean> {
    const loc = page.locator(`[data-radar-banner] [data-radar-btn="${kind}"]`).first();
    if ((await loc.count()) === 0) return false;
    // Si la pulsación falla (equipo lento, elemento tapado), se informa: un clic no hecho
    // no puede convertirse en hallazgo.
    const ok = await loc.click({ timeout: 8000 }).then(() => true, () => false);
    await page.waitForTimeout(400);
    return ok;
  }

  /** Espera a que el aviso marcado desaparezca tras elegir; false si sigue visible. */
  async function bannerClosed(page: Page, ms = 5000): Promise<boolean> {
    const loc = page.locator("[data-radar-banner]").first();
    if ((await loc.count()) === 0) return true;
    return loc.waitFor({ state: "hidden", timeout: ms }).then(() => true, () => false);
  }

  const trackingOf = (cookies: ObservedCookie[], reqs: ObservedRequest[]) => ({
    cookies: cookies.filter((c) => c.purpose === "analitica" || c.purpose === "publicidad"),
    requests: dedupeReqs(reqs.filter((r) => r.purpose === "analitica" || r.purpose === "publicidad")),
  });

  try {
    input.onProgress?.("Iniciando navegador aislado");
    browser = await launchBrowser(input);

    /* ----------------------------------------------- escenario 1: antes */
    input.onProgress?.("Escenario: antes de elegir");
    const s1sink = { requests: [] as ObservedRequest[] };
    const ctx1 = await newContext("escritorio", s1sink);
    const p1 = await ctx1.newPage();
    const homeNav = await gotoWithRetry(p1, home);
    if (homeNav.error && /CERT/i.test(homeNav.error)) {
      report.findings.push({ rule: RULES.FUNC_CERTIFICADO, fingerprint: fp("cert", home), url: home, device: "escritorio", evidence: { error: homeNav.error }, steps: [`Abrir ${home} en un navegador con validación TLS normal`] });
    }
    report.pages.push({ kind: "portada", url: home, finalUrl: homeNav.finalUrl, status: homeNav.status, ok: homeNav.ok, note: homeNav.ok ? "Responde" : homeNav.error ?? `HTTP ${homeNav.status}`, transient: homeNav.transient });
    if (!homeNav.ok) {
      const text = homeNav.status ? await p1.locator("body").innerText({ timeout: 2000 }).catch(() => "") : "";
      if ((homeNav.status === 403 || homeNav.status === 429) && /captcha|robot|acceso denegado|access denied|bloque/i.test(text)) {
        report.limitations.push("La web mostró un bloqueo o CAPTCHA a la visita automatizada. Se detuvo la auditoría sin intentar eludirlo.");
        report.status = "parcial";
      } else {
        report.homeInaccessible = { status: homeNav.status, error: homeNav.error ?? `HTTP ${homeNav.status}` };
        report.findings.push({
          rule: RULES.FUNC_PORTADA, fingerprint: fp("portada", home), url: home, device: "escritorio",
          evidence: { url: home, codigo_http: homeNav.status, error: homeNav.error ?? null, intentos: 2 },
          steps: [`Abrir ${home}`, "Repetir la visita tras unos segundos"],
        });
        report.status = "fallido";
      }
      await closeContext(ctx1);
      return report;
    }
    report.observations.https = new URL(homeNav.finalUrl).protocol === "https:" ? "La visita terminó en HTTPS" : "La visita se sirvió por HTTP sin redirección a HTTPS";
    await p1.waitForTimeout(L.observeMs);
    const b1 = await detectBanner(p1);
    const cookies1 = await snapshotCookies(ctx1);
    const keys1 = await storageKeys(p1);
    report.scenarios.push({
      id: "antes", label: "Antes de elegir", device: "escritorio", status: "completado",
      notes: [b1.found ? "Se mostró un aviso de cookies" : b1.inIframe ? "Posible aviso dentro de un iframe" : "No se observó aviso de cookies"],
      cookies: cookies1, requests: dedupeReqs(s1sink.requests), storageKeys: keys1,
    });
    report.observations.banner.detected = b1.found;
    report.observations.banner.inIframe = b1.inIframe;
    report.observations.banner.firstLayer = b1.buttons.filter((b) => b.kind !== "otro").map((b) => `${b.text} (${b.kind})`);
    let shot1: string | null = null;
    if (b1.found) shot1 = await saveShot(p1.locator("[data-radar-banner]").first(), "Aviso de cookies, primera capa (escritorio)");

    const t1 = trackingOf(cookies1, s1sink.requests);
    if (t1.cookies.length || t1.requests.length) {
      const kinds = new Set([...t1.cookies.map((c) => c.purpose), ...t1.requests.map((r) => r.purpose)]);
      report.findings.push({
        rule: RULES.COOKIE_ANTES,
        title: `Actividad de posible ${[...kinds].map((k) => (k === "analitica" ? "analítica" : "publicidad")).join(" y ")} antes de la elección`,
        fingerprint: fp("cookie-antes", home),
        url: home,
        device: "escritorio",
        evidence: {
          contexto: b1.found ? "Aviso de cookies visible y sin interactuar" : "No se observó aviso de cookies",
          cookies: t1.cookies.map((c) => ({ nombre: c.name, dominio: c.domain, finalidad: PURPOSE_LABEL[c.purpose], proveedor: c.vendor })),
          solicitudes: t1.requests.map((r) => ({ url: r.url, finalidad: PURPOSE_LABEL[r.purpose], proveedor: r.vendor })),
          pantalla: DESKTOP,
        },
        steps: [`Abrir ${home} en una ventana privada nueva (escritorio ${DESKTOP.width}×${DESKTOP.height})`, `Esperar ${L.observeMs} ms sin pulsar nada`, "Revisar cookies y solicitudes en las herramientas de desarrollo"],
        evidenceIds: shot1 ? [shot1] : [],
      });
    }
    const unknown = cookies1.filter((c) => c.purpose === "por_verificar");
    await closeContext(ctx1);

    if (b1.inIframe && !b1.found) {
      report.findings.push({ rule: RULES.COOKIE_IFRAME, fingerprint: fp("iframe", home), url: home, device: "escritorio", evidence: { nota: "Iframe con indicios de gestor de consentimiento" }, steps: [`Abrir ${home}`, "Inspeccionar el aviso de cookies"] });
      report.limitations.push("Aviso de cookies en iframe: escenarios de rechazo, aceptación y cambio no completados (prueba parcial).");
      report.status = "parcial";
    }

    /* -------------------------------------------- escenario 2: rechazar */
    let rejectLayer: "primera" | "segunda" | null = null;
    if (b1.found) {
      guard();
      input.onProgress?.("Escenario: rechazar");
      const sink = { requests: [] as ObservedRequest[] };
      const ctx2 = await newContext("escritorio", sink);
      const p2 = await ctx2.newPage();
      const n2 = await gotoWithRetry(p2, home);
      const notes: string[] = [];
      let status: ScenarioResult["status"] = "completado";
      if (n2.ok) {
        await p2.waitForTimeout(L.observeMs);
        const b2 = await detectBanner(p2);
        let shot2: string | null = null;
        if (b2.buttons.some((b) => b.kind === "rechazar")) rejectLayer = "primera";
        else if (b2.buttons.some((b) => b.kind === "configurar")) {
          await clickMarked(p2, "configurar");
          const b2b = await detectBanner(p2);
          report.observations.banner.secondLayer = b2b.buttons.filter((b) => b.kind !== "otro").map((b) => `${b.text} (${b.kind})`);
          if (b2b.buttons.some((b) => b.kind === "rechazar")) {
            rejectLayer = "segunda";
            shot2 = await saveShot(p2.locator("[data-radar-banner]").first(), "Aviso de cookies, segunda capa con «Rechazar» (escritorio)");
          }
        }
        if (rejectLayer) {
          const beforeClick = sink.requests.length;
          const cookiesBefore = new Set((await snapshotCookies(ctx2)).map((c) => `${c.name}@${c.domain}`));
          const clicked = await clickMarked(p2, "rechazar");
          const closed = clicked && (await bannerClosed(p2));
          if (!clicked) notes.push(`No se pudo completar la pulsación de «Rechazar» en la ${rejectLayer} capa; la persistencia no se evalúa`);
          else if (!closed) notes.push("Tras pulsar «Rechazar» el aviso siguió visible; la persistencia no se evalúa");
          else notes.push(`Se pulsó «Rechazar» en la ${rejectLayer} capa`);
          if (!closed) status = "parcial";
          await p2.waitForTimeout(L.observeMs);
          await p2.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
          await p2.waitForTimeout(L.observeMs);
          const b2r = await detectBanner(p2);
          const after = sink.requests.slice(beforeClick);
          const cookiesAfter = await snapshotCookies(ctx2);
          const newCookies = cookiesAfter.filter((c) => !cookiesBefore.has(`${c.name}@${c.domain}`));
          const t2 = trackingOf(newCookies, after);
          if (!closed) {
            // Sin confirmar que la elección se aplicó, no se informa de falta de persistencia.
          } else if (b2r.found) {
            notes.push("El aviso volvió a aparecer tras recargar");
            report.findings.push({ rule: RULES.COOKIE_RECHAZO_NO_PERSISTE, fingerprint: fp("persist", home), url: home, device: "escritorio", evidence: { tras_recarga: "Aviso visible de nuevo" }, steps: [`Abrir ${home} en una ventana privada nueva`, "Pulsar «Rechazar»", "Recargar la página"] });
          } else notes.push("El rechazo se mantuvo al recargar (no reapareció el aviso)");
          if (closed && (t2.cookies.length || t2.requests.length)) {
            report.findings.push({
              rule: RULES.COOKIE_TRAS_RECHAZO,
              fingerprint: fp("cookie-rechazo", home),
              url: home,
              device: "escritorio",
              evidence: {
                contexto: `Tras pulsar «Rechazar» (${rejectLayer} capa) y recargar`,
                cookies_nuevas: t2.cookies.map((c) => ({ nombre: c.name, dominio: c.domain, finalidad: PURPOSE_LABEL[c.purpose], proveedor: c.vendor })),
                solicitudes_nuevas: t2.requests.map((r) => ({ url: r.url, finalidad: PURPOSE_LABEL[r.purpose], proveedor: r.vendor })),
              },
              steps: [`Abrir ${home} en una ventana privada nueva`, rejectLayer === "segunda" ? "Pulsar «Configurar» y después «Rechazar»" : "Pulsar «Rechazar»", `Observar ${L.observeMs} ms, recargar y observar de nuevo`],
              evidenceIds: shot2 ? [shot2] : [],
            });
          }
          // Escenario 4: cambiar preferencias (en el mismo contexto, tras elegir).
          guard();
          const reopen = p2.locator("a, button").filter({ hasText: REOPEN_RE }).first();
          const changeNotes: string[] = [];
          let changeStatus: ScenarioResult["status"] = "completado";
          if ((await reopen.count()) > 0 && (await reopen.isVisible().catch(() => false))) {
            const tag = await reopen.evaluate((el) => (el.tagName === "A" ? (el as HTMLAnchorElement).getAttribute("href") ?? "" : "#boton"));
            if (tag && !tag.startsWith("#") && !tag.startsWith("javascript")) {
              changeNotes.push("El control de cookies enlaza a otra página; no se siguió para cambiar la elección");
              changeStatus = "parcial";
            } else {
              const reqsBefore = sink.requests.length;
              await reopen.click({ timeout: 3000 }).catch(() => undefined);
              await p2.waitForTimeout(400);
              const b4 = await detectBanner(p2);
              if (b4.found) {
                changeNotes.push("Se reabrió el panel de cookies desde un control visible");
                if (b4.buttons.some((b) => b.kind === "aceptar")) {
                  await clickMarked(p2, "aceptar");
                  await p2.waitForTimeout(L.observeMs);
                  const t4 = trackingOf([], sink.requests.slice(reqsBefore));
                  changeNotes.push(`Se cambió la elección a «Aceptar»; actividad de seguimiento observada después: ${t4.requests.length} solicitud(es)`);
                } else changeNotes.push("No se identificó «Aceptar» en el panel reabierto");
              } else {
                changeNotes.push("El control no abrió un panel reconocible");
                changeStatus = "parcial";
              }
            }
          } else {
            changeStatus = "parcial";
            changeNotes.push("No se localizó un control visible para cambiar la elección");
            report.findings.push({ rule: RULES.COOKIE_SIN_CAMBIO, fingerprint: fp("sin-cambio", home), url: home, device: "escritorio", evidence: { textos_buscados: "configuración / preferencias / gestionar cookies" }, steps: [`Abrir ${home}`, "Elegir una opción en el aviso", "Buscar un control para modificar la elección"] });
          }
          report.scenarios.push({ id: "cambiar", label: "Cambiar preferencias", device: "escritorio", status: changeStatus, notes: changeNotes });
        } else {
          status = "parcial";
          notes.push("No se localizó una opción inequívoca de rechazo");
          report.findings.push({ rule: RULES.COOKIE_SIN_RECHAZO, fingerprint: fp("sin-rechazo", home), url: home, device: "escritorio", evidence: { botones_primera_capa: b2.buttons.map((b) => b.text) }, steps: [`Abrir ${home}`, "Buscar «Rechazar» en el aviso y en «Configurar»"], evidenceIds: shot1 ? [shot1] : [] });
        }
        if (rejectLayer === "segunda" && b1.buttons.some((b) => b.kind === "aceptar")) {
          report.findings.push({
            rule: RULES.COOKIE_RECHAZO_SEGUNDA_CAPA,
            fingerprint: fp("segunda-capa", home),
            url: home,
            device: "escritorio",
            evidence: {
              observacion: "En escritorio, «Aceptar» estaba visible en la primera pantalla. «Rechazar» apareció al abrir «Configurar».",
              primera_capa: report.observations.banner.firstLayer,
              segunda_capa: report.observations.banner.secondLayer,
              pantalla: DESKTOP,
            },
            steps: [`Abrir ${home} en una ventana privada nueva (escritorio)`, "Observar los botones del aviso", "Pulsar «Configurar»"],
            evidenceIds: [shot1, ...report.evidence.filter((e) => e.label.includes("segunda capa")).map((e) => e.id)].filter(Boolean) as string[],
          });
        }
      } else {
        status = "fallido";
        notes.push(`La portada no respondió en este escenario (${n2.error ?? n2.status})`);
      }
      report.scenarios.push({ id: "rechazar", label: "Rechazar", device: "escritorio", status, notes, requests: dedupeReqs(sink.requests) });
      await closeContext(ctx2);

      /* -------------------------------------------- escenario 3: aceptar */
      guard();
      input.onProgress?.("Escenario: aceptar");
      const sink3 = { requests: [] as ObservedRequest[] };
      const ctx3 = await newContext("escritorio", sink3);
      const p3 = await ctx3.newPage();
      const n3 = await gotoWithRetry(p3, home);
      const notes3: string[] = [];
      let st3: ScenarioResult["status"] = "completado";
      if (n3.ok) {
        await p3.waitForTimeout(L.observeMs);
        await detectBanner(p3);
        if (await clickMarked(p3, "aceptar")) {
          await p3.waitForTimeout(L.observeMs);
          const c3 = await snapshotCookies(ctx3);
          const t3 = trackingOf(c3, sink3.requests);
          notes3.push(`Tras aceptar: ${t3.cookies.length} cookie(s) y ${t3.requests.length} solicitud(es) de posible seguimiento (comparación)`);
          for (const c of c3) if (c.purpose === "por_verificar" && !unknown.some((u) => u.name === c.name)) unknown.push(c);
        } else {
          st3 = "parcial";
          notes3.push("No se localizó «Aceptar» en la primera capa");
        }
      } else st3 = "fallido";
      report.scenarios.push({ id: "aceptar", label: "Aceptar (comparación)", device: "escritorio", status: st3, notes: notes3, requests: dedupeReqs(sink3.requests) });
      await closeContext(ctx3);
    } else {
      for (const [id, label] of [["rechazar", "Rechazar"], ["aceptar", "Aceptar (comparación)"], ["cambiar", "Cambiar preferencias"]] as const)
        report.scenarios.push({ id, label, device: "escritorio", status: "no_aplicable", notes: ["No se observó aviso de cookies"] });
    }

    if (unknown.length) {
      report.observations.cookies_unknown = unknown;
      report.findings.push({
        rule: RULES.COOKIE_DESCONOCIDA,
        fingerprint: fp("desconocidas", home, unknown.map((u) => u.name).sort().join(",")),
        url: home,
        device: "escritorio",
        evidence: { cookies: unknown.map((c) => ({ nombre: c.name, dominio: c.domain, finalidad: PURPOSE_LABEL[c.purpose] })) },
        steps: [`Abrir ${home}`, "Revisar las cookies en las herramientas de desarrollo"],
      });
    }

    /* ---------------------------- escenario 5: presentación y móvil */
    guard();
    input.onProgress?.("Vista móvil");
    const ctxM = await newContext("movil");
    const pm = await ctxM.newPage();
    const nm = await gotoWithRetry(pm, home);
    const notesM: string[] = [];
    if (nm.ok) {
      await pm.waitForTimeout(L.observeMs);
      const bm = await detectBanner(pm);
      if (bm.found) {
        const layerM = bm.buttons.filter((b) => b.kind !== "otro").map((b) => b.kind);
        notesM.push(`Botones en la primera capa (móvil): ${layerM.join(", ") || "ninguno reconocido"}`);
        const sameAsDesktop = JSON.stringify(layerM.sort()) === JSON.stringify(b1.buttons.filter((b) => b.kind !== "otro").map((b) => b.kind).sort());
        if (!sameAsDesktop) {
          notesM.push("La primera capa difiere de escritorio");
          await saveShot(pm.locator("[data-radar-banner]").first(), "Aviso de cookies, primera capa (móvil)");
        }
        // Cierra el aviso aceptando solo para medir el desbordamiento sin la capa encima.
      }
      const ov = await pm.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const docW = document.documentElement.scrollWidth;
        const wide = [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > vw + 2).length;
        return { vw, docW, wide };
      });
      if (ov.docW > ov.vw + 2) {
        const shot = await saveShot(pm, "Vista móvil con desbordamiento horizontal");
        report.findings.push({
          rule: RULES.FUNC_DESBORDAMIENTO, fingerprint: fp("overflow", home), url: home, device: "movil",
          evidence: { ancho_pantalla_px: ov.vw, ancho_documento_px: ov.docW, exceso_px: ov.docW - ov.vw },
          steps: [`Abrir ${home} en un móvil de ${MOBILE.width} px de ancho`, "Desplazar la página horizontalmente"],
          evidenceIds: shot ? [shot] : [],
        });
      } else if (ov.wide > 0) {
        report.observations.contained_overflow = true;
        notesM.push("Hay elementos más anchos que la pantalla dentro de un contenedor con desplazamiento propio (p. ej., un carrusel); la página no se desborda");
      }
      report.scenarios.push({ id: "presentacion_movil", label: "Presentación en móvil", device: "movil", status: "completado", notes: notesM });
    } else report.scenarios.push({ id: "presentacion_movil", label: "Presentación en móvil", device: "movil", status: "fallido", notes: [nm.error ?? `HTTP ${nm.status}`] });
    await closeContext(ctxM);

    /* --------------------------------------------- páginas informativas */
    guard();
    input.onProgress?.("Páginas de contacto, privacidad y aviso legal");
    const ctxP = await newContext("escritorio");
    const pp = await ctxP.newPage();
    await gotoWithRetry(pp, home);
    const homeLinks = await collectLinks(pp);
    const homeContent = await promoCheck(pp, startedAt);
    if (homeContent) {
      report.findings.push({
        rule: RULES.CONT_PROMO_VENCIDA, fingerprint: fp("promo", home, homeContent.fecha), url: home, device: "escritorio",
        evidence: { texto: homeContent.texto, fecha_limite: homeContent.fecha, fecha_prueba: startedAt.toISOString().slice(0, 10), elemento: homeContent.elemento },
        steps: [`Abrir ${home}`, `Localizar el texto «${homeContent.texto}»`],
      });
    }
    const pick = (re: RegExp) => homeLinks.find((l) => sameHost(l.href, home) && re.test(`${l.text} ${l.href}`));
    const targets: { kind: PageResult["kind"]; link: { href: string; text: string } | undefined }[] = [
      { kind: "contacto", link: pick(/contact/i) },
      { kind: "privacidad", link: pick(/privacidad|privacy|protecci[oó]n de datos/i) },
      { kind: "cookies", link: homeLinks.find((l) => sameHost(l.href, home) && /pol[ií]tica de cookies|cookies/i.test(l.text) && !/^#/.test(new URL(l.href).hash) && new URL(l.href).pathname !== new URL(home).pathname) },
      { kind: "aviso_legal", link: pick(/aviso legal|nota legal|informaci[oó]n legal|legal/i) },
    ];
    let visited = 1;
    const formFindings: string[] = [];
    for (const t of targets) {
      guard();
      if (!t.link) {
        report.pages.push({ kind: t.kind, url: "", status: null, ok: false, note: "No localizado en las páginas revisadas" });
        if (t.kind === "privacidad") report.findings.push({ rule: RULES.PRIV_NO_LOCALIZADA, fingerprint: fp("priv-nl", home), url: home, device: "escritorio", evidence: { paginas_revisadas: ["portada"] }, steps: [`Abrir ${home}`, "Buscar un enlace a la política de privacidad"] });
        if (t.kind === "aviso_legal") report.findings.push({ rule: RULES.LEGAL_NO_LOCALIZADO, fingerprint: fp("legal-nl", home), url: home, device: "escritorio", evidence: { paginas_revisadas: ["portada"] }, steps: [`Abrir ${home}`, "Buscar un enlace al aviso legal"] });
        continue;
      }
      if (visited >= L.maxPages) {
        report.observations.limits_hit.push("paginas");
        report.pages.push({ kind: t.kind, url: t.link.href, status: null, ok: false, note: "No revisada: límite de páginas" });
        continue;
      }
      visited++;
      const nav = await gotoWithRetry(pp, t.link.href);
      report.pages.push({ kind: t.kind, url: t.link.href, finalUrl: nav.finalUrl, status: nav.status, ok: nav.ok, note: nav.ok ? "Responde" : nav.error ?? `HTTP ${nav.status}`, transient: nav.transient });
      if (!nav.ok) {
        const rule = t.kind === "contacto" ? RULES.FUNC_CONTACTO : RULES.FUNC_ENLACE_LEGAL;
        report.findings.push({
          rule, fingerprint: fp(rule.id, t.link.href), url: t.link.href, device: "escritorio",
          title: t.kind === "contacto" ? undefined : `El enlace a ${t.kind === "privacidad" ? "la política de privacidad" : t.kind === "cookies" ? "la política de cookies" : "el aviso legal"} falla`,
          evidence: { enlace: t.link.text, desde: home, url: t.link.href, codigo_http: nav.status, error: nav.error ?? null, intentos: 2 },
          steps: [`Abrir ${home}`, `Pulsar el enlace «${t.link.text}»`, "Repetir tras unos segundos"],
        });
        continue;
      }
      const ctype = await pp.evaluate(() => document.contentType).catch(() => "");
      if (t.kind === "privacidad") {
        if (!/html/i.test(ctype)) {
          report.findings.push({ rule: RULES.PRIV_CONTENIDO, fingerprint: fp("priv-cont", nav.finalUrl), url: nav.finalUrl, device: "escritorio", status: "revision_manual", evidence: { nota: `Contenido ${ctype || "no HTML"}: pendiente de revisión` }, steps: [`Abrir ${nav.finalUrl}`] });
        } else {
          const text = await pp.locator("body").innerText({ timeout: 3000 }).catch(() => "");
          const sig = {
            responsable: fragment(text, /responsable/i),
            finalidad: fragment(text, /finalidad/i),
            derechos: fragment(text, /derechos|acceso, rectificaci[oó]n|supresi[oó]n|oposici[oó]n/i),
          };
          const missing = Object.entries(sig).filter(([, v]) => !v).map(([k]) => k);
          if (missing.length) {
            report.findings.push({
              rule: RULES.PRIV_CONTENIDO, fingerprint: fp("priv-cont", nav.finalUrl), url: nav.finalUrl, device: "escritorio",
              evidence: { no_localizado: missing, fragmentos_localizados: Object.fromEntries(Object.entries(sig).filter(([, v]) => v)) },
              steps: [`Abrir ${nav.finalUrl}`, `Buscar información sobre: ${missing.join(", ")}`],
            });
          }
        }
      }
      if (t.kind === "aviso_legal") {
        const text = await pp.locator("body").innerText({ timeout: 3000 }).catch(() => "");
        const nif = fragment(text, /\b(NIF|CIF)\b|\b[A-HJNP-SUVW]\d{7}[0-9A-J]\b|\b\d{8}[A-Z]\b/);
        const contacto = fragment(text, /@|tel[eé]fono|domicilio|direcci[oó]n/i);
        if (!nif || !contacto) {
          report.findings.push({
            rule: RULES.LEGAL_TITULAR, fingerprint: fp("legal-titular", nav.finalUrl), url: nav.finalUrl, device: "escritorio",
            evidence: { identificacion: nif ?? "No localizado en las páginas revisadas", medios_contacto: contacto ?? "No localizado en las páginas revisadas" },
            steps: [`Abrir ${nav.finalUrl}`, "Buscar NIF/CIF, domicilio y medios de contacto"],
          });
        }
      }
      formFindings.push(...(await formChecks(pp, nav.finalUrl, report, fp)));
    }
    // Formularios en la portada.
    await gotoWithRetry(pp, home);
    await formChecks(pp, home, report, fp);
    void formFindings;
    await closeContext(ctxP);

    const seenBlocked = new Set<string>();
    report.observations.blocked = report.observations.blocked.filter((b) => {
      const k = `${b.url}|${b.reason}`;
      return seenBlocked.has(k) ? false : (seenBlocked.add(k), true);
    });
    if (report.observations.blocked.length) {
      report.limitations.push(`La pasarela o la política de red bloquearon ${report.observations.blocked.length} solicitud(es) a destinos no admitidos.`);
    }
    if (report.observations.limits_hit.length) {
      report.limitations.push(`Se alcanzaron límites de la auditoría: ${[...new Set(report.observations.limits_hit)].join(", ")}.`);
      if (report.status === "completado") report.status = "parcial";
    }
    if (report.scenarios.some((s) => s.status === "parcial" || s.status === "fallido") && report.status === "completado") report.status = "parcial";
  } catch (err) {
    if (err instanceof Cancelled) {
      report.status = "cancelado";
      report.limitations.push("Auditoría cancelada por el usuario.");
    } else {
      report.status = report.findings.length || report.pages.length ? "parcial" : "fallido";
      report.limitations.push(`La auditoría se interrumpió: ${safeError(err)}`);
    }
  } finally {
    // Liberar contextos y navegador en todos los casos.
    for (const ctx of contexts) await ctx.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
  return report;
}

async function launchBrowser(input: AuditInput): Promise<Browser> {
  const args = [
    "--disable-quic",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--disable-background-networking",
    "--disable-features=DnsOverHttps,InterestFeedContentSuggestions",
    "--disable-sync",
    "--no-pings",
  ];
  const base = { headless: true, proxy: { server: input.gateUrl, bypass: "" }, args };
  try {
    return await chromium.launch({ ...base, chromiumSandbox: true });
  } catch (err) {
    // Sin sandbox solo se admite contra fixtures locales y con permiso explícito.
    if (input.mode === "fixtures" && input.allowNoSandbox) return chromium.launch({ ...base, chromiumSandbox: false });
    throw new Error(`No se pudo iniciar el navegador con sandbox: ${safeError(err)}`);
  }
}

function sameHost(a: string, b: string) {
  try {
    return new URL(a).host === new URL(b).host;
  } catch {
    return false;
  }
}

function dedupeReqs(reqs: ObservedRequest[]): ObservedRequest[] {
  const seen = new Set<string>();
  return reqs.filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true))).slice(0, 200);
}

function fragment(text: string, re: RegExp): string | null {
  const m = re.exec(text);
  if (!m) return null;
  const i = m.index;
  return text.slice(Math.max(0, i - 40), i + 100).replace(/\s+/g, " ").trim();
}

async function collectLinks(page: Page): Promise<{ href: string; text: string }[]> {
  return page
    .evaluate(() =>
      [...document.querySelectorAll("a[href]")].slice(0, 400).map((a) => ({ href: (a as HTMLAnchorElement).href, text: ((a as HTMLElement).innerText || "").trim().slice(0, 80) })),
    )
    .then((ls) => ls.filter((l) => /^https?:/.test(l.href)))
    .catch(() => []);
}

const MONTHS: Record<string, number> = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };

/** Promoción destacada con fecha límite vencida (solo en elementos destacados). */
async function promoCheck(page: Page, now: Date): Promise<{ texto: string; fecha: string; elemento: string } | null> {
  const items = await page
    .evaluate(() =>
      [...document.querySelectorAll("h1, h2, h3, strong, [class*=promo], [class*=oferta], [class*=hero], [class*=banner], [class*=destacad]")]
        .filter((el) => !/cookie/i.test(`${el.id} ${typeof el.className === "string" ? el.className : ""}`))
        .slice(0, 80)
        .map((el) => ({ tag: el.tagName.toLowerCase(), text: ((el as HTMLElement).innerText || "").replace(/\s+/g, " ").trim().slice(0, 200) })),
    )
    .catch(() => []);
  for (const it of items) {
    if (!/promoci|oferta|descuento|rebaja|hasta|v[aá]lid/i.test(it.text)) continue;
    let d: Date | null = null;
    const m1 = it.text.match(/(?:hasta|v[aá]lid[oa]s? hasta|finaliza|termina)\s+(?:el\s+)?(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/i);
    const m2 = it.text.match(/(?:hasta|v[aá]lid[oa]s? hasta|finaliza|termina)\s+(?:el\s+)?(\d{1,2}) de ([a-z]+) de (\d{4})/i);
    if (m1) d = new Date(Date.UTC(Number(m1[3]), Number(m1[2]) - 1, Number(m1[1])));
    else if (m2 && MONTHS[m2[2].toLowerCase()]) d = new Date(Date.UTC(Number(m2[3]), MONTHS[m2[2].toLowerCase()] - 1, Number(m2[1])));
    if (d && !isNaN(d.getTime()) && d.getTime() < now.getTime() - 86_400_000) return { texto: it.text, fecha: d.toISOString().slice(0, 10), elemento: it.tag };
  }
  return null;
}

async function formChecks(page: Page, url: string, report: AuditReport, fpFn: (...p: string[]) => string): Promise<string[]> {
  const forms = await page
    .evaluate(() =>
      [...document.querySelectorAll("form")]
        .filter((f) => f.querySelector("textarea, input[type=email], input[type=tel], input[type=text]"))
        .slice(0, 5)
        .map((f, i) => {
          const container = f.parentElement ?? f;
          const text = ((container as HTMLElement).innerText || "").replace(/\s+/g, " ");
          const privacy = /privacidad|protecci[oó]n de datos|responsable del tratamiento|RGPD/i.test(text);
          const prechecked = [...f.querySelectorAll("input[type=checkbox]")]
            .filter((c) => (c as HTMLInputElement).defaultChecked || (c as HTMLInputElement).checked)
            .map((c) => {
              const id = c.getAttribute("id");
              const lab = (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) || c.closest("label");
              return ((lab as HTMLElement | null)?.innerText || "").trim().slice(0, 160);
            })
            .filter((t) => /publicidad|comunicaciones comerciales|newsletter|ofertas|promociones|bolet[ií]n/i.test(t));
          return { i, privacy, prechecked };
        }),
    )
    .catch(() => []);
  const ids: string[] = [];
  for (const f of forms) {
    if (!f.privacy) {
      const fpv = fpFn("form-aviso", url, String(f.i));
      if (!report.findings.some((x) => x.fingerprint === fpv)) {
        report.findings.push({ rule: RULES.PRIV_FORM_SIN_AVISO, fingerprint: fpv, url, device: "escritorio", evidence: { formulario: `Formulario n.º ${f.i + 1} de la página`, aviso_localizado: false }, steps: [`Abrir ${url}`, "Revisar el formulario y su entorno sin rellenarlo"] });
        ids.push(fpv);
      }
    }
    for (const label of f.prechecked) {
      const fpc = fpFn("premarcada", url, label);
      if (!report.findings.some((x) => x.fingerprint === fpc)) {
        report.findings.push({ rule: RULES.PRIV_PREMARCADA, fingerprint: fpc, url, device: "escritorio", evidence: { etiqueta: label, marcada_por_defecto: true }, steps: [`Abrir ${url}`, "Observar la casilla sin modificarla"] });
      }
    }
  }
  return ids;
}
