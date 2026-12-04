"use client";
import { useEffect, useRef, useState } from "react";
import { api, fmtDate } from "./api";
import {
  BUSINESS_STATUS,
  CONTACT_KIND,
  CONTACT_VERIFICATION,
  FINDING_CATEGORY,
  FINDING_STATUS,
  JOB_STATUS,
  REVIEW_STATUS,
  WEB_STATUS,
  sectorLabel,
} from "@/domain/labels";

/* Los datos externos se muestran siempre como texto (React escapa), y los enlaces
   solo si pasan la validación del servidor (safeHref). */

interface Detail {
  business: {
    id: number; name: string; sector: string; address: string | null; locality: string | null; postal_code: string | null;
    postal_code_basis: string; business_status: keyof typeof BUSINESS_STATUS; source_label: string; source_url: string | null;
    retrieved_at: string; review_status: keyof typeof REVIEW_STATUS; notes: string; review_updated_at: string; is_fictitious: number; source_allow_export: number;
  };
  resolution: { status: keyof typeof WEB_STATUS; official_url: string | null; location_url: string | null; reason: string; last_error: string | null; checked_at: string; sources_consulted: { fuente: string; resultado: string; fecha: string }[] } | null;
  candidates: { id: number; url: string; origin: string; url_kind: string; signals: { tipo: string; detalle: string; peso: number }[]; score: number; decision: string; decision_reason: string; decided_by: string; checked_at: string }[];
  contacts: { id: number; kind: keyof typeof CONTACT_KIND; value_raw: string; source_label: string; source_url: string | null; origin: string; verification: keyof typeof CONTACT_VERIFICATION; allow_export: number; retrieved_at: string }[];
  run: {
    id: number; status: string; target_url: string; started_at: string; finished_at: string | null; rules_version: string; mode: string;
    environment: Record<string, unknown>;
    pages: { kind: string; url: string; status: number | null; ok: boolean; note: string; transient?: boolean }[];
    scenarios: { id: string; label: string; device: string; status: string; notes: string[] }[];
    observations: { banner: { detected: boolean; firstLayer: string[]; secondLayer: string[] }; https: string; blocked: { url: string; reason: string }[]; transient: string[]; cookies_unknown: { name: string; domain: string }[] };
    limitations: string[];
  } | null;
  findings: {
    id: number; fingerprint: string; rule_id: string; rule_version: string; category: keyof typeof FINDING_CATEGORY; title: string; status: keyof typeof FINDING_STATUS;
    effective_status: keyof typeof FINDING_STATUS; url: string; observed_at: string; device: string | null; explanation: string;
    evidence: Record<string, unknown> & { capturas?: string[] }; repro_steps: string[]; limitations: string; review_decision: string | null; review_note: string | null;
  }[];
  evidence: { id: string; label: string; finding_fingerprint: string | null; expires_at: string }[];
  runs: { id: number; status: string; started_at: string; finished_at: string | null }[];
  jobs: { id: number; kind: string; status: keyof typeof JOB_STATUS; progress: string; error: string | null; created_at: string; finished_at: string | null }[];
  summary: { working: boolean; progress: string | null; priority: { level: string; reason: string } };
  audits: { enabled: true; label: string } | { enabled: false; reason: string };
}

function safeHref(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const x = new URL(u);
    return x.protocol === "http:" || x.protocol === "https:" ? x.toString() : null;
  } catch {
    return null;
  }
}

function ExtLink({ url }: { url: string | null }) {
  const h = safeHref(url);
  if (!h) return <span>{url ?? "—"}</span>;
  return <a href={h} target="_blank" rel="noopener noreferrer nofollow">{url}</a>;
}

export function BusinessDetail({ id }: { id: number }) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [notesDirty, setNotesDirty] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const notesDirtyRef = useRef(false);
  useEffect(() => {
    notesDirtyRef.current = notesDirty;
  }, [notesDirty]);

  const [reloadKey, setReloadKey] = useState(0);

  // Carga y sondeo mientras haya trabajos en curso. reloadKey fuerza una recarga.
  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      try {
        const x = await api<Detail>(`/api/businesses/${id}`);
        if (stop) return;
        setD(x);
        setError(null);
        setNotes((prev) => (notesDirtyRef.current ? prev : x.business.notes));
        if (x.summary.working) t = setTimeout(tick, 1500);
        else setRechecking(false);
      } catch (err) {
        if (!stop) setError(err instanceof Error ? err.message : "Error");
      }
    };
    tick();
    return () => {
      stop = true;
      if (t) clearTimeout(t);
    };
  }, [id, reloadKey]);

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setMsg(err instanceof Error ? `Error: ${err.message}` : "Error");
    }
  }

  if (!d) return <div className="panel">{error ? <p className="error">{error}</p> : <p><span className="spinner" />Cargando…</p>}</div>;
  const b = d.business;
  const r = d.resolution;
  const activeJob = d.jobs.find((j) => j.status === "en_cola" || j.status === "en_curso");
  const shotsFor = (fp: string, ids: string[] = []) => d.evidence.filter((e) => e.finding_fingerprint === fp || ids.includes(e.id));

  return (
    <>
      <section className="panel">
        <h1>{b.name}</h1>
        {b.is_fictitious ? <p className="chip warn">Dato ficticio de demostración</p> : null}
        <div className="grid2">
          <dl className="kv">
            <dt>Sector</dt><dd>{sectorLabel(b.sector)}</dd>
            <dt>Dirección</dt><dd>{b.address ?? "No encontrado"}{b.locality ? `, ${b.locality}` : ""}</dd>
            <dt>Código postal</dt><dd>{b.postal_code ?? "No encontrado"} <span className="muted small">({b.postal_code_basis === "declarado" ? "declarado por la fuente" : b.postal_code_basis === "direccion" ? "extraído de la dirección" : "sin confirmar"})</span></dd>
            <dt>Estado del negocio</dt><dd>{BUSINESS_STATUS[b.business_status]}</dd>
            <dt>Fuente</dt><dd>{b.source_label} · {fmtDate(b.retrieved_at)} · exportación {b.source_allow_export ? "permitida" : "no permitida"}</dd>
          </dl>
          <div>
            <p><span className={`chip ${d.summary.priority.level}`}>Prioridad {d.summary.priority.level}</span> <span className="small muted">{d.summary.priority.reason}</span></p>
            <div className="row">
              <label className="field">
                Estado de revisión
                <select value={b.review_status} onChange={(e) => act(() => api(`/api/businesses/${id}`, { method: "PATCH", body: { reviewStatus: e.target.value } }), "Estado guardado")}>
                  {Object.entries(REVIEW_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <button
                type="button"
                disabled={rechecking || !!activeJob}
                onClick={() => {
                  setRechecking(true);
                  act(() => api(`/api/businesses/${id}/recheck`, { method: "POST" }), "Comprobación en cola");
                }}
              >
                {activeJob ? "Comprobando…" : "Volver a comprobar"}
              </button>
              {activeJob && (
                <button type="button" className="danger" onClick={() => act(() => api(`/api/jobs/${activeJob.id}`, { method: "DELETE" }), "Cancelación solicitada")}>Cancelar</button>
              )}
            </div>
            {d.summary.working && <p className="small"><span className="spinner" />{d.summary.progress || "En curso"}</p>}
            {msg && <p className="small" role="status">{msg}</p>}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Notas privadas</h2>
        <p className="muted small">Solo para ti. No se sobrescriben al repetir una comprobación y no se exportan por defecto.</p>
        <textarea value={notes} maxLength={5000} onChange={(e) => { setNotes(e.target.value); setNotesDirty(true); }} aria-label="Notas privadas" />
        <button type="button" disabled={!notesDirty} onClick={() => act(async () => { await api(`/api/businesses/${id}`, { method: "PATCH", body: { notes } }); setNotesDirty(false); }, "Nota guardada")}>Guardar nota</button>
        <span className="muted small"> Última modificación: {fmtDate(b.review_updated_at)}</span>
      </section>

      <section className="panel">
        <h2>Web oficial</h2>
        {r ? (
          <>
            <p><span className={`chip ${r.status === "encontrada" ? "ok" : r.status === "inaccesible" ? "bad" : r.status === "sin_web" ? "info" : "warn"}`}>{WEB_STATUS[r.status]}</span> <span className="small">{r.reason}</span></p>
            {r.official_url && <p>Web: <ExtLink url={r.official_url} />{r.location_url && <> · Página de esta sucursal: <ExtLink url={r.location_url} /></>}</p>}
            {r.last_error && <p className="small">Error observado: {r.last_error}</p>}
            <h3>Fuentes consultadas ({fmtDate(r.checked_at)})</h3>
            <ul className="small">{r.sources_consulted.map((s, i) => <li key={i}>{s.fuente}: {s.resultado} <span className="muted">({fmtDate(s.fecha)})</span></li>)}</ul>
          </>
        ) : <p className="muted">Comprobación pendiente.</p>}
        {d.candidates.length > 0 && (
          <>
            <h3>Candidatos y motivos de atribución</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>URL</th><th>Tipo / origen</th><th>Señales</th><th>Decisión</th><th></th></tr></thead>
                <tbody>
                  {d.candidates.map((c) => (
                    <tr key={c.id}>
                      <td className="small"><ExtLink url={c.url} /></td>
                      <td className="small">{c.url_kind} · {c.origin}</td>
                      <td className="small">{c.signals.length ? c.signals.map((s, i) => <div key={i}>{s.detalle}</div>) : <span className="muted">—</span>}</td>
                      <td className="small"><strong>{c.decision}</strong> ({c.decided_by})<div className="muted">{c.decision_reason}</div></td>
                      <td>
                        {c.url_kind === "web" && c.decision !== "aceptado" && <button type="button" className="secondary" onClick={() => act(() => api(`/api/businesses/${id}/web`, { method: "POST", body: { url: c.url, accept: true } }), "Web confirmada manualmente")}>Confirmar</button>}
                        {c.url_kind === "web" && c.decision === "aceptado" && <button type="button" className="secondary" onClick={() => act(() => api(`/api/businesses/${id}/web`, { method: "POST", body: { url: c.url, accept: false } }), "Candidato descartado manualmente")}>Descartar</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <ManualWeb onSubmit={(url) => act(() => api(`/api/businesses/${id}/web`, { method: "POST", body: { url, accept: true, note: "Introducida por el usuario" } }), "Web registrada como decisión manual")} />
      </section>

      <section className="panel">
        <h2>Contacto comercial publicado</h2>
        <p className="muted small">Solo canales comerciales publicados. No se adivinan correos ni se envía nada: el contacto es manual.</p>
        {(["telefono", "correo", "formulario", "perfil"] as const).map((k) => {
          const list = d.contacts.filter((c) => c.kind === k);
          return (
            <div key={k} style={{ marginBottom: 8 }}>
              <strong>{CONTACT_KIND[k]}:</strong>{" "}
              {list.length === 0 ? <span className="muted">No encontrado</span> : (
                <ul className="small" style={{ margin: "4px 0" }}>
                  {list.map((c) => (
                    <li key={c.id}>
                      {k === "formulario" || k === "perfil" ? <ExtLink url={c.value_raw} /> : <span>{c.value_raw}</span>}{" "}
                      <span className="muted">· {c.source_label}{c.source_url ? <> (<ExtLink url={c.source_url} />)</> : null} · {CONTACT_VERIFICATION[c.verification]} · {fmtDate(c.retrieved_at)} · {c.origin === "manual" ? "corrección manual" : c.origin === "importado" ? "dato importado" : "observado"} · exportación {c.allow_export ? "permitida" : "no permitida"}</span>{" "}
                      {k !== "formulario" && <button type="button" className="secondary" style={{ padding: "2px 8px", fontSize: 12 }} onClick={() => { const v = prompt("Valor corregido", c.value_raw); if (v) act(() => api(`/api/businesses/${id}/contacts`, { method: "POST", body: { action: "correct", contactId: c.id, value: v } }), "Contacto corregido"); }}>Corregir</button>}{" "}
                      <button type="button" className="danger" style={{ padding: "2px 8px", fontSize: 12 }} onClick={() => act(() => api(`/api/businesses/${id}/contacts`, { method: "POST", body: { action: "delete", contactId: c.id } }), "Contacto eliminado")}>Eliminar</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        <AddContact onAdd={(kind, value) => act(() => api(`/api/businesses/${id}/contacts`, { method: "POST", body: { action: "add", kind, value } }), "Contacto añadido")} />
      </section>

      <section className="panel">
        <h2>Hallazgos</h2>
        {!d.audits.enabled && <p className="notice warn small">Auditorías desactivadas en este entorno: {d.audits.reason}</p>}
        {!d.run ? <p className="muted">{r?.status === "encontrada" ? "Auditoría pendiente." : "No hay auditoría: se necesita una web oficial encontrada."}</p> : (
          <>
            <p className="small">
              Última auditoría: <strong>{d.run.status}</strong> · {fmtDate(d.run.finished_at)} · <ExtLink url={d.run.target_url} /> · reglas {d.run.rules_version} · {d.run.mode === "fixtures" ? "fixtures locales" : "modo real"}
            </p>
            {d.run.limitations.length > 0 && <div className="notice warn small"><strong>Limitaciones:</strong><ul>{d.run.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul></div>}
            {d.findings.length === 0 && (
              <div className="notice ok small">
                <strong>Sin hallazgos observados.</strong> Páginas revisadas: {d.run.pages.filter((p) => p.ok).map((p) => p.kind).join(", ") || "ninguna"}. Escenarios completados: {d.run.scenarios.filter((s) => s.status === "completado").map((s) => s.label).join(", ") || "ninguno"}.
              </div>
            )}
            {d.findings.map((f) => (
              <article key={f.id} className="finding">
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                  <strong>{f.title}</strong>
                  <span>
                    <span className="chip">{FINDING_CATEGORY[f.category]}</span>{" "}
                    <span className={`chip ${f.effective_status === "posible_incidencia" ? "bad" : f.effective_status === "observado" ? "warn" : f.effective_status === "resuelto" ? "ok" : "info"}`}>{FINDING_STATUS[f.effective_status]}</span>
                  </span>
                </div>
                <p className="small">{f.explanation}</p>
                <p className="small muted">Página: <ExtLink url={f.url} /> · {fmtDate(f.observed_at)} · {f.device ?? "—"} · regla {f.rule_id} v{f.rule_version}</p>
                <details>
                  <summary className="small">Evidencia y pasos para reproducir</summary>
                  <pre className="evidence">{JSON.stringify(Object.fromEntries(Object.entries(f.evidence).filter(([k]) => k !== "capturas")), null, 2)}</pre>
                  <ol className="small">{f.repro_steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                  <p className="small"><strong>Limitaciones:</strong> {f.limitations}</p>
                  <div className="shots">
                    {shotsFor(f.fingerprint, f.evidence.capturas).map((e) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <figure key={e.id} style={{ margin: 0 }}><img src={`/api/evidence/${e.id}`} alt={e.label} /><figcaption className="small muted">{e.label} · caduca {fmtDate(e.expires_at)}</figcaption></figure>
                    ))}
                  </div>
                </details>
                <FindingReview f={f} onSave={(decision, note) => act(() => api(`/api/businesses/${id}/findings`, { method: "POST", body: { fingerprint: f.fingerprint, decision, note } }), "Revisión del hallazgo guardada")} />
              </article>
            ))}
            <details>
              <summary className="small">Páginas, escenarios y observaciones de la auditoría</summary>
              <h3>Páginas</h3>
              <ul className="small">{d.run.pages.map((p, i) => <li key={i}>{p.kind}: {p.url ? <ExtLink url={p.url} /> : "—"} → {p.status ?? "sin respuesta"} · {p.note}{p.transient ? " (fallo transitorio resuelto al reintentar)" : ""}</li>)}</ul>
              <h3>Escenarios de cookies</h3>
              <ul className="small">{d.run.scenarios.map((s) => <li key={s.id}>{s.label} ({s.device}): <strong>{s.status}</strong> — {s.notes.join("; ")}</li>)}</ul>
              <h3>Observaciones</h3>
              <ul className="small">
                <li>Aviso de cookies: {d.run.observations.banner.detected ? `sí. Primera capa: ${d.run.observations.banner.firstLayer.join(", ") || "—"}. Segunda capa: ${d.run.observations.banner.secondLayer.join(", ") || "—"}` : "no se observó"}</li>
                <li>HTTPS: {d.run.observations.https || "—"}</li>
                {d.run.observations.transient.map((t, i) => <li key={i}>{t}</li>)}
                {d.run.observations.blocked.length > 0 && <li>Bloqueado por la política de red: {d.run.observations.blocked.map((x) => `${x.url} (${x.reason})`).join("; ")}</li>}
              </ul>
              <h3>Entorno de la prueba</h3>
              <pre className="evidence">{JSON.stringify(d.run.environment, null, 2)}</pre>
            </details>
          </>
        )}
      </section>

      <section className="panel">
        <h2>Historial de comprobaciones</h2>
        <table>
          <thead><tr><th>Tipo</th><th>Estado</th><th>Inicio</th><th>Fin</th><th>Detalle</th></tr></thead>
          <tbody>
            {d.jobs.map((j) => (
              <tr key={j.id}><td>{j.kind === "audit" ? "Auditoría" : j.kind === "resolve" ? "Resolución de web" : j.kind}</td><td>{JOB_STATUS[j.status]}</td><td className="small">{fmtDate(j.created_at)}</td><td className="small">{fmtDate(j.finished_at)}</td><td className="small">{j.error ?? j.progress}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function ManualWeb({ onSubmit }: { onSubmit: (url: string) => void }) {
  const [url, setUrl] = useState("");
  return (
    <form className="row" style={{ marginTop: 12 }} onSubmit={(e) => { e.preventDefault(); if (url) onSubmit(url); setUrl(""); }}>
      <label className="field" style={{ flex: 1 }}>Corregir la web oficial (decisión manual)
        <input type="text" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={2048} />
      </label>
      <button type="submit" className="secondary">Guardar</button>
    </form>
  );
}

function AddContact({ onAdd }: { onAdd: (kind: string, value: string) => void }) {
  const [kind, setKind] = useState("telefono");
  const [value, setValue] = useState("");
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); if (value) onAdd(kind, value); setValue(""); }}>
      <label className="field">Añadir contacto
        <select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(CONTACT_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </label>
      <label className="field" style={{ flex: 1 }}>Valor<input type="text" value={value} onChange={(e) => setValue(e.target.value)} maxLength={300} /></label>
      <button type="submit" className="secondary">Añadir</button>
    </form>
  );
}

function FindingReview({ f, onSave }: { f: { review_decision: string | null; review_note: string | null }; onSave: (decision: string, note: string) => void }) {
  const [decision, setDecision] = useState(f.review_decision ?? "pendiente");
  const [note, setNote] = useState(f.review_note ?? "");
  return (
    <div className="row" style={{ marginTop: 8 }}>
      <label className="field small">Decisión del revisor
        <select value={decision} onChange={(e) => setDecision(e.target.value)}>
          <option value="pendiente">Pendiente</option>
          <option value="confirmado">Confirmado</option>
          <option value="descartado">Descartar hallazgo</option>
        </select>
      </label>
      <label className="field small" style={{ flex: 1 }}>Nota del revisor<input type="text" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /></label>
      <button type="button" className="secondary" onClick={() => onSave(decision, note)}>Guardar</button>
    </div>
  );
}
