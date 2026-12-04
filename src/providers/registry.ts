import type { DB } from "@/server/db";
import { getConfig } from "@/server/config";
import { demoProvider, createDemoWebSearch } from "./demo";
import { createCsvProvider } from "./csvSource";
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
    { id: "csv", label: "Importados (CSV)", available: true, reason: "Datos importados con autorización" },
  ];
}

export function getProvider(db: DB, id: string): BusinessProvider | null {
  const c = getConfig();
  if (id === "demo" && c.APP_MODE === "demo") return demoProvider;
  if (id === "csv") return createCsvProvider(db);
  return null;
}

/** Buscador web permitido. En modo real no hay ninguno configurado todavía. */
export function getWebSearch(): WebSearchProvider | null {
  const c = getConfig();
  if (c.APP_MODE === "demo") return createDemoWebSearch({ down: c.DEMO_WEBSEARCH_DOWN });
  return null;
}
