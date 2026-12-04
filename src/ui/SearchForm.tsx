"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { SECTORS, DEFAULT_SECTOR } from "@/domain/labels";
import { api } from "./api";

export function SearchForm({ sources, defaultSource }: { sources: { id: string; label: string; available: boolean; reason: string }[]; defaultSource: string }) {
  const router = useRouter();
  const [cp, setCp] = useState("28012");
  const [sector, setSector] = useState<string>(DEFAULT_SECTOR);
  const [source, setSource] = useState(defaultSource);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [multi, setMulti] = useState(false);
  const [list, setList] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (multi) {
      setBusy(true);
      try {
        const r = await api<{ batchId: number }>("/api/batches", { method: "POST", body: { postalCodes: list, sector, source } });
        router.push(`/lotes/${r.batchId}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "No se pudo crear el lote");
        setBusy(false);
      }
      return;
    }
    // Validación en cliente: 5 dígitos como texto (se conservan los ceros iniciales).
    if (!/^\d{5}$/.test(cp.trim())) {
      setError("El código postal debe tener exactamente 5 dígitos (por ejemplo, 28012).");
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ searchId: number }>("/api/searches", { method: "POST", body: { postalCode: cp.trim(), sector, source } });
      router.push(`/busquedas/${r.searchId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo buscar");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="row">
        {multi ? (
          <label className="field">
            Códigos postales (uno por línea, o separados por comas)
            <textarea rows={4} value={list} onChange={(e) => setList(e.target.value)} placeholder={"08170\n08160\n28012"} style={{ width: 260 }} />
          </label>
        ) : (
          <label className="field">
            Código postal
            <input type="text" inputMode="numeric" autoComplete="postal-code" maxLength={5} value={cp} onChange={(e) => setCp(e.target.value)} aria-describedby="cp-ayuda" style={{ width: 120 }} />
          </label>
        )}
        <label className="field">
          Sector
          <select value={sector} onChange={(e) => setSector(e.target.value)}>
            {SECTORS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <label className="field">
          Fuente
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            {sources.map((s) => <option key={s.id} value={s.id} disabled={!s.available}>{s.label}{s.available ? "" : ` (${s.reason})`}</option>)}
          </select>
        </label>
        <button type="submit" disabled={busy}>{busy ? "Buscando…" : multi ? "Buscar en todos" : "Buscar negocios"}</button>
      </div>
      <label className="small"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> Varios códigos postales a la vez</label>
      <p id="cp-ayuda" className="muted small">Cinco dígitos. Se distingue un formato incorrecto de un código cuyo ámbito no se puede confirmar con la fuente activa.</p>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
