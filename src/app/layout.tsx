import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { getConfig } from "@/server/config";

export const metadata: Metadata = {
  title: "Radar · negocios locales y auditoría web",
  description: "Aplicación privada para revisar negocios de un código postal, su web y sus vías de contacto comercial.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const c = getConfig();
  return (
    <html lang="es-ES">
      <body>
        <header className="top">
          <Link href="/" className="brand">Radar</Link>
          <nav>
            <Link href="/">Escáner</Link>
            <Link href="/codigo-postal">Por código postal</Link>
            <Link href="/importar">Importar CSV</Link>
          </nav>
          <span className={`mode ${c.APP_MODE === "real" ? "real" : ""}`} title="Modo activo">
            {c.APP_MODE === "demo" ? "Demo · datos ficticios" : "Datos reales"}
          </span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
