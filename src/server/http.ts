import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { accessDecision, SESSION_COOKIE } from "./auth";
import { log, safeError } from "./log";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Mismo origen para mutaciones: evita que otros sitios lancen búsquedas o auditorías. */
export function assertSameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") throw new HttpError(403, "Petición de otro sitio rechazada");
  if (!origin || !host) throw new HttpError(403, "Falta el origen de la petición");
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new HttpError(403, "Origen no válido");
  }
  if (originHost !== host) throw new HttpError(403, "Origen distinto rechazado");
}

export function assertAccess(req: NextRequest) {
  const d = accessDecision(req.headers.get("host"), req.cookies.get(SESSION_COOKIE)?.value);
  if (!d.ok) throw new HttpError(d.status, d.message);
}

export async function readJson<T extends z.ZodTypeAny>(req: NextRequest, schema: T, maxBytes = 20_000): Promise<z.infer<T>> {
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) throw new HttpError(415, "Se esperaba JSON");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "Cuerpo demasiado grande");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, "JSON no válido");
  }
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`).join("; "));
  return r.data;
}

export const idParam = z.coerce.number().int().positive().max(2_147_483_647);

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** Envuelve una ruta: acceso, mismo origen en mutaciones y errores saneados. */
export function route(fn: Handler, opts: { mutation?: boolean } = {}): Handler {
  return async (req, ctx) => {
    try {
      assertAccess(req);
      if (opts.mutation) assertSameOrigin(req);
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) return NextResponse.json({ error: err.message }, { status: err.status });
      log("error", "api.error", { path: req.nextUrl.pathname, error: safeError(err) });
      return NextResponse.json({ error: "Error interno. Revisa los logs del servidor." }, { status: 500 });
    }
  };
}
