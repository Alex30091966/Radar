import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db";
import { readJson, route, HttpError } from "@/server/http";
import { checkPostalCode } from "@/domain/postalCode";
import { SECTOR_IDS } from "@/domain/labels";
import { startSearch } from "@/server/services";
import { listRecentSearches } from "@/server/repo";

const Body = z.object({
  postalCode: z.string().max(10),
  sector: z.enum(SECTOR_IDS),
  source: z.enum(["demo", "google", "osm", "csv"]),
});

export const POST = route(
  async (req) => {
    const body = await readJson(req, Body);
    const cp = checkPostalCode(body.postalCode);
    if (!cp.ok) throw new HttpError(422, cp.message);
    const r = startSearch(getDb(), { postalCode: cp.value, sector: body.sector, source: body.source });
    if ("error" in r) throw new HttpError(409, r.error!);
    return NextResponse.json(r, { status: r.reused ? 200 : 201 });
  },
  { mutation: true },
);

export const GET = route(async () => NextResponse.json({ searches: listRecentSearches(getDb(), 15) }));
