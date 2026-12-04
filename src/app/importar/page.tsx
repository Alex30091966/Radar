import { ImportForm } from "@/ui/ImportForm";
import { getConfig } from "@/server/config";
import { CSV_COLUMNS, CSV_REQUIRED } from "@/importer/importService";
import { SECTORS } from "@/domain/labels";

export const dynamic = "force-dynamic";

export default function ImportPage() {
  const c = getConfig();
  return (
    <>
      <section className="panel">
        <h1>Importar negocios desde CSV</h1>
        <p>Importa solo datos que tengas autorización para utilizar. Las filas inválidas se listan con su motivo y no impiden guardar las válidas.</p>
        <ImportForm />
      </section>
      <section className="panel small">
        <h2>Formato</h2>
        <ul>
          <li>Separador «,» o «;» (se detecta por la cabecera). UTF-8, con o sin BOM. Máximo {c.CSV_MAX_ROWS} filas y {Math.round(c.CSV_MAX_BYTES / 1000)} KB.</li>
          <li>Columnas: {CSV_COLUMNS.map((x) => <code key={x}>{x} </code>)}. Obligatorias: {CSV_REQUIRED.join(", ")}.</li>
          <li><code>sector</code>: {SECTORS.filter((s) => s.id !== "todos").map((s) => `${s.id} (${s.label})`).join(", ")}.</li>
          <li><code>codigo_postal</code>: 5 dígitos como texto (conserva ceros iniciales, p. ej. 08001).</li>
          <li><code>id_externo</code>: identificador estable en tu fuente; si falta, se deduplica por nombre + dirección + código postal.</li>
          <li><code>estado</code>: operativo, cerrado temporalmente o cerrado permanentemente.</li>
        </ul>
        <p>Ejemplo descargable: <a href="/ejemplo-negocios.csv">ejemplo-negocios.csv</a></p>
      </section>
    </>
  );
}
