import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { HttpError, idParam, route } from "@/server/http";
import { recheckBusiness } from "@/server/services";
import { getBusiness } from "@/server/repo";

/** «Volver a comprobar». Idempotente mientras haya un trabajo activo. */
export const POST = route(
  async (_req, ctx) => {
    const id = idParam.parse((await ctx.params).id);
    const db = getDb();
    if (!getBusiness(db, id)) throw new HttpError(404, "Negocio no encontrado");
    const r = recheckBusiness(db, id);
    return NextResponse.json({ jobId: r.job.id, reused: r.reused }, { status: r.reused ? 200 : 202 });
  },
  { mutation: true },
);
