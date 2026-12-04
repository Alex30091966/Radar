"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, fmtDate } from "./api";
import { FINDING_CATEGORY, FINDING_STATUS, LOCATION_MATCH, REVIEW_STATUS, SEARCH_STATUS, WEB_STATUS, sectorLabel } from "@/domain/labels";

interface Row {
  id: number;
  name: string;
  sector: string;
  address: string | null;
  locality: string | null;
  postal_code: string | null;
  location_match: "exacta" | "por_verificar";
  match_reason: string;
  review_status: keyof typeof REVIEW_STATUS;
  is_fictitious: number;
  webStatus: keyof typeof WEB_STATUS;
  officialUrl: string | null;
  contacts: { telefono: boolean; correo: boolean; formulario: boolean; perfil: boolean };
  mainFinding: { title: string; status: keyof typeof FINDING_STATUS; category: string } | null;
  findingCategories: string[];
  auditStatus: string | null;
  working: boolean;
  progress: string | null;
  lastCheck: string | null;
  priority: { level: "alta" | "media" | "baja"; score: number; reason: string };
}
interface View {
  search: { id: number; postal_code: string; sector: string; source_id: string; mode: string; status: keyof typeof SEARCH_STATUS; status_reason: string | null; created_at: string; result_limit: number };
  progress: string | null;
  results: Row[];
}

const WEB_CHIP: Record<string, string> = { encontrada: "ok", inaccesible: "bad", sin_verificar: "warn", sin_web: "info", incompleta: "warn", pendiente: "" };
const RUNNING = ["en_cola", "en_curso"];

export function Results({ id }: { id: number }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fWeb, setFWeb] = useState("todos");
  const [fCat, setFCat] = useState("todos");
  const [fContact, setFContact] = useState("todos");
  const [fReview, setFReview] = useState("todos");
  const [sort, setSort] = useState<"prioridad" | "fecha">("prioridad");

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const v = await api<View>(`/api/searches/${id}`);
        if (stop) return;
        setView(v);
        setError(null);
        const busy = RUNNING.includes(v.search.status) || v.results.some((r) => r.working);
        if (busy) timer = setTimeout(load, 1500);
      } catch (err) {
        // Se conservan los resultados válidos ya mostrados.
        if (!stop) setError(err instanceof Error ? err.message : "Error al actualizar");
        timer = setTimeout(load, 4000);
      }
    };
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id]);

  const rows = useMemo(() => {
    if (!view) return [];
    let r = view.results.filter((x) =>
      (fWeb === "todos" || x.webStatus === fWeb) &&
      (fCat === "todos" || (fCat === "ninguno" ? x.findingCategories.length === 0 : x.findingCategories.includes(fCat))) &&
      (fContact === "todos" || (fContact === "con" ? x.contacts.telefono || x.contacts.correo || x.contacts.formulario : !(x.contacts.telefono || x.contacts.correo || x.contacts.formulario))) &&
      (fReview === "todos" || x.review_status === fReview),
    );
    r = [...r].sort((a, b) => (sort === "prioridad" ? b.priority.score - a.priority.score || a.name.localeCompare(b.name) : (b.lastCheck ?? "").localeCompare(a.lastCheck ?? "")));
    return r;
  }, [view, fWeb, fCat, fContact, fReview, sort]);

  if (!view) return <div className="panel">{error ? <p className="error">{error}</p> : <p><span className="spinner" />Cargando búsqueda…</p>}</div>;
  const s = view.search;
  const exact = rows.filter((r) => r.location_match === "exacta");
  const doubtful = rows.filter((r) => r.location_match === "por_verificar");
  const running = RUNNING.includes(s.status);

  return (
    <>
      <section className="panel">
        <h1>{sectorLabel(s.sector)} en {s.postal_code}</h1>
        <p className="muted small">
          Fuente: {s.source_id === "demo" ? "Demo (datos ficticios)" : "Importados (CSV)"} · Modo {s.mode === "demo" ? "Demo" : "Datos reales"} · {fmtDate(s.created_at)} · Límite {s.result_limit}
        </p>
        <StatusBanner status={s.status} reason={s.status_reason} progress={view.progress} count={view.results.length} />
        {error && <p className="notice warn small">No se pudo actualizar ({error}). Se muestran los últimos resultados válidos.</p>}
        {view.results.length > 0 && (
          <p className="small">
            <a className="btn secondary" href={`/api/export?busqueda=${s.id}`}>Exportar CSV</a>{" "}
            <span className="muted">Solo campos con permiso de exportación. Sin evidencias ni notas.</span>
          </p>
        )}
      </section>

      {view.results.length > 0 && (
        <section className="panel">
          <div className="filters" role="group" aria-label="Filtros">
            <select value={fWeb} onChange={(e) => setFWeb(e.target.value)} aria-label="Estado web">
              <option value="todos">Estado web: todos</option>
              {Object.entries(WEB_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Tipo de hallazgo">
              <option value="todos">Hallazgo: todos</option>
              <option value="ninguno">Sin hallazgos</option>
              {Object.entries(FINDING_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select value={fContact} onChange={(e) => setFContact(e.target.value)} aria-label="Contacto">
              <option value="todos">Contacto: todos</option>
              <option value="con">Con contacto</option>
              <option value="sin">Sin contacto</option>
            </select>
            <select value={fReview} onChange={(e) => setFReview(e.target.value)} aria-label="Revisión">
              <option value="todos">Revisión: todos</option>
              {Object.entries(REVIEW_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value as "prioridad" | "fecha")} aria-label="Orden">
              <option value="prioridad">Ordenar por prioridad</option>
              <option value="fecha">Ordenar por última comprobación</option>
            </select>
          </div>
          <h2>Coinciden con el código postal ({exact.length})</h2>
          <ResultTable rows={exact} />
          {doubtful.length > 0 && (
            <>
              <h2 style={{ marginTop: 20 }}>Por verificar ({doubtful.length})</h2>
              <p className="muted small">La fuente los asocia a la zona, pero no declara ni se pudo verificar su código postal. No se incluyen entre las coincidencias exactas.</p>
              <ResultTable rows={doubtful} />
            </>
          )}
        </section>
      )}
      {!running && view.results.length === 0 && s.status !== "ambito_no_confirmado" && s.status !== "fallido" && (
        <section className="panel"><p>Sin resultados para este código postal y sector en la fuente seleccionada.</p></section>
      )}
    </>
  );
}

function StatusBanner({ status, reason, progress, count }: { status: string; reason: string | null; progress: string | null; count: number }) {
  if (status === "en_cola" || status === "en_curso")
    return <div className="notice"><span className="spinner" />Búsqueda en curso{progress ? `: ${progress}` : ""}. {count > 0 && `${count} resultado(s) por ahora.`}</div>;
  if (status === "ambito_no_confirmado") return <div className="notice warn"><strong>Ámbito no confirmado.</strong> {reason}</div>;
  if (status === "fallido") return <div className="notice bad"><strong>Error del proveedor.</strong> {reason ?? "La búsqueda no pudo completarse."}</div>;
  if (status === "cancelado") return <div className="notice warn"><strong>Búsqueda cancelada.</strong> Se conservan los resultados obtenidos.</div>;
  if (status === "parcial") return <div className="notice warn"><strong>Resultados parciales.</strong> {reason}</div>;
  return <div className="notice ok"><strong>Búsqueda completada.</strong> {reason ?? ""}</div>;
}

function ResultTable({ rows }: { rows: Row[] }) {
  if (rows.length === 0) return <p className="muted small">Ningún resultado con estos filtros.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr><th>Negocio</th><th>Dirección</th><th>CP</th><th>Estado web</th><th>Hallazgo principal</th><th>Contacto</th><th>Prioridad</th><th>Revisión</th><th>Última comprobación</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td><Link href={`/negocios/${r.id}`}>{r.name}</Link><div className="muted small">{sectorLabel(r.sector)}</div></td>
              <td>{r.address ?? "—"}<div className="muted small">{r.locality}</div></td>
              <td>{r.postal_code ?? "—"}<div><span className={`chip ${r.location_match === "exacta" ? "ok" : "warn"}`} title={r.match_reason}>{LOCATION_MATCH[r.location_match]}</span></div></td>
              <td>
                <span className={`chip ${WEB_CHIP[r.webStatus] ?? ""}`}>{WEB_STATUS[r.webStatus] ?? r.webStatus}</span>
                {r.working && <div className="small muted"><span className="spinner" />{r.progress || "Comprobando…"}</div>}
                {!r.working && r.auditStatus && <div className="small muted">Auditoría: {r.auditStatus}</div>}
              </td>
              <td>{r.mainFinding ? <><span className="small">{r.mainFinding.title}</span><div><span className="chip">{FINDING_STATUS[r.mainFinding.status]}</span></div></> : <span className="muted small">{r.auditStatus === "completado" ? "Sin hallazgos observados" : "—"}</span>}</td>
              <td className="small">{[r.contacts.telefono && "Teléfono", r.contacts.correo && "Correo", r.contacts.formulario && "Formulario", r.contacts.perfil && "Perfil"].filter(Boolean).join(", ") || <span className="muted">No encontrado</span>}</td>
              <td><span className={`chip ${r.priority.level}`}>{r.priority.level}</span><div className="small muted">{r.priority.reason}</div></td>
              <td>{REVIEW_STATUS[r.review_status]}</td>
              <td className="small">{fmtDate(r.lastCheck)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
