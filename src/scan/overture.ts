import type { SourceBusiness } from "@/providers/types";
import type { ScanCategory } from "./categories";

/**
 * Overture Maps (places): datos abiertos y gratuitos de lugares (Meta, Microsoft, Amazon, TomTom…).
 * Se leen directamente de los ficheros Parquet públicos con DuckDB, solo la caja del municipio.
 * Licencia de places: CDLA Permissive 2.0 (con atribución).
 */
export const OVERTURE_ATTRIBUTION = "Datos de lugares: © Overture Maps Foundation (CDLA Permissive 2.0)";

export interface OvertureRow {
  id: string;
  name: string | null;
  cat: string | null;
  hier: string[] | null;
  confidence: number | null;
  status: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  socials: string[] | null;
  address: string | null;
  locality: string | null;
  postcode: string | null;
  brand_wikidata: string | null;
  lon: number;
  lat: number;
}

/** Bbox: [sur, oeste, norte, este]. */
export type OvertureFetch = (bbox: [number, number, number, number], log?: (m: string) => void) => Promise<OvertureRow[]>;

export const fold = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/l·l/g, "ll").replace(/[^a-z0-9ñ ]/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["de", "del", "dels", "la", "les", "el", "els", "l", "d", "i", "y", "sant", "santa"]);
const core = (v: string) => fold(v).split(" ").filter((w) => !STOP.has(w)).join(" ");

/** ¿La localidad de la dirección es este municipio? (sin acentos, artículos ni «Sant»). */
export function sameLocality(a: string | null, municipality: string): boolean {
  if (!a) return false;
  const x = core(a), y = core(municipality);
  if (!x || !y) return false;
  return x === y || x.startsWith(y) || y.startsWith(x);
}

const NOT_A_BUSINESS =
  /(government|public_service|city_hall|town_hall|police|fire_station|post_office|library|courthouse|embassy|military|religio|church|mosque|temple|place_of_worship|cemetery|park\b|^park|playground|landmark|monument|historic|bus_stop|bus_station|train_station|transit|parking|structure|bridge|road|street|neighborhood|city\b|town\b|village|nature|beach|mountain|river|lake|forest|public_school|community_center|social_service|non_profit|charity|political|association|atm\b|ev_charging|public_toilet|public_plaza)/;

export function isOvertureBusiness(r: OvertureRow): boolean {
  const tags = [r.cat ?? "", ...(r.hier ?? [])].join(" ");
  return !NOT_A_BUSINESS.test(tags);
}

export function categorizeOverture(r: OvertureRow): ScanCategory {
  const t = [r.cat ?? "", ...(r.hier ?? [])].join(" ");
  const has = (re: RegExp) => re.test(t);
  if (has(/dentist|dental|orthodont/)) return "dentistas";
  if (has(/physiotherap|physical_therap|chiropract|osteopath/)) return "fisioterapia";
  if (has(/veterinar|animal_hospital|pet_clinic/)) return "veterinarios";
  if (has(/pharmac|drugstore/)) return "farmacias";
  if (has(/hair|barber/)) return "peluquerias";
  if (has(/beauty|nail|spa\b|tattoo|massage|cosmetic|waxing|esthetic|skin_care|tanning/)) return "estetica";
  if (has(/real_estate/)) return "inmobiliarias";
  if (has(/lawyer|legal|attorney|accountant|accounting|tax_|insurance|notary|consult|financial|architect|advertising|marketing|employment_agenc|business_service|professional_service/)) return "asesorias";
  if (has(/school|academy|education|tutor|driving|language|college|training|kindergarten|preschool|childcare|day_care/)) return "academias";
  if (has(/gym|fitness|sport|yoga|pilates|dance|martial|swimming|climbing|crossfit/)) return "gimnasios";
  if (has(/hotel|hostel|lodging|accommodation|guest_house|bed_and_breakfast|campground|campsite|motel|resort/)) return "alojamientos";
  if (has(/restaurant|eatery|pizza|burger|sushi|kebab|food_court|diner|tapas|steakhouse|takeaway|fast_food/)) return "restaurantes";
  if (has(/\bbar\b|_bar\b|^bar|pub\b|cafe|coffee|tea_room|brewery|wine_bar|cocktail|ice_cream|juice/)) return "bares";
  if (has(/dentist|doctor|clinic|medical|health|psycholog|optic|optometr|podiat|nutrition|laborator|physician|therap/)) return "clinicas";
  if (has(/auto|car_|vehicle|mechanic|tire|motorcycle|plumb|electrician|contractor|carpent|construction|locksmith|repair|painter|glass|metal|manufactur|industrial|workshop/)) return "talleres";
  if (has(/shop|store|retail|boutique|florist|bakery|butcher|grocer|market|fashion|clothing|shoe|jewel|furniture|hardware|book|toy|gift|optician|supermarket|food_and_beverage/)) return "tiendas";
  return "otros";
}

function httpUrl(v: string | null): string | null {
  if (!v) return null;
  try {
    const u = new URL(v.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

const SOCIAL = /(facebook\.com|instagram\.com|tiktok\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com|wa\.me|whatsapp\.com|linktr\.ee|google\.com\/maps|goo\.gl)/i;

export function mapOvertureRow(r: OvertureRow): SourceBusiness | null {
  const name = r.name?.trim().slice(0, 200);
  if (!r.id || !name) return null;
  const site = httpUrl(r.website);
  const email = r.email && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(r.email.trim()) ? r.email.trim().toLowerCase() : null;
  const postcode = r.postcode && /^\d{5}$/.test(r.postcode.trim()) ? r.postcode.trim() : null;
  const status = r.status === "permanently_closed" ? "cerrado_permanente" : r.status === "temporarily_closed" ? "cerrado_temporal" : r.status === "open" ? "operativo" : "desconocido";
  return {
    sourceRef: r.id,
    name,
    sector: "otros",
    address: r.address?.trim().slice(0, 300) || null,
    locality: r.locality?.trim().slice(0, 120) || null,
    postalCode: postcode,
    phone: r.phone?.trim().slice(0, 40) || null,
    email,
    // Una red social no es una web propia.
    website: site && !SOCIAL.test(site) ? site : null,
    profileUrl: null,
    businessStatus: status,
    brandKey: null,
    fictitious: false,
  };
}

/**
 * Filtra las filas de la caja al municipio (o al código postal): por la localidad o el CP de la dirección.
 * Sin localidad ni CP solo se acepta si el CP de otros negocios del municipio no lo contradice (se descarta).
 */
export function filterToPlace(rows: OvertureRow[], municipality: string, postalCode: string | null): OvertureRow[] {
  if (postalCode) return rows.filter((r) => r.postcode?.trim() === postalCode || (!r.postcode && sameLocality(r.locality, municipality)));
  const inMuni = rows.filter((r) => sameLocality(r.locality, municipality));
  const cps = new Set(inMuni.map((r) => r.postcode?.trim()).filter((x): x is string => !!x && /^\d{5}$/.test(x)));
  // CP mayoritarios del municipio (los que aparecen al menos 3 veces), para recoger fichas sin localidad.
  const counts = new Map<string, number>();
  for (const r of inMuni) if (r.postcode) counts.set(r.postcode.trim(), (counts.get(r.postcode.trim()) ?? 0) + 1);
  const mainCps = new Set([...cps].filter((c) => (counts.get(c) ?? 0) >= 3));
  return rows.filter((r) => sameLocality(r.locality, municipality) || (!r.locality && !!r.postcode && mainCps.has(r.postcode.trim())));
}

let releaseCache: { value: string; at: number } | null = null;
const RELEASE_RE = /^\d{4}-\d{2}-\d{2}\.\d+$/;

/** Consulta real con DuckDB (módulo nativo cargado solo cuando se usa). */
/** Ejecuta un paso con límite de tiempo; si se pasa, interrumpe DuckDB y lanza un error con el nombre del paso. */
async function step<T>(con: { interrupt(): void }, name: string, ms: number, p: Promise<T>, log?: (m: string) => void): Promise<T> {
  const t0 = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, rej) => { timer = setTimeout(() => { try { con.interrupt(); } catch { /* nada */ } rej(new Error(`tiempo agotado en «${name}» (${Math.round(ms / 1000)} s)`)); }, ms); }),
    ]);
  } finally {
    clearTimeout(timer);
    log?.(`${name}: ${Date.now() - t0} ms`);
  }
}

export const queryOverture: OvertureFetch = async (bbox, log) => {
  const [s, w, n, e] = bbox.map((v) => Number(v));
  if (![s, w, n, e].every(Number.isFinite) || n - s > 0.6 || e - w > 0.8) throw new Error("Zona demasiado grande para Overture");
  const { DuckDBInstance } = await import("@duckdb/node-api");
  const instance = await DuckDBInstance.create(":memory:");
  const con = await instance.connect();
  try {
    await step(con, "cargar httpfs", 120_000, con.run("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';"), log);
    if (!releaseCache || Date.now() - releaseCache.at > 12 * 3600_000) {
      const r = await step(con, "versión de Overture", 30_000, con.runAndReadAll("SELECT latest FROM read_json_auto('https://stac.overturemaps.org/catalog.json')"), log);
      const latest = String((r.getRowObjectsJson()[0] as { latest?: string } | undefined)?.latest ?? "");
      if (!RELEASE_RE.test(latest)) throw new Error("No se pudo saber la última versión de Overture");
      releaseCache = { value: latest, at: Date.now() };
    }
    const path = `s3://overturemaps-us-west-2/release/${releaseCache.value}/theme=places/type=place/*`;
    const f = (v: number) => v.toFixed(5);
    const sql = `
      SELECT id, names.primary AS name, basic_category AS cat, taxonomy.hierarchy AS hier, confidence,
             operating_status AS status, websites[1] AS website, phones[1] AS phone, emails[1] AS email, socials,
             addresses[1].freeform AS address, addresses[1].locality AS locality, addresses[1].postcode AS postcode,
             brand.wikidata AS brand_wikidata, bbox.xmin AS lon, bbox.ymin AS lat
      FROM read_parquet('${path}', hive_partitioning = 1)
      WHERE bbox.xmin BETWEEN ${f(w)} AND ${f(e)} AND bbox.ymin BETWEEN ${f(s)} AND ${f(n)}`;
    const reader = await step(con, "consulta de lugares", 150_000, con.runAndReadAll(sql), log);
    return (reader.getRowObjectsJson() as unknown as OvertureRow[]).map((r) => ({ ...r, lon: Number(r.lon), lat: Number(r.lat), confidence: r.confidence == null ? null : Number(r.confidence) }));
  } finally {
    con.closeSync?.();
    instance.closeSync?.();
  }
};
