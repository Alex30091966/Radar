import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/server/db";
import { HttpError, idParam, readJson, route } from "@/server/http";
import { correctContact, getBusiness, softDeleteContact, upsertContact } from "@/server/repo";
import { normalizeEmail, normalizePhone } from "@/domain/normalize";
import { checkExternalUrl } from "@/net/urlPolicy";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), kind: z.enum(["telefono", "correo", "formulario", "perfil"]), value: z.string().min(3).max(300) }),
  z.object({ action: z.literal("correct"), contactId: z.number().int().positive(), value: z.string().min(3).max(300) }),
  z.object({ action: z.literal("delete"), contactId: z.number().int().positive() }),
]);

function normalize(kind: string, value: string): string {
  if (kind === "telefono") {
    const n = normalizePhone(value);
    if (!n) throw new HttpError(422, "Teléfono no válido");
    return n;
  }
  if (kind === "correo") {
    const n = normalizeEmail(value);
    if (!n) throw new HttpError(422, "Correo no válido");
    return n;
  }
  const u = checkExternalUrl(value, value.includes(".radar.test") ? "fixtures" : "real");
  if (!u.ok) throw new HttpError(422, `Enlace no válido: ${u.reason}`);
  return u.url.toString();
}

export const POST = route(
  async (req, ctx) => {
    const id = idParam.parse((await ctx.params).id);
    const db = getDb();
    if (!getBusiness(db, id)) throw new HttpError(404, "Negocio no encontrado");
    const body = await readJson(req, Body);
    if (body.action === "add") {
      const n = normalize(body.kind, body.value);
      upsertContact(db, { businessId: id, kind: body.kind, raw: body.value.trim(), normalized: n, sourceLabel: "Alta manual", sourceUrl: null, origin: "manual", verification: "manual", allowExport: true });
    } else if (body.action === "correct") {
      const kind = (db.prepare("SELECT kind FROM contacts WHERE id = ? AND business_id = ?").get(body.contactId, id) as { kind: string } | undefined)?.kind;
      if (!kind) throw new HttpError(404, "Contacto no encontrado");
      if (!correctContact(db, id, body.contactId, body.value.trim(), normalize(kind, body.value))) throw new HttpError(404, "Contacto no encontrado");
    } else if (!softDeleteContact(db, id, body.contactId)) throw new HttpError(404, "Contacto no encontrado");
    return NextResponse.json({ ok: true });
  },
  { mutation: true },
);
