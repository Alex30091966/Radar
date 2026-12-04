"use client";
import { useState } from "react";
import Link from "next/link";

interface Result {
  batchId: number;
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  rows: { row: number; status: string; errors: string[]; businessId?: number }[];
}

export function ImportForm() {
  const [res, setRes] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setRes(null);
    setBusy(true);
    try {
      const r = await fetch("/api/import", { method: "POST", body: new FormData(e.currentTarget) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? `Error ${r.status}`);
      setRes(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form onSubmit={submit}>
        <div className="row">
          <label className="field">Archivo CSV<input type="file" name="archivo" accept=".csv,text/csv" required /></label>
          <label className="field">Nombre de la fuente<input type="text" name="fuente" required maxLength={80} placeholder="p. ej., Listado propio 2026" /></label>
        </div>
        <p><label><input type="checkbox" name="autorizacion" value="si" required /> Confirmo que tengo autorización para utilizar estos datos.</label></p>
        <p><label><input type="checkbox" name="exportable" value="si" /> Los términos de esta fuente permiten exportar estos datos.</label></p>
        <button type="submit" disabled={busy}>{busy ? "Importando…" : "Importar"}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {res && (
        <div style={{ marginTop: 16 }}>
          <p className="notice ok">Filas: {res.total} · válidas: {res.valid} · inválidas: {res.invalid} · duplicadas: {res.duplicates}. Las filas válidas se guardaron aunque haya inválidas.</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Fila</th><th>Estado</th><th>Detalle</th></tr></thead>
              <tbody>
                {res.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.row}</td>
                    <td><span className={`chip ${r.status === "valida" ? "ok" : r.status === "duplicada" ? "warn" : "bad"}`}>{r.status}</span></td>
                    <td className="small">{r.errors.join("; ")} {r.businessId && <Link href={`/negocios/${r.businessId}`}>ver ficha</Link>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
