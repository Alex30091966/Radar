"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "./api";
import type { ScanView } from "@/scan/scanView";

type Biz = ScanView["businesses"][number];

const ACTIVE = new Set(["en_cola", "en_curso"]);
const STATUS: Record<string, string> = {
  en_cola: "En cola", en_curso: "Escaneando", completado: "Completado", parcial: "Parcial",
  fallido: "Error", no_encontrado: "Municipio no encontrado", cancelado: "Cancelado",
};

function embed(lat: number, lon: number, d: number, marker = false) {
  const bbox = [lon - d * 1.6, lat - d, lon + d * 1.6, lat + d].map((n) => n.toFixed(5)).join(",");
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik${marker ? `&marker=${lat.toFixed(6)},${lon.toFixed(6)}` : ""}`;
}

function Radar({ v }: { v: ScanView }) {
  const lat = v.scan.lat, lon = v.scan.lon;
  const scanning = ACTIVE.has(v.scan.status);
  return (
    <div className="radar">
      {lat != null && lon != null && <iframe title={`Mapa de ${v.municipality}`} src={embed(lat, lon, 0.02)} loading="lazy" referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin" />}
      <div className="radar-rings" aria-hidden="true"><i /><i /><i /><i /></div>
      {scanning && <div className="radar-sweep" aria-hidden="true" />}
      <div className="radar-hud">
        {lat != null && lon != null && <span>LAT {lat.toFixed(4)} · LON {lon.toFixed(4)}</span>}
        <strong>{scanning ? `ESCANEO ${v.progress} %` : `ESCANEO ${STATUS[v.scan.status]?.toUpperCase() ?? v.scan.status}`}</strong>
      </div>
      <div className="radar-headline">
        {v.scan.status === "no_encontrado" || v.scan.status === "fallido"
          ? v.scan.status_reason
          : v.total === 0
            ? scanning ? "Buscando comercios…" : "No hay comercios registrados en este municipio."
            : <>En {v.municipality}, <b>{v.needing}</b> de {v.total} negocios necesitan ayuda digital</>}
      </div>
    </div>
  );
}

function Potential({ p }: { p: Biz["potential"] }) {
  const n = p === "alto" ? 3 : p === "medio" ? 2 : p === "bajo" ? 1 : 0;
  if (!n) return null;
  return <span className={`pot pot-${p}`}><span aria-hidden="true">{"●".repeat(n)}{"○".repeat(3 - n)}</span> potencial {p}</span>;
}

function Card({ b }: { b: Biz }) {
  const [open, setOpen] = useState(false);
  const maps = b.lat != null && b.lon != null ? `https://www.openstreetmap.org/?mlat=${b.lat}&mlon=${b.lon}#map=18/${b.lat}/${b.lon}` : null;
  const route = b.lat != null && b.lon != null ? `https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lon}` : null;
  return (
    <article className="biz">
      {b.lat != null && b.lon != null && (
        <div className="biz-map">
          <iframe title={`Ubicación de ${b.name}`} src={embed(b.lat, b.lon, 0.0018, true)} loading="lazy" referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin" />
          {maps && <a className="biz-open" href={maps} target="_blank" rel="noopener noreferrer">Abrir en el mapa</a>}
        </div>
      )}
      <div className="biz-body">
        <h3>{b.name}</h3>
        <p className="biz-meta">{b.categoryLabel} <Potential p={b.potential} /></p>
        {b.address && <p className="biz-addr">{b.address}</p>}
        {b.tags.length > 0 && <ul className="tags">{b.tags.map((t) => <li key={t}>✕ {t}</li>)}</ul>}
        <div className={`quepasa ${b.checked ? "" : "pending"}`}>
          <span>Qué le pasa</span>
          <p>{b.quePasa}</p>
        </div>
        <nav className="actions">
          <a className={b.phone ? "" : "off"} href={b.phone ? `tel:${b.phone.replace(/[^\d+]/g, "")}` : undefined} aria-disabled={!b.phone}>☎<b>Llamar</b></a>
          <a className={route ? "" : "off"} href={route ?? undefined} target="_blank" rel="noopener noreferrer">➤<b>Cómo llegar</b></a>
          <a className={b.web ? "" : "off"} href={b.web ?? undefined} target="_blank" rel="noopener noreferrer nofollow">◍<b>Sitio web</b></a>
          <a className={b.email ? "" : "off"} href={b.email ? `mailto:${b.email}` : undefined}>✉<b>Email</b></a>
        </nav>
        {b.offers.length > 0 && (
          <div className="offers">
            <span>Qué le puedes ofrecer</span>
            <ul>{b.offers.map((o) => <li key={o.titulo}><b>✓ {o.titulo}</b><p>{o.porque}</p></li>)}</ul>
          </div>
        )}
        <button type="button" className="link-btn" onClick={() => setOpen(!open)}>{open ? "Ocultar cómo lo sabemos" : "Cómo lo sabemos"}</button>
        {open && (
          <div className="how">
            <p>{b.webReason ?? "Comprobación de web pendiente."}</p>
            {b.evidence.length > 0 && <ul>{b.evidence.map((e, i) => <li key={i}>{e.detalle}</li>)}</ul>}
            {b.phone && <p>Teléfono: {b.phone} (ficha de OpenStreetMap)</p>}
            <p><Link href={`/negocios/${b.id}`}>Ficha completa</Link></p>
          </div>
        )}
      </div>
    </article>
  );
}

export function ScanResults({ id }: { id: number }) {
  const [v, setV] = useState<ScanView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cat, setCat] = useState("todos");
  const [onlyNeeding, setOnlyNeeding] = useState(true);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const data = await api<ScanView>(`/api/scans/${id}`);
        if (stop) return;
        setV(data);
        if (ACTIVE.has(data.scan.status) || data.businesses.some((b) => !b.checked)) timer = setTimeout(load, 3000);
      } catch (e) {
        if (!stop) setErr(e instanceof Error ? e.message : "Error");
      }
    };
    void load();
    return () => { stop = true; clearTimeout(timer); };
  }, [id]);

  const list = useMemo(() => {
    if (!v) return [];
    return v.businesses.filter((b) => (cat === "todos" || b.category === cat) && (!onlyNeeding || b.potential !== "ninguno" || !b.checked));
  }, [v, cat, onlyNeeding]);

  if (err) return <p className="scan-msg">{err}</p>;
  if (!v) return <p className="scan-msg">Cargando…</p>;
  const count = (c: ScanView["categories"][number]) => (onlyNeeding ? c.needing : c.total);
  return (
    <div className="scanner">
      <p className="scan-counter"><span className="dot" /> {v.tracked.toLocaleString("es-ES")} negocios rastreados · <Link href="/">Nuevo escaneo</Link></p>
      <Radar v={v} />
      {v.total > 0 && (
        <>
          <p className="scan-stats">{v.total} comercios · {v.withWeb} con web · {v.withoutWeb} sin web · {v.checked} de {v.total} comprobados{v.scan.status_reason ? ` · ${v.scan.status_reason}` : ""}</p>
          <div className="cats" role="tablist">
            <button type="button" className={cat === "todos" ? "on" : ""} onClick={() => setCat("todos")}>Todos<b>{onlyNeeding ? v.needing : v.total}</b></button>
            {v.categories.map((c) => (
              <button type="button" key={c.id} className={cat === c.id ? "on" : ""} onClick={() => setCat(c.id)}>{c.label}<b>{count(c)}</b></button>
            ))}
          </div>
          <label className="only"><input type="checkbox" checked={onlyNeeding} onChange={(e) => setOnlyNeeding(e.target.checked)} /> Solo los que necesitan algo</label>
          <div className="biz-list">{list.map((b) => <Card key={b.id} b={b} />)}</div>
          {list.length === 0 && <p className="scan-msg">No hay negocios con ese filtro.</p>}
        </>
      )}
      <p className="scan-foot">Mapas: © colaboradores de OpenStreetMap. Negocios: © Overture Maps Foundation y OpenStreetMap. «No hemos encontrado» se refiere a la portada y a una página de contacto o reservas de su web.</p>
    </div>
  );
}
