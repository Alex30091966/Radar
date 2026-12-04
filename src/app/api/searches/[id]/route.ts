import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { HttpError, idParam, route } from "@/server/http";
import { searchView } from "@/server/services";

export const GET = route(async (_req, ctx) => {
  const id = idParam.parse((await ctx.params).id);
  const v = searchView(getDb(), id);
  if (!v) throw new HttpError(404, "Búsqueda no encontrada");
  return NextResponse.json(v);
});
