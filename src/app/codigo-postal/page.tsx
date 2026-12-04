import Link from "next/link";
import { getDb } from "@/server/db";
import { getConfig } from "@/server/config";
import { apiUsageThisMonth, listRecentBatches, listRecentSearches } from "@/server/repo";
import { listProviders } from "@/providers/registry";
import { visitPolicy } from "@/jobs/visitPolicy";
import { SearchForm } from "@/ui/SearchForm";
import { SEARCH_STATUS, sectorLabel, sourceLabel } from "@/domain/labels";
import { fmtDateServer } from "@/ui/format";

export const dynamic = "force-dynamic";

export default function Home() {
  const c = getConfig();
  const providers = listProviders();
  const searches = listRecentSearches(getDb(), 10);
  const batches = listRecentBatches(getDb(), 5);
  const googleUsed = apiUsageThisMonth(getDb(), "google");
  const vp = visitPolicy();
  return (
    <>
      <section className="panel">
        <h1>Buscar negocios por código postal</h1>
        <SearchForm sources={providers} defaultSource={c.APP_MODE === "demo" ? "demo" : c.GOOGLE_PLACES_API_KEY ? "google" : c.OSM_ENABLED ? "osm" : "csv"} />
        <div className="notice small">
          <strong>Modo {c.APP_MODE === "demo" ? "Demo" : "Datos reales"}.</strong>{" "}
          {c.APP_MODE === "demo"
            ? "Los negocios y webs son ficticios (dominios *.radar.test servidos localmente). No se contacta con negocios reales."
            : `Consultas a Google este mes: ${googleUsed}${c.GOOGLE_MONTHLY_REQUEST_CAP ? ` de ${c.GOOGLE_MONTHLY_REQUEST_CAP} (tope gratuito; al llegar, la app deja de consultar)` : " (sin tope)"}.`}{" "}
          Visitas a webs: {vp.enabled ? vp.label : `desactivadas — ${vp.reason}`}. Límite de resultados por búsqueda: {c.searchLimit}.
        </div>
      </section>
      {batches.length > 0 && (
        <section className="panel">
          <h2>Lotes recientes</h2>
          <ul>
            {batches.map((b) => (
              <li key={b.id}><Link href={`/lotes/${b.id}`}>{b.total} códigos postales · {sectorLabel(b.sector)} · {fmtDateServer(b.created_at)}</Link></li>
            ))}
          </ul>
        </section>
      )}
      <section className="panel">
        <h2>Búsquedas recientes</h2>
        {searches.length === 0 ? (
          <p className="muted">Todavía no hay búsquedas.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Fecha</th><th>Código postal</th><th>Sector</th><th>Fuente</th><th>Estado</th></tr></thead>
              <tbody>
                {searches.map((s) => (
                  <tr key={s.id}>
                    <td><Link href={`/busquedas/${s.id}`}>{fmtDateServer(s.created_at)}</Link></td>
                    <td>{s.postal_code}</td>
                    <td>{sectorLabel(s.sector)}</td>
                    <td>{sourceLabel(s.source_id)}</td>
                    <td>{SEARCH_STATUS[s.status as keyof typeof SEARCH_STATUS] ?? s.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
