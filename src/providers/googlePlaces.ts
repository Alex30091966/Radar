import type { SectorId } from "@/domain/labels";
import type { BusinessProvider, SearchOutcome, SearchQuery, SourceBusiness } from "./types";

/**
 * Fuente real: Google Places API (New), Text Search.
 * - Requiere GOOGLE_PLACES_API_KEY (proyecto de Google Cloud con facturación). Cada página de
 *   resultados con teléfono y web se factura como «Text Search Enterprise».
 * - Términos de Google Maps Platform: se guarda lo necesario para trabajar en la app, con
 *   atribución; la EXPORTACIÓN de estos datos queda desactivada.
 * - Se busca «<tipo de comercio> <CP> España» y se clasifica por el CP de la dirección:
 *   CP igual → exacto; sin CP → por verificar; otro CP → descartado.
 */
export const GOOGLE_ATTRIBUTION = "Datos de Google Maps";

type Sector = Exclude<SectorId, "todos">;

const GENERAL_QUERIES = [
  "tiendas",
  "restaurantes bares y cafeterías",
  "peluquerías y centros de estética",
  "talleres y reparaciones",
  "clínicas y centros de salud",
  "asesorías y servicios profesionales",
  "gimnasios y academias",
];

const SECTOR_QUERY: Record<Exclude<Sector, "otros">, string> = {
  peluquerias: "peluquerías",
  talleres: "talleres mecánicos",
  floristerias: "floristerías",
  restaurantes: "restaurantes",
  clinicas_dentales: "clínicas dentales",
};

const FIELDS = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.addressComponents",
  "places.nationalPhoneNumber",
  "places.websiteUri",
  "places.businessStatus",
  "places.primaryType",
  "places.googleMapsUri",
  "nextPageToken",
].join(",");

export interface GooglePlace {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  addressComponents?: { longText?: string; shortText?: string; types?: string[] }[];
  nationalPhoneNumber?: string;
  websiteUri?: string;
  businessStatus?: string;
  primaryType?: string;
  googleMapsUri?: string;
}

export function sectorFromType(t: string | undefined): Sector {
  if (!t) return "otros";
  if (t === "hair_salon" || t === "barber_shop" || t === "hair_care") return "peluquerias";
  if (t === "car_repair") return "talleres";
  if (t === "florist") return "floristerias";
  if (t === "restaurant" || t.endsWith("_restaurant")) return "restaurantes";
  if (t === "dentist" || t === "dental_clinic") return "clinicas_dentales";
  return "otros";
}

const clip = (v: string | null | undefined, n = 300) => (v ? (v.length > n ? v.slice(0, n) : v) : null);

function httpUrl(v: string | undefined): string | null {
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function mapPlace(p: GooglePlace): SourceBusiness | null {
  const name = clip(p.displayName?.text?.trim(), 200);
  if (!p.id || !name) return null;
  const comp = (type: string) => p.addressComponents?.find((c) => c.types?.includes(type))?.longText ?? null;
  const street = [comp("route"), comp("street_number")].filter(Boolean).join(" ").trim();
  const status = p.businessStatus === "OPERATIONAL" ? "operativo" : p.businessStatus === "CLOSED_TEMPORARILY" ? "cerrado_temporal" : p.businessStatus === "CLOSED_PERMANENTLY" ? "cerrado_permanente" : "desconocido";
  return {
    sourceRef: p.id,
    name,
    sector: sectorFromType(p.primaryType),
    address: clip(street || p.formattedAddress || null),
    locality: clip(comp("locality"), 120),
    postalCode: comp("postal_code"),
    phone: clip(p.nationalPhoneNumber, 40),
    email: null,
    website: httpUrl(p.websiteUri),
    profileUrl: httpUrl(p.googleMapsUri),
    businessStatus: status,
    brandKey: null,
    fictitious: false,
  };
}

export interface GoogleOptions {
  apiKey: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  /** Páginas máximas por consulta (cada una son hasta 20 resultados y una petición facturable). */
  maxPagesPerQuery?: number;
  /** Peticiones que quedan este mes según el tope configurado (Infinity = sin tope). */
  remainingRequests?: () => number;
  /** Se llama tras cada petición enviada (para el contador de consumo). */
  onRequest?: () => void;
}

export function createGooglePlacesProvider(opts: GoogleOptions): BusinessProvider {
  const doFetch = opts.fetchImpl ?? fetch;
  const endpoint = opts.endpoint ?? "https://places.googleapis.com/v1/places:searchText";
  return {
    id: "google",
    label: "Google Places",
    permissions: {
      persist: true,
      export: false,
      note: `${GOOGLE_ATTRIBUTION}. Según los términos de Google Maps Platform, estos datos no se exportan desde la app.`,
    },
    async search(q: SearchQuery): Promise<SearchOutcome> {
      const queries = q.sector === "todos" || q.sector === "otros" ? GENERAL_QUERIES : [SECTOR_QUERY[q.sector]];
      const seen = new Set<string>();
      const exact: SourceBusiness[] = [];
      const near: SourceBusiness[] = [];
      let otherCp = 0;
      let requests = 0;
      let failure: string | null = null;
      const enough = () => exact.length >= q.limit;

      for (const term of queries) {
        let pageToken: string | undefined;
        for (let page = 0; page < (opts.maxPagesPerQuery ?? 3) && !enough(); page++) {
          if ((opts.remainingRequests?.() ?? Infinity) <= 0) {
            failure = "se alcanzó el tope mensual de consultas a Google (GOOGLE_MONTHLY_REQUEST_CAP)";
            break;
          }
          let res: Response;
          try {
            res = await doFetch(endpoint, {
              method: "POST",
              headers: { "content-type": "application/json", "x-goog-api-key": opts.apiKey, "x-goog-fieldmask": FIELDS },
              body: JSON.stringify({ textQuery: `${term} ${q.postalCode} España`, languageCode: "es", regionCode: "ES", pageSize: 20, ...(pageToken ? { pageToken } : {}) }),
              redirect: "error",
              signal: AbortSignal.timeout(20_000),
            });
          } catch {
            failure = "No se pudo contactar con Google Places";
            break;
          }
          requests++;
          opts.onRequest?.();
          if (!res.ok) {
            failure =
              res.status === 400 || res.status === 403
                ? "Google rechazó la clave (revisa GOOGLE_PLACES_API_KEY, que Places API (New) esté habilitada y la facturación activa)"
                : res.status === 429
                  ? "Cuota de Google Places agotada por ahora"
                  : `Google Places respondió ${res.status}`;
            break;
          }
          let data: { places?: GooglePlace[]; nextPageToken?: string };
          try {
            data = (await res.json()) as typeof data;
          } catch {
            failure = "Respuesta de Google Places no válida";
            break;
          }
          for (const p of data.places ?? []) {
            const b = mapPlace(p);
            if (!b || seen.has(b.sourceRef)) continue;
            seen.add(b.sourceRef);
            if (b.postalCode && b.postalCode !== q.postalCode) { otherCp++; continue; }
            (b.postalCode === q.postalCode ? exact : near).push(b);
          }
          pageToken = data.nextPageToken;
          if (!pageToken) break;
        }
        if (failure && exact.length + near.length === 0) return { kind: "no_disponible", reason: failure };
        if (failure || enough()) break;
      }

      const businesses = [...exact, ...near].slice(0, q.limit);
      const reasons: string[] = [`${requests} consulta(s) a Google Places`];
      if (near.length) reasons.push("algunos sin CP en la dirección: CP por verificar");
      if (otherCp) reasons.push(`${otherCp} de otros CP descartados`);
      if (failure) reasons.push(`búsqueda incompleta: ${failure}`);
      return { kind: "ok", businesses, partialReason: reasons.join(" · "), requests };
    },
  };
}
