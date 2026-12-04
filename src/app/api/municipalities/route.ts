import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { route } from "@/server/http";
import { matchMunicipalities, municipalityCount } from "@/scan/municipalities";

/** Sugerencias de municipios de Cataluña para el buscador del escáner. */
export const GET = route(async (req) => {
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 100);
  const db = getDb();
  const loaded = municipalityCount(db);
  const items = q.trim().length >= 2 ? matchMunicipalities(db, q, 8).map((m) => ({ name: m.row.name, exact: m.exact })) : [];
  return NextResponse.json({ loaded, items });
});
