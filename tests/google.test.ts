import { describe, it, expect } from "vitest";
import { createGooglePlacesProvider, mapPlace, sectorFromType } from "@/providers/googlePlaces";

const place = (id: string, cp: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  displayName: { text: `Negocio ${id}` },
  formattedAddress: "Carrer Major 1, 08170 Montornès del Vallès",
  addressComponents: [
    { longText: "Carrer Major", types: ["route"] },
    { longText: "1", types: ["street_number"] },
    { longText: "Montornès del Vallès", types: ["locality"] },
    ...(cp ? [{ longText: cp, types: ["postal_code"] }] : []),
  ],
  nationalPhoneNumber: "935 00 00 00",
  websiteUri: "https://negocio.example/",
  businessStatus: "OPERATIONAL",
  primaryType: "hair_salon",
  ...extra,
});

describe("fuente Google Places", () => {
  it("mapea campos y tipos", () => {
    const b = mapPlace(place("a", "08170") as never)!;
    expect(b).toMatchObject({ sourceRef: "a", address: "Carrer Major 1", locality: "Montornès del Vallès", postalCode: "08170", sector: "peluquerias", businessStatus: "operativo", website: "https://negocio.example/" });
    expect(sectorFromType("spanish_restaurant")).toBe("restaurantes");
    expect(sectorFromType("bakery")).toBe("otros");
    expect(mapPlace({ ...place("x", null), websiteUri: "javascript:alert(1)" } as never)!.website).toBeNull();
  });

  it("filtra por CP, pagina y envía la clave solo en cabecera", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = JSON.parse(String(init.body));
      if (body.pageToken) return new Response(JSON.stringify({ places: [place("c", null)] }), { status: 200 });
      return new Response(JSON.stringify({ places: [place("a", "08170"), place("b", "08100"), place("a", "08170")], nextPageToken: "t2" }), { status: 200 });
    }) as unknown as typeof fetch;
    const p = createGooglePlacesProvider({ apiKey: "CLAVE", fetchImpl: f, maxPagesPerQuery: 2 });
    const r = await p.search({ country: "ES", postalCode: "08170", sector: "peluquerias", limit: 50 });
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.businesses.map((b) => b.sourceRef)).toEqual(["a", "c"]);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).not.toContain("CLAVE");
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("CLAVE");
    expect(JSON.parse(String(calls[0].init.body)).textQuery).toBe("peluquerías 08170 España");
    expect(p.permissions.export).toBe(false);
  });

  it("clave rechazada: no disponible con mensaje claro", async () => {
    const f = (async () => new Response("{}", { status: 403 })) as unknown as typeof fetch;
    const r = await createGooglePlacesProvider({ apiKey: "x", fetchImpl: f }).search({ country: "ES", postalCode: "08170", sector: "todos", limit: 50 });
    expect(r.kind === "no_disponible" && r.reason).toMatch(/clave/);
  });
});

import { openDb } from "@/server/db";
import { ensureSource, upsertBusiness } from "@/server/repo";
import { resolveBusinessWeb } from "@/resolver/resolveWeb";

describe("web según la ficha de Google (sin visitas)", () => {
  const db = openDb(":memory:");
  ensureSource(db, { id: "google", kind: "provider", label: "Google Places", persist: true, export: false });
  const base = { name: "", sector: "otros" as const, address: "Carrer Major 1", locality: "Montornès", postalCode: "08170", phone: null, email: null, profileUrl: null, businessStatus: "operativo" as const, brandKey: null, fictitious: false };
  const deps = { db, webSearch: null, fetcher: null, fetchDisabledReason: "visitas deshabilitadas" };

  it("con web en la ficha: encontrada, declarada por Google", async () => {
    const { id } = upsertBusiness(db, "google", { ...base, sourceRef: "g1", name: "Con Web", website: "https://conweb.example/" });
    const r = await resolveBusinessWeb(deps, id);
    expect(r.status).toBe("encontrada");
    expect(r.officialUrl).toBe("https://conweb.example/");
    expect(r.reason).toMatch(/ficha de Google/);
  });

  it("sin web en la ficha: «no tiene web»", async () => {
    const { id } = upsertBusiness(db, "google", { ...base, sourceRef: "g2", name: "Sin Web", website: null });
    const r = await resolveBusinessWeb(deps, id);
    expect(r.status).toBe("sin_web");
    expect(r.reason).toMatch(/No tiene web/);
  });

  it("solo red social: «no tiene web»", async () => {
    const { id } = upsertBusiness(db, "google", { ...base, sourceRef: "g3", name: "Solo Insta", website: "https://www.instagram.com/soloinsta/" });
    const r = await resolveBusinessWeb(deps, id);
    expect(r.status).toBe("sin_web");
    expect(r.reason).toMatch(/red social/);
  });
});
