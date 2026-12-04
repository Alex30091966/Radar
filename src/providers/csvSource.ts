import type { DB } from "@/server/db";
import type { BusinessProvider, SourceBusiness } from "./types";

/**
 * Fuente "Importados (CSV)": consulta los negocios que el usuario importó con
 * autorización. No sale a Internet. Los permisos dependen de cada lote importado.
 */
export function createCsvProvider(db: DB): BusinessProvider {
  return {
    id: "csv",
    label: "Importados (CSV)",
    permissions: { persist: true, export: false, note: "Permisos según lo declarado al importar cada archivo." },
    async search(q) {
      const rows = db
        .prepare(
          `SELECT b.* FROM businesses b JOIN sources s ON s.id = b.source_id
           WHERE s.kind = 'csv' AND (b.postal_code = ? OR b.postal_code IS NULL AND b.locality IS NOT NULL)
             AND (? = 'todos' OR b.sector = ?)
           ORDER BY b.id LIMIT ?`,
        )
        .all(q.postalCode, q.sector, q.sector, q.limit * 2) as {
        source_id: string; source_ref: string; name: string; sector: SourceBusiness["sector"]; address: string | null; locality: string | null;
        postal_code: string | null; phone_raw: string | null; source_url: string | null; business_status: SourceBusiness["businessStatus"]; brand_key: string | null;
      }[];
      const businesses: (SourceBusiness & { sourceId: string })[] = rows
        .filter((r) => r.postal_code === q.postalCode)
        .slice(0, q.limit)
        .map((r) => ({
          sourceId: r.source_id, sourceRef: r.source_ref, name: r.name, sector: r.sector, address: r.address, locality: r.locality,
          postalCode: r.postal_code, phone: r.phone_raw, email: null, website: r.source_url, profileUrl: null,
          businessStatus: r.business_status, brandKey: r.brand_key, fictitious: false,
        }));
      if (businesses.length === 0) {
        return { kind: "ok", businesses: [], partialReason: "No hay negocios importados con ese código postal." };
      }
      return { kind: "ok", businesses };
    },
  };
}
