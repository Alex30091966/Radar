"use client";
import { useState } from "react";

export default function LoginPage() {
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) });
    if (r.ok) window.location.href = "/";
    else setError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Error");
  }
  return (
    <section className="panel" style={{ maxWidth: 420 }}>
      <h1>Acceso</h1>
      <form onSubmit={submit}>
        <label className="field">Contraseña<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" /></label>
        <p><button type="submit">Entrar</button></p>
        {error && <p className="error">{error}</p>}
      </form>
    </section>
  );
}
