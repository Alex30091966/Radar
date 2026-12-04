import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db";
import { HttpError, idParam, readJson, route } from "@/server/http";
import { businessDetail } from "@/server/services";
import { getBusiness, updateReview } from "@/server/repo";

export const GET = route(async (_req, ctx) => {
  const id = idParam.parse((await ctx.params).id);
  const d = businessDetail(getDb(), id);
  if (!d) throw new HttpError(404, "Negocio no encontrado");
  return NextResponse.json(d);
});

const Patch = z.object({
  reviewStatus: z.enum(["pendiente", "revisado", "descartado"]).optional(),
  notes: z.string().max(5000).optional(),
});

export const PATCH = route(
  async (req, ctx) => {
    const id = idParam.parse((await ctx.params).id);
    const db = getDb();
    if (!getBusiness(db, id)) throw new HttpError(404, "Negocio no encontrado");
    updateReview(db, id, await readJson(req, Patch));
    return NextResponse.json({ ok: true });
  },
  { mutation: true },
);
