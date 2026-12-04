import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db";
import { HttpError, idParam, readJson, route } from "@/server/http";
import { decideCandidateManually, getBusiness } from "@/server/repo";
import { checkExternalUrl } from "@/net/urlPolicy";
import { recheckBusiness } from "@/server/services";

/** Confirmar o descartar manualmente un candidato de web oficial. */
const Body = z.object({ url: z.string().min(8).max(2048), accept: z.boolean(), note: z.string().max(500).default("") });

export const POST = route(
  async (req, ctx) => {
    const id = idParam.parse((await ctx.params).id);
    const db = getDb();
    if (!getBusiness(db, id)) throw new HttpError(404, "Negocio no encontrado");
    const body = await readJson(req, Body);
    const u = checkExternalUrl(body.url, body.url.includes(".radar.test") ? "fixtures" : "real");
    if (!u.ok) throw new HttpError(422, `URL no admitida: ${u.reason}`);
    decideCandidateManually(db, id, u.url.toString(), body.accept, body.note);
    const r = recheckBusiness(db, id);
    return NextResponse.json({ ok: true, jobId: r.job.id });
  },
  { mutation: true },
);
