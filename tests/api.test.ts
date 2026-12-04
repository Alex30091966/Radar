import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { resetConfigForTests } from "@/server/config";
import { openDb, setDbForTests, getDb } from "@/server/db";
import { POST as postBatch } from "@/app/api/batches/route";
import { listBatchSearches } from "@/server/repo";
import { parsePostalCodeList } from "@/domain/postalCode";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";
import { POST as postSearch } from "@/app/api/searches/route";
import { GET as getEvidence } from "@/app/api/evidence/[id]/route";
import { GET as getExport } from "@/app/api/export/route";

/** Seguridad de la aplicación: acceso local, sesión, mismo origen y validación. */
const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });

function req(url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  return new NextRequest(url, {
    method: init.method ?? "GET",
    headers: { host: new URL(url).host, ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

const body = { postalCode: "28012", sector: "peluquerias", source: "demo" };

function env(extra: Record<string, string>) {
  for (const k of ["REQUIRE_AUTH", "APP_PASSWORD", "SESSION_SECRET"]) delete process.env[k];
  Object.assign(process.env, { APP_MODE: "demo", DATA_DIR: path.join(os.tmpdir(), "radar-api-test") }, extra);
  resetConfigForTests();
}

beforeEach(() => {
  env({});
  setDbForTests(openDb(":memory:"));
});
afterAll(() => setDbForTests(null));

describe("lotes de códigos postales", () => {
  it("separa válidos, inválidos y duplicados", () => {
    expect(parsePostalCodeList("08170, 08160\n08170;99999 abc")).toEqual({ valid: ["08170", "08160"], invalid: ["99999", "abc"] });
  });
  it("crea una búsqueda por CP válido, protegido por mismo origen", async () => {
    const b = { postalCodes: "28012\n46001\n28012\n1234", sector: body.sector, source: body.source };
    expect((await postBatch(req("http://127.0.0.1:3000/api/batches", { method: "POST", body: b }), ctx())).status).toBe(403);
    const r = await postBatch(req("http://127.0.0.1:3000/api/batches", { method: "POST", headers: { origin: "http://127.0.0.1:3000" }, body: b }), ctx());
    expect(r.status).toBe(201);
    const j = (await r.json()) as { batchId: number; accepted: number; invalid: string[] };
    expect(j.accepted).toBe(2);
    expect(j.invalid).toEqual(["1234"]);
    expect(listBatchSearches(getDb(), j.batchId).map((x) => x.postal_code)).toEqual(["28012", "46001"]);
  });
});

describe("acceso en modo local", () => {
  it("acepta peticiones locales del mismo origen", async () => {
    const r = await postSearch(req("http://127.0.0.1:3000/api/searches", { method: "POST", headers: { origin: "http://127.0.0.1:3000" }, body }), ctx());
    expect(r.status).toBe(201);
  });
  it("rechaza mutaciones sin origen o desde otro sitio (CSRF)", async () => {
    expect((await postSearch(req("http://127.0.0.1:3000/api/searches", { method: "POST", body }), ctx())).status).toBe(403);
    expect((await postSearch(req("http://127.0.0.1:3000/api/searches", { method: "POST", headers: { origin: "https://malicioso.example" }, body }), ctx())).status).toBe(403);
    expect((await postSearch(req("http://127.0.0.1:3000/api/searches", { method: "POST", headers: { origin: "http://127.0.0.1:3000", "sec-fetch-site": "cross-site" }, body }), ctx())).status).toBe(403);
  });
  it("rechaza accesos no locales si no hay autenticación configurada", async () => {
    const r = await postSearch(req("http://radar.ejemplo.es/api/searches", { method: "POST", headers: { origin: "http://radar.ejemplo.es" }, body }), ctx());
    expect(r.status).toBe(403);
  });
  it("valida entradas en servidor", async () => {
    const h = { origin: "http://127.0.0.1:3000" };
    expect((await postSearch(req("http://127.0.0.1:3000/api/searches", { method: "POST", headers: h, body: { ...body, postalCode: "28A12" } }), ctx())).status).toBe(422);
    expect((await postSearch(req("http://127.0.0.1:3000/api/searches", { method: "POST", headers: h, body: { ...body, sector: "'; DROP TABLE" } }), ctx())).status).toBe(400);
  });
  it("las evidencias no admiten rutas arbitrarias", async () => {
    expect((await getEvidence(req("http://127.0.0.1:3000/api/evidence/x"), ctx({ id: "../../radar.db" }))).status).toBe(404);
    expect((await getEvidence(req("http://127.0.0.1:3000/api/evidence/x"), ctx({ id: "a".repeat(32) }))).status).toBe(404);
  });
  it("la exportación rechaza peticiones de otro sitio", async () => {
    const r = await getExport(req("http://127.0.0.1:3000/api/export?busqueda=1", { headers: { "sec-fetch-site": "cross-site" } }), ctx());
    expect([403, 404]).toContain(r.status);
  });
});

describe("acceso con autenticación (app publicada)", () => {
  it("exige sesión firmada", async () => {
    env({ REQUIRE_AUTH: "true", APP_PASSWORD: "clave-de-prueba", SESSION_SECRET: "s".repeat(40) });
    const url = "https://radar.ejemplo.es/api/searches";
    const h = { origin: "https://radar.ejemplo.es" };
    expect((await postSearch(req(url, { method: "POST", headers: h, body }), ctx())).status).toBe(401);
    expect((await postSearch(req(url, { method: "POST", headers: { ...h, cookie: `${SESSION_COOKIE}=v1.9999999999999.firma` }, body }), ctx())).status).toBe(401);
    const token = createSessionToken();
    expect((await postSearch(req(url, { method: "POST", headers: { ...h, cookie: `${SESSION_COOKIE}=${token}` }, body }), ctx())).status).toBe(201);
  });
});
