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
