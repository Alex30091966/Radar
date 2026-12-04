import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db";
import { route, HttpError } from "@/server/http";
import { scanView } from "@/scan/scanView";

const idParam = z.coerce.number().int().positive();

export const GET = route(async (_req, ctx) => {
  const id = idParam.safeParse((await ctx.params).id);
  if (!id.success) throw new HttpError(404, "No encontrado");
  const v = scanView(getDb(), id.data);
  if (!v) throw new HttpError(404, "No encontrado");
  return NextResponse.json(v);
});
