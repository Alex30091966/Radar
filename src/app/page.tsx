import Link from "next/link";
import { getDb } from "@/server/db";
import { getConfig } from "@/server/config";
import { listRecentScans } from "@/scan/scanView";
import { ScanForm } from "@/ui/ScanForm";
import { fmtDateServer } from "@/ui/format";

export const dynamic = "force-dynamic";

export default function Home() {
  const c = getConfig();
  const db = getDb();
  const tracked = (db.prepare("SELECT COUNT(*) AS n FROM businesses WHERE source_id = 'osm'").get() as { n: number }).n;
  const scans = listRecentScans(db, 8);
  const enabled = c.APP_MODE === "real";
  return (
    <div className="scanner">
      <section className="scan-hero">
        <p className="scan-counter"><span className="dot" /> {tracked.toLocaleString("es-ES")} negocios rastreados</p>
        <h1>Escanea un municipio y descubre <em>qué comercios necesitan ayuda digital</em>.</h1>
        <p className="scan-sub">Escribe el municipio: Radar busca sus comercios, comprueba si tienen web, WhatsApp y reservas online, y te dice qué ofrecer a cada uno.</p>
        <ScanForm enabled={enabled} reason="El escáner usa datos reales: pon APP_MODE=real en .env y reinicia." />
      </section>
      {scans.length > 0 && (
        <section className="scan-recent">
          <h2>Escaneos recientes</h2>
          <ul>
            {scans.map((s) => (
              <li key={s.id}><Link href={`/escaner/${s.id}`}>{s.place_name ?? s.query}</Link> <span>{fmtDateServer(s.created_at)}</span></li>
            ))}
          </ul>
        </section>
      )}
      <p className="scan-foot">Datos de negocios: © Overture Maps Foundation (CDLA Permissive 2.0) y © colaboradores de OpenStreetMap (ODbL). «No tiene web» significa que su ficha no indica web y que no existe ninguna web con su nombre en los dominios probados.</p>
    </div>
  );
}
