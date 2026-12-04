import type { SectorId } from "@/domain/labels";

/** Negocio tal como lo entrega una fuente, antes de persistir. */
export interface SourceBusiness {
  sourceRef: string;
  name: string;
  sector: Exclude<SectorId, "todos">;
  address: string | null;
  locality: string | null;
  /** Código postal declarado por la fuente (texto), o null si no lo aporta. */
  postalCode: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  profileUrl: string | null;
  businessStatus: "operativo" | "cerrado_temporal" | "cerrado_permanente" | "desconocido";
  brandKey: string | null;
  fictitious: boolean;
}

export interface SearchQuery {
  country: "ES";
  postalCode: string;
  sector: SectorId;
  limit: number;
}

export type SearchOutcome =
  | { kind: "ok"; businesses: SourceBusiness[]; partialReason?: string; /** Peticiones facturables hechas. */ requests?: number }
  | { kind: "ambito_no_confirmado"; reason: string }
  | { kind: "no_disponible"; reason: string };

/** Interfaz de proveedor de negocios. */
export interface BusinessProvider {
  id: string;
  label: string;
  /** Permisos declarados por la fuente: qué se puede guardar y exportar. */
  permissions: { persist: boolean; export: boolean; note: string };
  search(q: SearchQuery): Promise<SearchOutcome>;
}

/** Interfaz de buscador web para localizar candidatos de web oficial. */
export interface WebSearchProvider {
  id: string;
  label: string;
  find(q: { name: string; locality: string | null; postalCode: string | null; phone: string | null }): Promise<
    { kind: "ok"; urls: string[] } | { kind: "no_disponible"; reason: string }
  >;
}
