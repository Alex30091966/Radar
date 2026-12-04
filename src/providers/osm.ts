import type { SectorId } from "@/domain/labels";
import type { BusinessProvider, SearchOutcome, SearchQuery, SourceBusiness } from "./types";

/**
 * Fuente real: OpenStreetMap a través de la API Overpass.
 * - Sin clave ni coste. Datos bajo licencia ODbL: hay que citar «© colaboradores de OpenStreetMap».
 * - Solo se piden negocios con `addr:postcode` igual al código postal buscado (CP declarado).
 *   Los que no tienen CP en OSM no aparecen: es una limitación de la fuente, no del barrio.
 * - Uso razonable del servidor público (pocas consultas, User-Agent identificable, sin reintentos agresivos).
 */
export const OSM_ATTRIBUTION = "© colaboradores de OpenStreetMap (ODbL)";

type Sector = Exclude<SectorId, "todos">;

/** Etiquetas OSM por sector. */
const SECTOR_TAGS: Record<Sector, [string, string][]> = {
  peluquerias: [["shop", "hairdresser"]],
  talleres: [["shop", "car_repair"]],
  floristerias: [["shop", "florist"]],
  restaurantes: [["amenity", "restaurant"]],
  clinicas_dentales: [["amenity", "dentist"], ["healthcare", "dentist"]],
};

export interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  tags?: Record<string, string>;
}

export interface OsmOptions {
  /** Servidores Overpass por orden de preferencia; si uno falla o está saturado, se prueba el siguiente. */
  endpoints: string[];
  /** Nominatim (geocodificador de OSM) para el centro aproximado de un CP; null para no usarlo. */
  nominatimUrl?: string | null;
  userAgent: string;
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Consulta Overpass. Sin `near`: negocios del sector a menos de 250 m de cualquier elemento con
 * `addr:postcode`=CP, o dentro de un límite (municipio o zona postal) etiquetado con ese CP.
 * Con `near` (centro aproximado del CP según Nominatim): negocios en un radio de 1,5 km.
 * Los que no declaran CP quedan «por verificar»; los que declaran otro CP se descartan después.
 */
export function buildOverpassQuery(postalCode: string, sector: SectorId, limit: number, near?: { lat: number; lon: number }): string {
  if (!/^\d{5}$/.test(postalCode)) throw new Error("Código postal no válido");
  const sectors = sector === "todos" ? (Object.keys(SECTOR_TAGS) as Sector[]) : [sector as Sector];
  const max = Math.min(limit * 4, 400);
  const sel = (filter: string) => sectors.flatMap((s) => SECTOR_TAGS[s].map(([k, v]) => `nwr["${k}"="${v}"]["name"]${filter};`)).join("");
  if (near) {
    if (!Number.isFinite(near.lat) || !Number.isFinite(near.lon)) throw new Error("Coordenadas no válidas");
    return `[out:json][timeout:60];(${sel(`(around:1500,${near.lat.toFixed(6)},${near.lon.toFixed(6)})`)});out tags center ${max};`;
  }
  return (
    `[out:json][timeout:60];area["ISO3166-1"="ES"][admin_level=2]->.es;` +
    `nwr["addr:postcode"="${postalCode}"](area.es)->.cp;` +
    `rel["postal_code"~"(^|[;, ])${postalCode}($|[;, ])"](area.es);map_to_area->.pa;` +
    `(${sel("(around.cp:250)")}${sel("(area.pa)")});out tags center ${max};`
  );
}

function sectorOf(tags: Record<string, string>): Sector | null {
  for (const [s, list] of Object.entries(SECTOR_TAGS) as [Sector, [string, string][]][]) {
    if (list.some(([k, v]) => tags[k] === v)) return s;
  }
  return null;
}

const first = (v: string | undefined) => (v ? v.split(";")[0].trim() || null : null);
const clip = (v: string | null, n = 300) => (v && v.length > n ? v.slice(0, n) : v);

function httpUrl(v: string | null): string | null {
  if (!v) return null;
  const s = /^https?:\/\//i.test(v) ? v : /^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(v) ? `https://${v}` : null;
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function profileOf(tags: Record<string, string>): string | null {
  for (const k of ["contact:instagram", "contact:facebook"]) {
    const v = first(tags[k]);
    if (!v) continue;
    const u = httpUrl(v);
    if (u) return u;
    const handle = v.replace(/^@/, "");
    if (/^[\w.]{1,60}$/.test(handle)) return k.endsWith("instagram") ? `https://www.instagram.com/${handle}/` : `https://www.facebook.com/${handle}`;
  }
  return null;
}

/** Convierte un elemento OSM en negocio; null si no es utilizable. */
export function mapOsmElement(el: OsmElement): SourceBusiness | null {
  const t = el.tags ?? {};
  const name = clip(t.name?.trim() ?? null, 200);
  const sector = sectorOf(t);
  if (!name || !sector) return null;
  const street = [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(" ").trim();
  const pc = t["addr:postcode"]?.trim() ?? null;
  return {
    sourceRef: `${el.type}/${el.id}`,
    name,
    sector,
    address: clip(street || null),
    locality: clip(t["addr:city"]?.trim() || null, 120),
    postalCode: pc,
    phone: clip(first(t.phone) ?? first(t["contact:phone"]) ?? first(t["contact:mobile"]), 40),
    email: clip(first(t.email) ?? first(t["contact:email"]), 200),
    website: httpUrl(first(t.website) ?? first(t["contact:website"]) ?? first(t.url)),
    profileUrl: profileOf(t),
    // OSM no confirma que el negocio siga abierto.
    businessStatus: "desconocido",
    brandKey: clip(t["brand:wikidata"] ?? t.brand ?? null, 120),
    fictitious: false,
  };
}

export function createOsmProvider(opts: OsmOptions): BusinessProvider {
  const doFetch = opts.fetchImpl ?? fetch;
  return {
    id: "osm",
    label: "OpenStreetMap",
    permissions: {
      persist: true,
      export: true,
      note: `${OSM_ATTRIBUTION}. Al reutilizar o publicar los datos hay que citar la fuente y respetar la licencia ODbL.`,
    },
    async search(q: SearchQuery): Promise<SearchOutcome> {
      const failures: string[] = [];
      const hostOf = (u: string) => { try { return new URL(u).host; } catch { return u; } };

      /** Prueba cada servidor Overpass; un servidor que responde con error (HTML, «runtime error») cuenta como caído. */
      async function overpass(query: string): Promise<{ elements: OsmElement[]; remark?: string } | null> {
        const body = new URLSearchParams({ data: query });
        for (const endpoint of opts.endpoints) {
          const host = hostOf(endpoint);
          try {
            const r = await doFetch(endpoint, {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": opts.userAgent, accept: "application/json" },
              body,
              redirect: "error",
              signal: AbortSignal.timeout(opts.timeoutMs ?? 70_000),
            });
            if (!r.ok) {
              failures.push(`${host}: ${r.status === 429 || r.status >= 500 ? `saturado o caído (${r.status})` : `respondió ${r.status}`}`);
              if (r.status !== 429 && r.status < 500) return null; // error de la consulta: otro servidor daría lo mismo
              continue;
            }
            const text = await r.text();
            if (text.length > (opts.maxBytes ?? 8_000_000)) { failures.push(`${host}: respuesta demasiado grande`); return null; }
            let data: { elements?: OsmElement[]; remark?: string };
            try {
              data = JSON.parse(text);
            } catch {
              const m = text.match(/runtime error[^<]{0,120}|too many requests|timeout[^<]{0,60}/i);
              failures.push(`${host}: error del servidor${m ? ` («${m[0].trim()}»)` : ""}`);
              continue;
            }
            const elements = Array.isArray(data.elements) ? data.elements : [];
            if (data.remark && /runtime error|out of memory/i.test(data.remark) && elements.length === 0) {
              failures.push(`${host}: error del servidor («${data.remark.slice(0, 120)}»)`);
              continue;
            }
            return { elements, remark: data.remark };
          } catch {
            failures.push(`${host}: sin conexión`);
          }
        }
        return null;
      }

      /** Centro aproximado del CP (Nominatim), solo si Overpass no encontró nada por CP. */
      async function postcodeCenter(): Promise<{ lat: number; lon: number } | null> {
        if (!opts.nominatimUrl) return null;
        const u = new URL(opts.nominatimUrl);
        u.searchParams.set("postalcode", q.postalCode);
        u.searchParams.set("countrycodes", "es");
        u.searchParams.set("format", "jsonv2");
        u.searchParams.set("limit", "1");
        try {
          const r = await doFetch(u.toString(), { headers: { "user-agent": opts.userAgent, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(15_000) });
          if (!r.ok) { failures.push(`${u.host}: respondió ${r.status}`); return null; }
          const arr = JSON.parse(await r.text()) as { lat?: string; lon?: string }[];
          const lat = Number(arr[0]?.lat), lon = Number(arr[0]?.lon);
          // Dentro de España (península, Baleares, Canarias, Ceuta y Melilla).
          if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 27 || lat > 44.5 || lon < -18.5 || lon > 4.5) return null;
          return { lat, lon };
        } catch {
          failures.push(`${u.host}: sin conexión`);
          return null;
        }
      }

      let data = await overpass(buildOverpassQuery(q.postalCode, q.sector, q.limit));
      if (!data) return { kind: "no_disponible", reason: `OpenStreetMap no disponible ahora (${failures.join("; ")}); vuelve a intentarlo en unos minutos` };
      let usedCenter = false;
      if (data.elements.length === 0) {
        const center = await postcodeCenter();
        if (center) {
          const d2 = await overpass(buildOverpassQuery(q.postalCode, q.sector, q.limit, center));
          if (d2) { data = d2; usedCenter = true; }
        }
      }

      const seen = new Set<string>();
      const exact: SourceBusiness[] = [];
      const near: SourceBusiness[] = [];
      for (const el of data.elements) {
        const b = mapOsmElement(el);
        if (!b) continue;
        if (b.postalCode && b.postalCode !== q.postalCode) continue; // declara otro CP
        const key = `${b.name.toLowerCase()}|${(b.address ?? "").toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        (b.postalCode === q.postalCode ? exact : near).push(b);
      }
      const businesses = [...exact, ...near].slice(0, q.limit);
      const reasons: string[] = [];
      if (near.length) reasons.push(`${Math.min(near.length, Math.max(0, q.limit - exact.length))} negocio(s) cercanos sin CP declarado en OpenStreetMap: CP por verificar`);
      if (usedCenter) reasons.push("Zona aproximada: radio de 1,5 km alrededor del centro del CP");
      if (data.remark && /timed out/i.test(data.remark)) reasons.push("OpenStreetMap cortó la consulta antes de terminar; puede haber más negocios");
      return { kind: "ok", businesses, partialReason: reasons.length ? reasons.join(" · ") : undefined };
    },
  };
}
