import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { getConfig } from "@/server/config";
import { HttpError, route } from "@/server/http";
import { importCsv } from "@/importer/importService";

export const POST = route(
  async (req) => {
    const c = getConfig();
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > c.CSV_MAX_BYTES + 10_000) throw new HttpError(413, "Archivo demasiado grande");
    const form = await req.formData().catch(() => null);
    if (!form) throw new HttpError(400, "Formulario no válido");
    const file = form.get("archivo");
    if (!(file instanceof File)) throw new HttpError(400, "Falta el archivo CSV");
    if (file.size > c.CSV_MAX_BYTES) throw new HttpError(413, `El archivo supera ${Math.round(c.CSV_MAX_BYTES / 1000)} KB`);
    if (!/\.csv$/i.test(file.name)) throw new HttpError(415, "Solo se admiten archivos .csv");
    const sourceName = String(form.get("fuente") ?? "").trim().slice(0, 80);
    if (sourceName.length < 2) throw new HttpError(400, "Indica el nombre de la fuente de los datos");
    try {
      const r = importCsv(getDb(), await file.text(), {
        filename: file.name,
        sourceName,
        allowExport: form.get("exportable") === "si",
        authorizationConfirmed: form.get("autorizacion") === "si",
        maxRows: c.CSV_MAX_ROWS,
        maxBytes: c.CSV_MAX_BYTES,
      });
      return NextResponse.json(r);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(422, err instanceof Error ? err.message : "No se pudo importar");
    }
  },
  { mutation: true },
);
