import { detectPresence } from "@/scan/presence";
import type { DB } from "@/server/db";
import type { WebSearchProvider } from "@/providers/types";
import type { GateFetchResult } from "@/net/fetchViaGate";
import { classifyUrl, URL_KIND_LABEL } from "./classifyUrl";
import { hasForm, links, pageTitle, visibleText, EMAIL_IN_TEXT, PHONE_IN_TEXT } from "./html";
import { addressKey, isRoleEmail, nameTokens, normalizeEmail, normalizePhone, stripAccents } from "@/domain/normalize";
import {
  getBusiness,
  listCandidates,
  saveCandidate,
  saveResolution,
  upsertContact,
  getSource,
  WEB_SOURCE_ID,
  type BusinessRow,
} from "@/server/repo";
import type { WebStatus } from "@/domain/labels";

export type Fetcher = (url: string) => Promise<GateFetchResult>;

/** Variantes de un dominio adivinado: con «www.» y por http. */
export function guessedVariants(url: string): string[] {
  const u = new URL(url);
  const host = u.hostname.startsWith("www.") ? u.hostname.slice(4) : u.hostname;
  return [`https://www.${host}/`, `http://${host}/`, `http://www.${host}/`].filter((v) => v !== url);
}

export interface ResolveDeps {
  db: DB;
  webSearch: WebSearchProvider | null;
  /** null si las visitas a webs están deshabilitadas en este entorno. */
  fetcher: Fetcher | null;
  fetchDisabledReason?: string;
  /** Analiza también la presencia digital (escáner por municipio). */
  presence?: boolean;
}

interface Signal {
  tipo: "telefono" | "direccion" | "codigo_postal" | "localidad" | "nombre" | "enlace_fuente";
  detalle: string;
  peso: number;
}

interface Consulted {
  fuente: string;
  resultado: string;
  fecha: string;
}

export interface ResolveResult {
  status: WebStatus;
  officialUrl: string | null;
  locationUrl: string | null;
  reason: string;
}

const now = () => new Date().toISOString();

/** Señales de pertenencia de una página al negocio. Un nombre parecido solo pesa 1. */
export function scorePage(b: Pick<BusinessRow, "name" | "phone_raw" | "address" | "postal_code"> & { locality?: string | null }, html: string): { score: number; signals: Signal[] } {
  const text = visibleText(html);
  const textNorm = stripAccents(text.toLowerCase());
  const signals: Signal[] = [];
  const phone = b.phone_raw ? normalizePhone(b.phone_raw) : null;
  if (phone) {
    const digits = phone.slice(3);
    const pageDigits = text.replace(/[^\d]/g, " ") + " " + html.replace(/[^\d]/g, "");
    const telLinks = links(html, "http://x.invalid/").filter((l) => l.href.startsWith("tel:")).map((l) => normalizePhone(l.href.slice(4)));
    if (telLinks.includes(phone) || pageDigits.replace(/\s/g, "").includes(digits)) {
      signals.push({ tipo: "telefono", detalle: `El teléfono ${b.phone_raw} aparece en la página`, peso: 3 });
    }
  }
  if (b.address) {
    const ak = addressKey(b.address);
    const pageAk = addressKey(text);
    if (ak && pageAk.includes(ak)) signals.push({ tipo: "direccion", detalle: `La dirección «${b.address}» aparece en la página`, peso: 3 });
  }
  if (b.postal_code && text.includes(b.postal_code)) signals.push({ tipo: "codigo_postal", detalle: `El código postal ${b.postal_code} aparece en la página`, peso: 1 });
  if (b.locality) {
    const loc = stripAccents(b.locality.toLowerCase()).trim();
    if (loc.length >= 3 && textNorm.includes(loc)) signals.push({ tipo: "localidad", detalle: `La localidad «${b.locality}» aparece en la página`, peso: 1 });
  }
  const tokens = nameTokens(b.name.replace(/\(fictici[oa]\)/i, ""));
  const title = stripAccents(pageTitle(html).toLowerCase());
  if (tokens.length && tokens.every((t) => title.includes(t) || textNorm.includes(t))) {
    signals.push({ tipo: "nombre", detalle: "El nombre comercial coincide con el de la página", peso: 1 });
  }
  return { score: signals.reduce((s, x) => s + x.peso, 0), signals };
}

/** Teléfonos españoles visibles en la página (normalizados). */
export function pagePhones(html: string): string[] {
  const found = new Set<string>();
  for (const l of links(html, "http://x.invalid/")) if (l.href.startsWith("tel:")) {
    const n = normalizePhone(l.href.slice(4));
    if (n) found.add(n);
  }
  for (const m of visibleText(html).match(PHONE_IN_TEXT) ?? []) {
    const n = normalizePhone(m);
    if (n) found.add(n);
  }
  return [...found];
}

/** Atribución: teléfono o dirección coincidentes, junto al nombre. */
function decide(signals: Signal[], conflictingPhone: boolean): "aceptado" | "dudoso" | "descartado" {
  const has = (t: Signal["tipo"]) => signals.some((s) => s.tipo === t);
  if ((has("telefono") || has("direccion")) && has("nombre")) return "aceptado";
  if (has("telefono") && has("direccion")) return "aceptado";
  // Mismo nombre en una web de la misma zona (CP o localidad) y sin otro teléfono.
  if (has("nombre") && (has("codigo_postal") || has("localidad")) && !conflictingPhone) return "aceptado";
  // Homónimo: la página publica otro teléfono y no coincide la dirección.
  if (conflictingPhone && !has("telefono") && !has("direccion")) return "descartado";
  if (has("nombre") || has("telefono") || has("direccion")) return "dudoso";
  return "descartado";
}

export async function resolveBusinessWeb(deps: ResolveDeps, businessId: number): Promise<ResolveResult> {
  const { db } = deps;
  const b = getBusiness(db, businessId);
  if (!b) throw new Error("Negocio no encontrado");
  const consulted: Consulted[] = [];
  let incompleteReason: string | null = null;

  // 1) Enlace aportado por la fuente.
  const candidateUrls = new Map<string, "fuente" | "buscador" | "manual">();
  if (b.source_url) {
    const kind = classifyUrl(b.source_url);
    if (kind === "web") candidateUrls.set(b.source_url, "fuente");
    else {
      saveCandidate(db, {
        business_id: b.id, url: b.source_url, origin: "fuente", url_kind: kind, signals: [], score: 0,
        decision: "descartado", decision_reason: `${URL_KIND_LABEL[kind]}: no cuenta por sí solo como web oficial`, decided_by: "automatico",
      });
    }
    consulted.push({ fuente: `Enlace de la fuente (${b.source_label})`, resultado: URL_KIND_LABEL[kind], fecha: now() });
  } else {
    consulted.push({ fuente: `Fuente (${b.source_label})`, resultado: "No aporta enlace web", fecha: now() });
  }

  // 2) Decisiones manuales previas: se respetan siempre.
  const manual = listCandidates(db, b.id).filter((c) => c.decided_by === "manual");
  const manualAccepted = manual.find((c) => c.decision === "aceptado");
  const manualRejected = new Set(manual.filter((c) => c.decision === "descartado").map((c) => c.url));

  // 3) Buscador web permitido (si existe y no hay decisión manual de aceptación).
  if (!manualAccepted) {
    if (deps.webSearch) {
      const r = await deps.webSearch.find({ name: b.name, locality: b.locality, postalCode: b.postal_code, phone: b.phone_raw });
      if (r.kind === "no_disponible") {
        incompleteReason = r.reason;
        consulted.push({ fuente: deps.webSearch.label, resultado: `No disponible: ${r.reason}`, fecha: now() });
      } else {
        consulted.push({ fuente: deps.webSearch.label, resultado: `${r.urls.length} candidato(s)`, fecha: now() });
        for (const u of r.urls.slice(0, 12)) if (!candidateUrls.has(u) && classifyUrl(u) === "web") candidateUrls.set(u, "buscador");
      }
    } else {
      consulted.push({ fuente: "Buscador web", resultado: "No hay buscador permitido configurado", fecha: now() });
    }
  }

  // La ficha de Google la mantiene el propio negocio: su web cuenta como declarada aunque no se visite.
  const trustedProfile = b.source_id === "google";
  // Web indicada por la fuente (Google u OpenStreetMap): si la página responde, se acepta salvo indicio de otro negocio.
  const sourceDeclares = b.source_id === "google" || b.source_id === "osm" || b.source_id === "overture";

  const guessed = (origin: string) => origin === "buscador" && deps.webSearch?.id === "dominios";

  // 4) Contraste de candidatos visitando la página.
  let accepted: { url: string; locationUrl: string | null; html: string } | null = null;
  let anyDoubtful = false;
  let inaccessible: string | null = null;
  const deadDeclared: string[] = [];

  const toCheck: [string, "fuente" | "buscador" | "manual"][] = manualAccepted
    ? [[manualAccepted.url, "manual"]]
    : [...candidateUrls.entries()].filter(([u]) => !manualRejected.has(u));

  for (const [url, origin] of toCheck) {
    if (!deps.fetcher) {
      if (manualAccepted || (origin === "fuente" && trustedProfile)) {
        accepted = { url, locationUrl: null, html: "" };
      } else {
        anyDoubtful = true;
        saveCandidate(db, {
          business_id: b.id, url, origin, url_kind: "web", signals: [], score: 0, decision: "dudoso",
          decision_reason: `No se pudo contrastar: ${deps.fetchDisabledReason ?? "visitas deshabilitadas"}`, decided_by: "automatico",
        });
      }
      continue;
    }
    let res = await deps.fetcher(url);
    if (!res.ok && !res.blocked && (res.status === null || res.status >= 500)) res = await deps.fetcher(url); // un único reintento
    // Dominio adivinado: muchas webs solo funcionan con «www.» (el certificado del dominio sin www falla) o solo por http.
    if (!res.ok && guessed(origin) && res.status === null) {
      for (const alt of guessedVariants(url)) {
        const r2 = await deps.fetcher(alt);
        consulted.push({ fuente: `Visita a ${alt}`, resultado: r2.ok ? `HTTP ${r2.status}` : `${r2.error ?? `HTTP ${r2.status}`}`, fecha: now() });
        if (r2.ok || r2.status !== null) { res = r2; break; }
      }
    }
    consulted.push({ fuente: `Visita a ${url}`, resultado: res.ok ? `HTTP ${res.status}` : `${res.error ?? `HTTP ${res.status}`}`, fecha: now() });
    if (!res.ok) {
      const err = res.error ?? `HTTP ${res.status}`;
      if (guessed(origin)) {
        // El dominio existe y responde, pero no deja leer la página (p. ej. 403 a visitantes automáticos): no se puede afirmar que no tenga web.
        const answers = res.status !== null && res.status !== 404 && res.status !== 410 && res.status < 500;
        if (answers) anyDoubtful = true;
        saveCandidate(db, {
          business_id: b.id, url: res.finalUrl || url, origin, url_kind: "web", signals: [], score: 0, decision: answers ? "dudoso" : "descartado",
          decision_reason: answers ? `La web existe pero no se pudo leer (${err}): revísala a mano` : "El dominio no existe o no responde", decided_by: "automatico",
        });
        continue;
      }
      // La web que daba la fuente ya no existe (el dominio no resuelve): no cuenta como web del negocio.
      if (!manualAccepted && origin === "fuente" && (res.blocked || (res.status === null && /tunnel|proxy|resolver el nombre|ENOTFOUND|EAI_AGAIN|no existe/i.test(err)))) {
        saveCandidate(db, {
          business_id: b.id, url, origin, url_kind: "web", signals: [], score: 0, decision: "descartado",
          decision_reason: `La web que indicaba ${b.source_label} ya no existe (el dominio no responde)`, decided_by: "automatico",
        });
        deadDeclared.push(new URL(url).host);
        continue;
      }
      if (manualAccepted || (origin === "fuente" && sourceDeclares)) {
        inaccessible = `${err} en 2 intentos`;
        accepted = { url, locationUrl: null, html: "" };
      } else {
        anyDoubtful = true;
        saveCandidate(db, {
          business_id: b.id, url, origin, url_kind: "web", signals: [], score: 0, decision: "dudoso",
          decision_reason: `No se pudo visitar para contrastar (${err})`, decided_by: "automatico",
        });
      }
      continue;
    }
    let { score, signals } = scorePage(b, res.body);
    let locationUrl: string | null = null;
    // Sucursales: buscar una página de ubicación con la dirección de este negocio.
    if (!signals.some((s) => s.tipo === "direccion") && b.address) {
      const locLinks = links(res.body, res.finalUrl)
        .filter((l) => /centro|sucursal|local|tienda|ubicaci|sede/i.test(l.href + " " + l.text))
        .filter((l) => sameSite(l.href, res.finalUrl))
        .slice(0, 6);
      for (const l of locLinks) {
        const lr = await deps.fetcher(l.href);
        if (!lr.ok) continue;
        const s2 = scorePage(b, lr.body);
        if (s2.signals.some((s) => s.tipo === "direccion")) {
          locationUrl = lr.finalUrl;
          signals = [...signals, ...s2.signals.filter((s) => s.tipo === "direccion").map((s) => ({ ...s, detalle: `${s.detalle} (página de la sucursal)` }))];
          score += 3;
          break;
        }
      }
    }
    const ownPhone = b.phone_raw ? normalizePhone(b.phone_raw) : null;
    const phones = pagePhones(res.body);
    const conflictingPhone = !!ownPhone && phones.length > 0 && !phones.includes(ownPhone);
    let decision = manualAccepted ? "aceptado" : decide(signals, conflictingPhone);
    const declaredOk = !manualAccepted && origin === "fuente" && sourceDeclares && !conflictingPhone && decision !== "aceptado";
    if (declaredOk) decision = "aceptado";
    // Un dominio adivinado solo cuenta si se confirma; si no, se descarta (no queda «por verificar»).
    if (guessed(origin) && decision === "dudoso") decision = "descartado";
    saveCandidate(db, {
      business_id: b.id, url, origin, url_kind: "web", signals, score, decision,
      decision_reason:
        decision === "aceptado"
          ? manualAccepted ? "Decisión manual previa" : declaredOk ? `Web indicada en la ficha de ${b.source_label} y la página responde` : "Coinciden el nombre y datos del negocio (teléfono, dirección, CP o localidad)"
          : decision === "dudoso"
            ? "Hay coincidencias parciales, pero no bastan para atribuirla"
            : conflictingPhone
              ? "La página publica otro teléfono y otra dirección: probablemente es un negocio homónimo"
              : "No coinciden teléfono, dirección ni nombre: probablemente es otro negocio",
      decided_by: manualAccepted ? "manual" : "automatico",
    });
    if (decision === "aceptado" && !accepted) accepted = { url: guessed(origin) ? res.finalUrl : url, locationUrl, html: res.body };
    if (decision === "dudoso") anyDoubtful = true;
  }

  // 5) Estado final.
  let result: ResolveResult;
  if (accepted && inaccessible) {
    result = { status: "inaccesible", officialUrl: accepted.url, locationUrl: null, reason: `Web atribuida, pero no respondió: ${inaccessible}` };
  } else if (accepted) {
    result = {
      status: "encontrada",
      officialUrl: accepted.url,
      locationUrl: accepted.locationUrl,
      reason: manualAccepted
        ? "Confirmada manualmente por el usuario"
        : !deps.fetcher && trustedProfile
          ? "Web declarada en la ficha de Google del negocio (no se ha visitado)"
          : "Atribución respaldada por las señales registradas",
    };
  } else if (anyDoubtful) {
    result = { status: "sin_verificar", officialUrl: null, locationUrl: null, reason: "Existe al menos un candidato, pero falta evidencia de que pertenezca al negocio" };
  } else if (trustedProfile && candidateUrls.size === 0) {
    result = {
      status: "sin_web", officialUrl: null, locationUrl: null,
      reason: b.source_url ? "No tiene web: su ficha de Google solo enlaza a una red social o directorio" : "No tiene web: su ficha de Google no indica ninguna",
    };
  } else if (incompleteReason) {
    result = { status: "incompleta", officialUrl: null, locationUrl: null, reason: incompleteReason };
  } else if (!deps.webSearch && candidateUrls.size === 0 && deps.fetcher === null) {
    result = { status: "incompleta", officialUrl: null, locationUrl: null, reason: "No hay buscador web permitido configurado y la fuente no aporta web" };
  } else {
    const tried = toCheck.filter(([, o]) => guessed(o)).map(([u]) => new URL(u).host);
    result = {
      status: "sin_web", officialUrl: null, locationUrl: null,
      reason: deps.webSearch?.id === "dominios"
        ? `No tiene web: ${deadDeclared.length ? `la web que indicaba ${b.source_label} (${deadDeclared.join(", ")}) ya no existe` : `la ficha de ${b.source_label} no indica ninguna`} y no existe web con su nombre en ${tried.length} dominios probados, con y sin «www.» (${tried.slice(0, 6).join(", ")}${tried.length > 6 ? "…" : ""})`
        : "La búsqueda prevista terminó sin un candidato atribuible",
    };
  }
  saveResolution(db, {
    business_id: b.id,
    status: result.status,
    official_url: result.officialUrl,
    location_url: result.locationUrl,
    reason: result.reason,
    last_error: inaccessible,
    sources: consulted,
  });

  // 6) Contactos publicados en la web oficial (portada y página de contacto).
  if (result.status === "encontrada" && deps.fetcher && accepted) {
    await collectWebContacts(deps, b, accepted.url, accepted.html, accepted.locationUrl);
  }
  // 7) Presencia digital (WhatsApp, reservas/citas, chat, formulario, correo) en portada y una página de contacto o reservas.
  if (deps.presence && result.status === "encontrada" && deps.fetcher && accepted && accepted.html) {
    const pages = [{ url: accepted.url, html: accepted.html }];
    const extra = links(accepted.html, accepted.url).find((l) => sameSite(l.href, accepted!.url) && /contact|reserv|cita|booking|appointment/i.test(l.href + " " + l.text));
    if (extra) {
      const r = await deps.fetcher(extra.href);
      if (r.ok) pages.push({ url: r.finalUrl, html: r.body });
    }
    const p = detectPresence(pages);
    db.prepare(
      `INSERT INTO web_presence (business_id, url, whatsapp, booking, chat, form, email, evidence, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(business_id) DO UPDATE SET url = excluded.url, whatsapp = excluded.whatsapp, booking = excluded.booking, chat = excluded.chat,
         form = excluded.form, email = excluded.email, evidence = excluded.evidence, checked_at = excluded.checked_at`,
    ).run(b.id, accepted.url, p.whatsapp ? 1 : 0, p.booking ? 1 : 0, p.chat ? 1 : 0, p.form ? 1 : 0, p.email, JSON.stringify(p.evidence), now());
  } else if (deps.presence && result.status !== "encontrada") {
    db.prepare("DELETE FROM web_presence WHERE business_id = ?").run(b.id);
  }
  return result;
}

function sameSite(a: string, b: string) {
  try {
    return new URL(a).host === new URL(b).host;
  } catch {
    return false;
  }
}

async function collectWebContacts(deps: ResolveDeps, b: BusinessRow, url: string, homeHtml: string, locationUrl: string | null) {
  const { db } = deps;
  // Un único reintento ante errores transitorios (5xx o sin respuesta).
  const get = async (u: string) => {
    const r = await deps.fetcher!(u);
    return !r.ok && !r.blocked && (r.status === null || r.status >= 500) ? deps.fetcher!(u) : r;
  };
  const allowExport = !!getSource(db, WEB_SOURCE_ID)?.allow_export;
  const pages: { url: string; html: string }[] = [{ url, html: homeHtml }];
  if (locationUrl && deps.fetcher) {
    const r = await get(locationUrl);
    if (r.ok) pages.push({ url: r.finalUrl, html: r.body });
  }
  const contactLink = links(homeHtml, url).find((l) => /contact/i.test(l.text + " " + l.href) && sameSite(l.href, url));
  if (contactLink && deps.fetcher) {
    const r = await get(contactLink.href);
    if (r.ok) pages.push({ url: r.finalUrl, html: r.body });
  }
  const officialHost = new URL(url).hostname.replace(/^www\./, "");
  for (const p of pages) {
    const ls = links(p.html, p.url);
    for (const l of ls) {
      if (l.href.toLowerCase().startsWith("tel:")) {
        const n = normalizePhone(l.href.slice(4));
        if (n) upsertContact(db, { businessId: b.id, kind: "telefono", raw: l.href.slice(4), normalized: n, sourceLabel: "Web oficial", sourceUrl: p.url, origin: "observado", verification: "verificado_en_web", allowExport });
      }
    }
    const emails = new Set<string>();
    for (const l of ls) if (l.href.toLowerCase().startsWith("mailto:")) emails.add(l.href);
    for (const m of visibleText(p.html).match(EMAIL_IN_TEXT) ?? []) emails.add(m);
    for (const e of emails) {
      const n = normalizeEmail(e);
      if (!n) continue;
      const domain = n.split("@")[1];
      // Solo buzones de empresa: rol comercial reconocible y dominio del negocio.
      // Nunca se adivinan correos ni se guardan direcciones personales de empleados.
      if (!isRoleEmail(n) || !(domain === officialHost || domain.endsWith(`.${officialHost}`))) continue;
      upsertContact(db, { businessId: b.id, kind: "correo", raw: e.replace(/^mailto:/i, ""), normalized: n, sourceLabel: "Web oficial", sourceUrl: p.url, origin: "observado", verification: "verificado_en_web", allowExport });
    }
    if (hasForm(p.html)) {
      // Solo se guarda la URL del formulario: nunca se rellena ni se envía.
      upsertContact(db, { businessId: b.id, kind: "formulario", raw: p.url, normalized: p.url, sourceLabel: "Web oficial", sourceUrl: p.url, origin: "observado", verification: "verificado_en_web", allowExport });
    }
  }
}
