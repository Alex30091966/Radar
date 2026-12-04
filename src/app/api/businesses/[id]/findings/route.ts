import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db";
import { HttpError, idParam, readJson, route } from "@/server/http";
import { getBusiness, reviewFinding } from "@/server/repo";

const Body = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{24}$/),
  decision: z.enum(["pendiente", "confirmado", "descartado"]),
  note: z.string().max(2000).default(""),
});

export const POST = route(
  async (req, ctx) => {
    const id = idParam.parse((await ctx.params).id);
    const db = getDb();
    if (!getBusiness(db, id)) throw new HttpError(404, "Negocio no encontrado");
    const b = await readJson(req, Body);
    reviewFinding(db, id, b.fingerprint, b.decision, b.note);
    return NextResponse.json({ ok: true });
  },
  { mutation: true },
);
