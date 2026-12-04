import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, nowIso } from "@/server/db";
import { readJson, route, HttpError } from "@/server/http";
import { activeJobFor, enqueue } from "@/jobs/queue";
import { getConfig } from "@/server/config";
import { listRecentScans } from "@/scan/scanView";

const Body = z.union([
  z.object({ query: z.string().trim().min(2).max(100) }),
  z.object({ lat: z.number().min(27).max(44.5), lon: z.number().min(-18.5).max(4.5) }),
]);

export const POST = route(
  async (req) => {
    if (getConfig().APP_MODE !== "real") throw new HttpError(409, "El escáner por municipio usa datos reales: pon APP_MODE=real en .env.");
    const body = await readJson(req, Body);
    const query = "query" in body ? body.query.replace(/[\u0000-\u001f<>]/g, "").trim() : `@${body.lat.toFixed(4)},${body.lon.toFixed(4)}`;
    if (query.length < 2) throw new HttpError(422, "Escribe el nombre del municipio.");
    const db = getDb();
    const key = `scan:${query.toLowerCase()}`;
    const active = activeJobFor(db, key);
    if (active) return NextResponse.json({ scanId: (JSON.parse(active.payload) as { scanId: number }).scanId, reused: true });
    const scanId = Number(db.prepare("INSERT INTO scans (query, status, created_at) VALUES (?, 'en_cola', ?)").run(query, nowIso()).lastInsertRowid);
    const { job, created } = enqueue(db, "search", key, { scanId });
    if (!created) {
      db.prepare("DELETE FROM scans WHERE id = ?").run(scanId);
      return NextResponse.json({ scanId: (JSON.parse(job.payload) as { scanId: number }).scanId, reused: true });
    }
    return NextResponse.json({ scanId, reused: false }, { status: 201 });
  },
  { mutation: true },
);

export const GET = route(async () => NextResponse.json({ scans: listRecentScans(getDb()) }));
