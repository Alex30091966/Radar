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
  userAgent: string;
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
}

export function buildOverpassQuery(postalCode: string, sector: SectorId, limit: number): string {
  if (!/^\d{5}$/.test(postalCode)) throw new Error("Código postal no válido");
  const sectors = sector === "todos" ? (Object.keys(SECTOR_TAGS) as Sector[]) : [sector as Sector];
  const parts = sectors.flatMap((s) =>
    SECTOR_TAGS[s].map(([k, v]) => `nwr["${k}"="${v}"]["addr:postcode"="${postalCode}"]["name"](area.es);`),
  );
  // Margen sobre el límite: luego se descartan duplicados y negocios sin nombre válido.
  return `[out:json][timeout:25];area["ISO3166-1"="ES"][admin_level=2]->.es;(${parts.join("")});out tags ${Math.min(limit * 3, 300)};`;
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
      const body = new URLSearchParams({ data: buildOverpassQuery(q.postalCode, q.sector, q.limit) });
      let res: Response | null = null;
      const failures: string[] = [];
      for (const endpoint of opts.endpoints) {
        let host = endpoint;
        try { host = new URL(endpoint).host; } catch { /* se informa tal cual */ }
        try {
          const r = await doFetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": opts.userAgent, accept: "application/json" },
            body,
            redirect: "error",
            signal: AbortSignal.timeout(opts.timeoutMs ?? 40_000),
          });
          if (r.ok) { res = r; break; }
          failures.push(`${host}: ${r.status === 429 || r.status >= 500 ? `saturado o caído (${r.status})` : `respondió ${r.status}`}`);
          if (r.status !== 429 && r.status < 500) break; // error de la consulta: otro servidor daría lo mismo
        } catch {
          failures.push(`${host}: sin conexión`);
        }
      }
      if (!res) return { kind: "no_disponible", reason: `OpenStreetMap no disponible ahora (${failures.join("; ")}); vuelve a intentarlo en unos minutos` };
      const text = await res.text();
      if (text.length > (opts.maxBytes ?? 5_000_000)) return { kind: "no_disponible", reason: "Respuesta de OpenStreetMap demasiado grande" };
      let data: { elements?: OsmElement[]; remark?: string };
      try {
        data = JSON.parse(text);
      } catch {
        return { kind: "no_disponible", reason: "Respuesta de OpenStreetMap no válida" };
      }
      const seen = new Set<string>();
      const businesses: SourceBusiness[] = [];
      for (const el of data.elements ?? []) {
        const b = mapOsmElement(el);
        if (!b || b.postalCode !== q.postalCode) continue;
        const key = `${b.name.toLowerCase()}|${(b.address ?? "").toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        businesses.push(b);
        if (businesses.length >= q.limit) break;
      }
      const partialReason = data.remark && /timed out|runtime error/i.test(data.remark)
        ? "OpenStreetMap cortó la consulta antes de terminar; puede haber más negocios"
        : undefined;
      return { kind: "ok", businesses, partialReason };
    },
  };
}
