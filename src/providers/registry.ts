import type { DB } from "@/server/db";
import { addApiUsage, apiUsageThisMonth } from "@/server/repo";
import { getConfig } from "@/server/config";
import { demoProvider, createDemoWebSearch } from "./demo";
import { createCsvProvider } from "./csvSource";
import { createOsmProvider } from "./osm";
import { createGooglePlacesProvider } from "./googlePlaces";
import { createDomainGuessSearch } from "./domainGuess";
import type { BusinessProvider, WebSearchProvider } from "./types";

export interface ProviderInfo {
  id: string;
  label: string;
  available: boolean;
  reason: string;
}

/** Fuentes de búsqueda disponibles según el modo. En modo real no hay datos ficticios. */
export function listProviders(): ProviderInfo[] {
  const c = getConfig();
  return [
    { id: "demo", label: demoProvider.label, available: c.APP_MODE === "demo", reason: c.APP_MODE === "demo" ? "Datos ficticios" : "Solo en modo demo" },
    { id: "google", label: "Google Places", available: c.APP_MODE === "real" && Boolean(c.GOOGLE_PLACES_API_KEY), reason: c.APP_MODE !== "real" ? "Solo en modo real" : c.GOOGLE_PLACES_API_KEY ? "De pago por consulta; sin exportación" : "Falta GOOGLE_PLACES_API_KEY en .env" },
    { id: "osm", label: "OpenStreetMap", available: c.APP_MODE === "real" && c.OSM_ENABLED, reason: c.APP_MODE !== "real" ? "Solo en modo real" : c.OSM_ENABLED ? "Datos abiertos (ODbL)" : "Desactivado (OSM_ENABLED=false)" },
    { id: "csv", label: "Importados (CSV)", available: true, reason: "Datos importados con autorización" },
  ];
}

export function getProvider(db: DB, id: string): BusinessProvider | null {
  const c = getConfig();
  if (id === "demo" && c.APP_MODE === "demo") return demoProvider;
  if (id === "google" && c.APP_MODE === "real" && c.GOOGLE_PLACES_API_KEY) return createGooglePlacesProvider({
      apiKey: c.GOOGLE_PLACES_API_KEY,
      remainingRequests: () => (c.GOOGLE_MONTHLY_REQUEST_CAP === 0 ? Infinity : c.GOOGLE_MONTHLY_REQUEST_CAP - apiUsageThisMonth(db, "google")),
      onRequest: () => addApiUsage(db, "google"),
    });
  if (id === "osm" && c.APP_MODE === "real" && c.OSM_ENABLED) return createOsmProvider({ endpoints: c.OSM_OVERPASS_URL, nominatimUrl: c.NOMINATIM_URL, userAgent: c.OSM_USER_AGENT });
  if (id === "csv") return createCsvProvider(db);
  return null;
}

/** Buscador web permitido. En modo real no hay ninguno configurado todavía. */
export function getWebSearch(): WebSearchProvider | null {
  const c = getConfig();
  if (c.APP_MODE === "demo") return createDemoWebSearch({ down: c.DEMO_WEBSEARCH_DOWN });
  return c.WEB_VERIFY_ENABLED ? createDomainGuessSearch() : null;
}
