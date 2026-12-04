import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { getDb } from "@/server/db";
import { HttpError, route } from "@/server/http";
import { evidenceRoot } from "@/audit/persist";

/** Evidencias privadas: solo con acceso autorizado, sin caché y con ruta confinada. */
export const GET = route(async (_req, ctx) => {
  const id = z.string().regex(/^[a-f0-9]{32}$/).safeParse((await ctx.params).id);
  if (!id.success) throw new HttpError(404, "No encontrada");
  const row = getDb().prepare("SELECT rel_path, expires_at FROM evidence_files WHERE id = ?").get(id.data) as { rel_path: string; expires_at: string } | undefined;
  if (!row || row.expires_at < new Date().toISOString()) throw new HttpError(404, "No encontrada o caducada");
  const root = evidenceRoot();
  const file = path.resolve(root, row.rel_path);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) throw new HttpError(404, "No encontrada");
  return new Response(new Uint8Array(fs.readFileSync(file)), {
    headers: { "content-type": "image/png", "cache-control": "private, no-store", "content-security-policy": "default-src 'none'", "x-content-type-options": "nosniff" },
  });
});
