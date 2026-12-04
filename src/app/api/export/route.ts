import { getDb } from "@/server/db";
import { HttpError, idParam, route } from "@/server/http";
import { exportSearchCsv } from "@/export/exportService";
import { getSearch } from "@/server/repo";

export const GET = route(async (req) => {
  const id = idParam.safeParse(req.nextUrl.searchParams.get("busqueda"));
  if (!id.success) throw new HttpError(400, "Falta la búsqueda");
  const db = getDb();
  if (!getSearch(db, id.data)) throw new HttpError(404, "Búsqueda no encontrada");
  // Exportar es una lectura, pero se exige mismo sitio para que otra web no la dispare.
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "Petición de otro sitio rechazada");
  const r = exportSearchCsv(db, id.data, { includeNotes: req.nextUrl.searchParams.get("notas") === "1" });
  return new Response(r.csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="radar-busqueda-${id.data}.csv"`,
      "cache-control": "private, no-store",
      "x-radar-exportados": String(r.exported),
      "x-radar-excluidos": String(r.excluded),
    },
  });
});
