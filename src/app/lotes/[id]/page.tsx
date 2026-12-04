import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { getBatch, listBatchSearches } from "@/server/repo";
import { SEARCH_STATUS, sectorLabel, sourceLabel } from "@/domain/labels";
import { fmtDateServer } from "@/ui/format";

export const dynamic = "force-dynamic";

const ACTIVE = new Set(["en_cola", "en_curso"]);

export default async function BatchPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const db = getDb();
  const batch = getBatch(db, id);
  if (!batch) notFound();
  const rows = listBatchSearches(db, id);
  const pending = rows.filter((r) => ACTIVE.has(r.status)).length;
  const totals = rows.reduce((a, r) => ({ found: a.found + r.found, web: a.web + r.with_web, noWeb: a.noWeb + r.without_web }), { found: 0, web: 0, noWeb: 0 });
  const invalid = JSON.parse(batch.invalid_codes) as string[];
  return (
    <>
      {pending > 0 && <meta httpEquiv="refresh" content="15" />}
      <section className="panel">
        <h1>Lote de {batch.total} códigos postales</h1>
        <p className="muted small">
          {sectorLabel(batch.sector)} · {sourceLabel(batch.source_id)} · {fmtDateServer(batch.created_at)}
          {pending > 0 ? ` · ${pending} pendientes (la página se actualiza sola)` : " · terminado"}
        </p>
        <p>
          <strong>{totals.found}</strong> negocios · <strong>{totals.web}</strong> con web · <strong>{totals.noWeb}</strong> sin web
        </p>
        {invalid.length > 0 && <p className="error small">No válidos, no buscados: {invalid.join(", ")}</p>}
      </section>
      <section className="panel">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Código postal</th><th>Estado</th><th>Negocios</th><th>Con web</th><th>Sin web</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/busquedas/${r.id}`}>{r.postal_code}</Link></td>
                  <td title={r.status_reason ?? ""}>{SEARCH_STATUS[r.status as keyof typeof SEARCH_STATUS] ?? r.status}</td>
                  <td>{r.found}</td>
                  <td>{r.with_web}</td>
                  <td>{r.without_web}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
