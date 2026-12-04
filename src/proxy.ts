import { NextResponse, type NextRequest } from "next/server";
import { accessDecision, SESSION_COOKIE } from "@/server/auth";

/**
 * Primera barrera de acceso para las páginas. Cada ruta de API vuelve a
 * comprobar acceso por su cuenta (no se depende solo de este proxy).
 */
export function proxy(req: NextRequest) {
  const d = accessDecision(req.headers.get("host"), req.cookies.get(SESSION_COOKIE)?.value);
  if (d.ok) return NextResponse.next();
  if (d.status === 401 && !req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.redirect(new URL("/acceso", req.url));
  }
  return new NextResponse(d.message, { status: d.status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|acceso|api/auth/).*)"],
};
