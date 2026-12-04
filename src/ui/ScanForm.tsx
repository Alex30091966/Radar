"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "./api";

export function ScanForm({ enabled, reason }: { enabled: boolean; reason: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [sug, setSug] = useState<string[]>([]);

  // Sugerencias de municipios de Cataluña mientras se escribe (si la lista ya está cargada).
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2 || /^\d+$/.test(t)) return;
    const ctl = new AbortController();
    const id = setTimeout(() => {
      fetch(`/api/municipalities?q=${encodeURIComponent(t)}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then((d: { items: { name: string }[] }) => setSug(d.items.map((i) => i.name)))
        .catch(() => {});
    }, 200);
    return () => { clearTimeout(id); ctl.abort(); };
  }, [q]);

  async function start(body: { query: string } | { lat: number; lon: number }) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ scanId: number }>("/api/scans", { method: "POST", body });
      router.push(`/escaner/${r.scanId}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "No se pudo escanear");
      setBusy(false);
    }
  }

  function locate() {
    if (!navigator.geolocation) return setMsg("Este navegador no permite la ubicación: escribe tu municipio.");
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => void start({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => { setBusy(false); setMsg("Sin permiso de ubicación: escribe tu municipio."); },
      { timeout: 10_000, maximumAge: 600_000 },
    );
  }

  return (
    <form className="scan-form" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 2) void start({ query: q.trim() }); }}>
      <div className="scan-input">
        <span aria-hidden="true">›</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Municipio o código postal: Cardedeu, 08440…" aria-label="Municipio o código postal" list="municipios-sugeridos" autoComplete="off" maxLength={100} disabled={!enabled || busy} />
        <button type="submit" disabled={!enabled || busy || q.trim().length < 2}>{busy ? "Escaneando…" : "Escanear"}</button>
      </div>
      <datalist id="municipios-sugeridos">{(q.trim().length < 2 || /^\d+$/.test(q.trim()) ? [] : sug).map((n) => <option key={n} value={n} />)}</datalist>
      <button type="button" className="link-btn" onClick={locate} disabled={!enabled || busy}>◎ Usar mi ubicación</button>
      {!enabled && <p className="scan-msg">{reason}</p>}
      {msg && <p className="scan-msg" role="alert">{msg}</p>}
    </form>
  );
}
