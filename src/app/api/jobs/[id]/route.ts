import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { HttpError, idParam, route } from "@/server/http";
import { getJob, requestCancel } from "@/jobs/queue";

export const GET = route(async (_req, ctx) => {
  const id = idParam.parse((await ctx.params).id);
  const j = getJob(getDb(), id);
  if (!j) throw new HttpError(404, "Trabajo no encontrado");
  return NextResponse.json({ id: j.id, kind: j.kind, status: j.status, progress: j.progress, error: j.error });
});

/** Cancelar un trabajo en cola o en curso. */
export const DELETE = route(
  async (_req, ctx) => {
    const id = idParam.parse((await ctx.params).id);
    const j = requestCancel(getDb(), id);
    if (!j) throw new HttpError(404, "Trabajo no encontrado");
    return NextResponse.json({ id: j.id, status: j.status, cancelRequested: !!j.cancel_requested });
  },
  { mutation: true },
);
