import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { checkPassword, createSessionToken, SESSION_COOKIE } from "@/server/auth";
import { assertSameOrigin, HttpError, readJson } from "@/server/http";
import { getConfig } from "@/server/config";

const attempts = new Map<string, { n: number; until: number }>();

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    if (!getConfig().REQUIRE_AUTH) throw new HttpError(400, "La autenticación no está activada en este modo");
    const key = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
    const a = attempts.get(key);
    if (a && a.n >= 5 && a.until > Date.now()) throw new HttpError(429, "Demasiados intentos. Espera unos minutos.");
    const { password } = await readJson(req, z.object({ password: z.string().min(1).max(200) }));
    if (!checkPassword(password)) {
      attempts.set(key, { n: (a?.n ?? 0) + 1, until: Date.now() + 10 * 60_000 });
      throw new HttpError(401, "Contraseña incorrecta");
    }
    attempts.delete(key);
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, createSessionToken(), {
      httpOnly: true,
      sameSite: "strict",
      secure: req.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 12 * 3600,
    });
    return res;
  } catch (err) {
    const e = err instanceof HttpError ? err : new HttpError(500, "Error interno");
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
}
