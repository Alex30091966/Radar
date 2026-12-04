import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db";
import { getConfig } from "@/server/config";
import { readJson, route, HttpError } from "@/server/http";
import { parsePostalCodeList } from "@/domain/postalCode";
import { SECTOR_IDS } from "@/domain/labels";
import { startBatch } from "@/server/services";

const Body = z.object({
  postalCodes: z.string().max(200_000),
  sector: z.enum(SECTOR_IDS),
  source: z.enum(["demo", "google", "osm", "csv"]),
});

export const POST = route(
  async (req) => {
    const body = await readJson(req, Body);
    const { valid, invalid } = parsePostalCodeList(body.postalCodes);
    if (valid.length === 0) throw new HttpError(422, "No hay ningún código postal válido en la lista.");
    const max = getConfig().BATCH_MAX_POSTAL_CODES;
    if (valid.length > max) throw new HttpError(422, `La lista tiene ${valid.length} códigos postales; el máximo por lote es ${max} (BATCH_MAX_POSTAL_CODES).`);
    const r = startBatch(getDb(), { postalCodes: valid, invalid, sector: body.sector, source: body.source });
    if ("error" in r) throw new HttpError(409, r.error!);
    return NextResponse.json({ ...r, accepted: valid.length, invalid }, { status: 201 });
  },
  { mutation: true },
);
