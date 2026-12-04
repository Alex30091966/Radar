/**
 * Clientes de OpenStreetMap para el escáner: Nominatim (buscar el municipio) y Overpass
 * (comercios dentro de su término municipal). Servidores públicos de uso razonable:
 * User-Agent identificable, pocas consultas y servidores alternativos si uno falla.
 */
export interface OsmClientOptions {
  overpassEndpoints: string[];
  nominatimSearchUrl: string;
  userAgent: string;
  fetchImpl?: typeof fetch;
  /** Pausa base entre reintentos a Nominatim (ms). */
  retryDelayMs?: number;
}

export interface Place {
  name: string;
  displayName: string;
  relationId: number | null;
  lat: number;
  lon: number;
  bbox: [number, number, number, number] | null; // sur, oeste, norte, este
  population: number | null;
}

export interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const hostOf = (u: string) => { try { return new URL(u).host; } catch { return u; } };

function inSpain(lat: number, lon: number) {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= 27 && lat <= 44.5 && lon >= -18.5 && lon <= 4.5;
}

interface NominatimRow {
  osm_type?: string; osm_id?: number; lat?: string; lon?: string; name?: string; display_name?: string;
  class?: string; category?: string; type?: string; addresstype?: string; boundingbox?: string[]; extratags?: Record<string, string>;
}

function toPlace(r: NominatimRow): Place | null {
  const lat = Number(r.lat), lon = Number(r.lon);
  if (!inSpain(lat, lon)) return null;
  const bb = r.boundingbox?.map(Number);
  const pop = Number(r.extratags?.population);
  return {
    name: (r.name || r.display_name?.split(",")[0] || "").slice(0, 120),
    displayName: (r.display_name ?? "").slice(0, 300),
    relationId: r.osm_type === "relation" && Number.isInteger(r.osm_id) ? r.osm_id! : null,
    lat, lon,
    bbox: bb && bb.length === 4 && bb.every(Number.isFinite) ? [bb[0], bb[2], bb[1], bb[3]] : null,
    population: Number.isFinite(pop) && pop > 0 ? Math.round(pop) : null,
  };
}

/** Elige el término municipal: un límite administrativo con relación, si existe. */
function pick(rows: NominatimRow[], strict = false): Place | null {
  const admin = rows.find((r) => r.osm_type === "relation" && (r.class ?? r.category) === "boundary" && r.type === "administrative");
  const settlement = rows.find((r) => ["city", "town", "village", "municipality", "hamlet", "suburb"].includes(r.addresstype ?? r.type ?? ""));
  if (strict && !admin && !settlement) return null;
  return toPlace(admin ?? settlement ?? rows[0] ?? {});
}

export class MunicipalityLookupError extends Error {}

/** Patrón Overpass (regex) que acepta el nombre con otras vocales o acentos y grafías ny/ñ, l·l/ll, ç/c. */
export function looseNamePattern(name: string): string | null {
  const base = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9·' -]/g, "").replace(/\s+/g, " ").trim();
  if (base.length < 3 || base.length > 60) return null;
  const V = "[aeiouàáèéíïòóúü]";
  let out = "";
  for (let i = 0; i < base.length; i++) {
    const ch = base[i], next = base[i + 1];
    if ((ch === "n" && next === "y")) { out += "(ny|ñ|n)"; i++; continue; }
    if (ch === "l" && (next === "l" || next === "·")) { out += "(l·l|ll|l)"; i += next === "·" ? 2 : 1; continue; }
    if ("aeiou".includes(ch)) { out += `${V}{0,2}`; continue; }
    if (ch === "n") { out += "(n|ñ|ny)"; continue; }
    if (ch === "c") { out += "[cç]"; continue; }
    if (ch === " " || ch === "-") { out += "[ -]"; continue; }
    if (ch === "'" ) { out += "'?"; continue; }
    out += ch;
    if (/[a-z]/.test(ch) && next && !"aeiou ".includes(next) && !"aeiou".includes(ch)) out += `${V}?`;
  }
  return out;
}

export function createOsmClient(o: OsmClientOptions) {
  const doFetch = o.fetchImpl ?? fetch;

  /** Llama a Nominatim; si falla (red, 429, 5xx) lanza MunicipalityLookupError tras dos reintentos. */
  async function nominatim(url: URL): Promise<NominatimRow[] | NominatimRow | null> {
    let last = "";
    for (let i = 0; i < 3; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, (o.retryDelayMs ?? 2000) * i));
      try {
        const r = await doFetch(url.toString(), { headers: { "user-agent": o.userAgent, accept: "application/json", "accept-language": "es" }, redirect: "error", signal: AbortSignal.timeout(20_000) });
        if (!r.ok) { last = `HTTP ${r.status}`; continue; }
        return JSON.parse(await r.text());
      } catch (e) {
        last = e instanceof SyntaxError ? "respuesta no válida" : "sin conexión";
      }
    }
    throw new MunicipalityLookupError(`El buscador de municipios de OpenStreetMap no responde ahora (${last}). Vuelve a intentarlo en unos minutos.`);
  }

  /**
   * Alternativa a Nominatim: el término municipal por nombre en Overpass, tolerando vocales, acentos y
   * grafías castellanas/catalanas («Codinas» → «Codines», «Montornes» → «Montornès», «Lerida» ≠ no).
   */
  async function municipalityByOverpass(name: string, overpass: (q: string) => Promise<{ elements: OverpassElement[] } | { error: string }>): Promise<Place | null> {
    const pattern = looseNamePattern(name);
    if (!pattern) return null;
    const q = `[out:json][timeout:40];area["ISO3166-2"="ES-CT"]->.es;rel(area.es)["boundary"="administrative"]["admin_level"="8"]["name"~"^${pattern}$",i];out tags center 5;`;
    const data = await overpass(q);
    if ("error" in data || data.elements.length === 0) return null;
    const el = data.elements[0];
    const lat = el.center?.lat ?? el.lat, lon = el.center?.lon ?? el.lon;
    if (lat == null || lon == null || !inSpain(lat, lon)) return null;
    const pop = Number(el.tags?.population);
    return { name: el.tags?.name ?? name, displayName: el.tags?.name ?? name, relationId: el.id, lat, lon, bbox: null, population: Number.isFinite(pop) && pop > 0 ? pop : null };
  }

  return {
    async findMunicipality(query: string): Promise<Place | null> {
      const u = new URL(o.nominatimSearchUrl);
      u.searchParams.set("q", query);
      u.searchParams.set("countrycodes", "es");
      u.searchParams.set("format", "jsonv2");
      u.searchParams.set("extratags", "1");
      u.searchParams.set("limit", "8");
      // Radar trabaja solo en Cataluña: se limita la búsqueda a su territorio.
      u.searchParams.set("viewbox", "0.15,42.87,3.35,40.52");
      u.searchParams.set("bounded", "1");
      let rows: NominatimRow[] | NominatimRow | null = null;
      let lookupError: MunicipalityLookupError | null = null;
      try { rows = await nominatim(u); } catch (e) { if (e instanceof MunicipalityLookupError) lookupError = e; else throw e; }
      const found = Array.isArray(rows) && rows.length ? pick(rows, true) : null;
      if (found) return found;
      // Sin respuesta útil de Nominatim: se busca el término municipal directamente en OpenStreetMap.
      const alt = await municipalityByOverpass(query, (q) => this.overpass(q));
      if (alt) return alt;
      if (lookupError) throw lookupError;
      return Array.isArray(rows) && rows.length ? pick(rows) : null;
    },

    /** Caja [sur, oeste, norte, este] de una relación (límite municipal) según Nominatim. */
    async relationBbox(relationId: number): Promise<[number, number, number, number] | null> {
      const u = new URL(o.nominatimSearchUrl.replace(/\/search\/?$/, "/lookup"));
      u.searchParams.set("osm_ids", `R${relationId}`);
      u.searchParams.set("format", "jsonv2");
      try {
        const rows = await nominatim(u);
        const r = Array.isArray(rows) ? rows[0] : null;
        const bb = r?.boundingbox?.map(Number);
        return bb && bb.length === 4 && bb.every(Number.isFinite) ? [bb[0], bb[2], bb[1], bb[3]] : null;
      } catch {
        return null;
      }
    },

    /** Centro de un código postal (Nominatim). */
    async postalCodeCenter(cp: string): Promise<{ lat: number; lon: number } | null> {
      const u = new URL(o.nominatimSearchUrl);
      u.searchParams.set("postalcode", cp);
      u.searchParams.set("countrycodes", "es");
      u.searchParams.set("format", "jsonv2");
      u.searchParams.set("limit", "1");
      const rows = await nominatim(u);
      const r = Array.isArray(rows) ? rows[0] : null;
      const lat = Number(r?.lat), lon = Number(r?.lon);
      return r && inSpain(lat, lon) ? { lat, lon } : null;
    },

    async municipalityAt(lat: number, lon: number): Promise<Place | null> {
      if (!inSpain(lat, lon)) return null;
      const u = new URL(o.nominatimSearchUrl.replace(/\/search\/?$/, "/reverse"));
      u.searchParams.set("lat", lat.toFixed(5));
      u.searchParams.set("lon", lon.toFixed(5));
      u.searchParams.set("zoom", "10");
      u.searchParams.set("format", "jsonv2");
      u.searchParams.set("extratags", "1");
      const row = await nominatim(u);
      if (!row || Array.isArray(row)) return null;
      const p = toPlace(row);
      // Para el término municipal completo, se busca de nuevo por su nombre.
      if (p && !p.relationId && p.name) return (await this.findMunicipality(p.name)) ?? p;
      return p;
    },

    /** Ejecuta una consulta Overpass probando los servidores en orden. */
    async overpass(query: string, opts: { nonEmpty?: boolean } = {}): Promise<{ elements: OverpassElement[]; remark?: string } | { error: string }> {
      const failures: string[] = [];
      let emptyAnswers = 0;
      for (const endpoint of o.overpassEndpoints) {
        const host = hostOf(endpoint);
        try {
          const r = await doFetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": o.userAgent, accept: "application/json" },
            body: new URLSearchParams({ data: query }),
            redirect: "error",
            signal: AbortSignal.timeout(100_000),
          });
          if (!r.ok) { failures.push(`${host}: ${r.status}`); continue; }
          const text = await r.text();
          if (text.length > 30_000_000) return { error: "Respuesta demasiado grande" };
          let data: { elements?: OverpassElement[]; remark?: string };
          try { data = JSON.parse(text); } catch { failures.push(`${host}: error del servidor`); continue; }
          const elements = Array.isArray(data.elements) ? data.elements : [];
          if (elements.length === 0 && data.remark) { failures.push(`${host}: ${/timed? ?out/i.test(data.remark) ? "tiempo agotado" : "error del servidor"}`); continue; }
          // Una respuesta vacía puede ser un servidor desfasado o saturado: se pregunta al siguiente.
          if (elements.length === 0 && opts.nonEmpty) { emptyAnswers++; failures.push(`${host}: respuesta vacía`); continue; }
          return { elements, remark: data.remark };
        } catch {
          failures.push(`${host}: sin conexión`);
        }
      }
      if (opts.nonEmpty && emptyAnswers === o.overpassEndpoints.length) return { elements: [] };
      return { error: `OpenStreetMap no disponible ahora (${failures.join("; ")}). Vuelve a intentarlo en unos minutos.` };
    },
  };
}

/** Consulta de comercios dentro del término municipal (o de la caja si no hay relación). */
export function buildScanQuery(place: Place, selectors: string[], max: number): string {
  const sel = (scope: string) => selectors.map((s) => `nwr${s}["name"]${scope};`).join("");
  if (place.relationId) {
    return `[out:json][timeout:90];area(id:${3600000000 + place.relationId})->.m;(${sel("(area.m)")});out tags center ${max};`;
  }
  const d = 0.02;
  const bb = place.bbox ?? [place.lat - d, place.lon - d, place.lat + d, place.lon + d];
  return `[out:json][timeout:90][bbox:${bb.map((n) => n.toFixed(5)).join(",")}];(${sel("")});out tags center ${max};`;
}
