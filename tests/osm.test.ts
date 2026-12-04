import { describe, it, expect } from "vitest";
import { buildOverpassQuery, createOsmProvider, mapOsmElement } from "@/providers/osm";

const sample = {
  elements: [
    { type: "node", id: 1, tags: { shop: "hairdresser", name: "Peluquería Real Uno", "addr:street": "Calle Mayor", "addr:housenumber": "5", "addr:postcode": "28012", "addr:city": "Madrid", phone: "+34 910 000 000;+34 600 000 000", website: "ejemplo-uno.es", "contact:instagram": "@peluuno" } },
    { type: "way", id: 2, tags: { shop: "hairdresser", name: "Peluquería Real Uno", "addr:street": "Calle Mayor", "addr:housenumber": "5", "addr:postcode": "28012" } },
    { type: "node", id: 3, tags: { shop: "hairdresser", name: "Otra CP", "addr:postcode": "28013" } },
    { type: "node", id: 4, tags: { shop: "hairdresser" } },
    { type: "node", id: 6, tags: { shop: "hairdresser", name: "Cercana sin CP" } },
    { type: "node", id: 5, tags: { amenity: "dentist", name: "Clínica Dos", "addr:postcode": "28012", website: "javascript:alert(1)" } },
  ],
};

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("fuente OpenStreetMap", () => {
  it("construye la consulta solo con CP válido y etiquetas del sector", () => {
    const q = buildOverpassQuery("28012", "peluquerias", 20);
    expect(q).toContain('nwr["addr:postcode"="28012"](area.es)->.cp');
    expect(q).toContain('nwr["shop"="hairdresser"]["name"](around.cp:250)');
    const fast = buildOverpassQuery("08170", "todos", 20, { lat: 41.54, lon: 2.26 });
    expect(fast).toMatch(/\[bbox:41\.52\d+,2\.24\d+,41\.55\d+,2\.27\d+\]/);
    expect(fast).toContain('nwr["craft"]["name"]');
    expect(q).not.toContain("dentist");
    expect(buildOverpassQuery("28012", "todos", 20)).toContain('nwr["shop"]');
    expect(() => buildOverpassQuery('28012"];out;', "peluquerias", 20)).toThrow();
  });

  it("mapea etiquetas, normaliza web y perfil y rechaza URLs no http", () => {
    const b = mapOsmElement(sample.elements[0] as never)!;
    expect(b).toMatchObject({ sourceRef: "node/1", address: "Calle Mayor 5", postalCode: "28012", phone: "+34 910 000 000", website: "https://ejemplo-uno.es/", profileUrl: "https://www.instagram.com/peluuno/", fictitious: false, businessStatus: "desconocido" });
    expect(mapOsmElement(sample.elements[4] as never)!.website).toBeNull();
    expect(mapOsmElement(sample.elements[3] as never)).toBeNull();
  });

  it("filtra por CP, quita duplicados y respeta el límite", async () => {
    const { f, calls } = fakeFetch(200, sample);
    const p = createOsmProvider({ endpoints: ["https://overpass.example/api/interpreter"], userAgent: "Radar/test", fetchImpl: f });
    const r = await p.search({ country: "ES", postalCode: "28012", sector: "todos", limit: 20 });
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.businesses.map((b) => b.name)).toEqual(["Peluquería Real Uno", "Clínica Dos", "Cercana sin CP"]);
    expect(r.businesses[2].postalCode).toBeNull();
    expect(r.partialReason).toMatch(/por verificar/);
    expect((calls[0].init.headers as Record<string, string>)["user-agent"]).toBe("Radar/test");
  });

  it("informa de saturación y respuestas no válidas sin lanzar", async () => {
    const p429 = createOsmProvider({ endpoints: ["https://x.example/"], userAgent: "t", fetchImpl: fakeFetch(429, "").f });
    expect((await p429.search({ country: "ES", postalCode: "28012", sector: "peluquerias", limit: 5 })).kind).toBe("no_disponible");
    const pBad = createOsmProvider({ endpoints: ["https://x.example/"], userAgent: "t", fetchImpl: fakeFetch(200, "<html>").f });
    expect((await pBad.search({ country: "ES", postalCode: "28012", sector: "peluquerias", limit: 5 })).kind).toBe("no_disponible");
  });

  it("si un servidor está caído prueba el siguiente", async () => {
    let n = 0;
    const f = (async () => (++n === 1 ? new Response("", { status: 502 }) : new Response(JSON.stringify(sample), { status: 200 }))) as unknown as typeof fetch;
    const p = createOsmProvider({ endpoints: ["https://a.example/", "https://b.example/"], userAgent: "t", fetchImpl: f });
    const r = await p.search({ country: "ES", postalCode: "28012", sector: "peluquerias", limit: 5 });
    expect(r.kind).toBe("ok");
    expect(n).toBe(2);
  });

  it("un servidor que responde HTML o runtime error se trata como caído", async () => {
    let n = 0;
    const f = (async () => {
      n++;
      if (n === 1) return new Response("<html><p>runtime error: open64 failed</p></html>", { status: 200 });
      if (n === 2) return new Response(JSON.stringify({ elements: [], remark: "runtime error: something" }), { status: 200 });
      return new Response(JSON.stringify(sample), { status: 200 });
    }) as unknown as typeof fetch;
    const p = createOsmProvider({ endpoints: ["https://a.example/", "https://b.example/", "https://c.example/"], userAgent: "t", fetchImpl: f });
    const r = await p.search({ country: "ES", postalCode: "28012", sector: "peluquerias", limit: 5 });
    expect(r.kind).toBe("ok");
    expect(n).toBe(3);
  });

  it("si no hay nada por CP usa el centro aproximado de Nominatim", async () => {
    const urls: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      urls.push(url);
      if (url.startsWith("https://nom.example/")) return new Response(JSON.stringify([{ lat: "41.54", lon: "2.26" }]), { status: 200 });
      const q = new URLSearchParams(String(init?.body)).get("data") ?? "";
      if (q.includes("[bbox:")) return new Response(JSON.stringify({ elements: [{ type: "node", id: 9, tags: { shop: "hairdresser", name: "Peluquería Cerca" } }] }), { status: 200 });
      return new Response(JSON.stringify({ elements: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const p = createOsmProvider({ endpoints: ["https://a.example/"], nominatimUrl: "https://nom.example/search", userAgent: "t", fetchImpl: f });
    const r = await p.search({ country: "ES", postalCode: "08170", sector: "peluquerias", limit: 5 });
    expect(r.kind === "ok" && r.businesses.map((b) => b.name)).toEqual(["Peluquería Cerca"]);
    expect(r.kind === "ok" && r.partialReason).toMatch(/1,5 km/);
    expect(urls.some((u) => u.includes("postalcode=08170"))).toBe(true);
  });

  it("búsqueda general: clasifica en «otros» y excluye cadenas", async () => {
    const els = { elements: [
      { type: "node", id: 1, tags: { shop: "bakery", name: "Forn Local", "addr:postcode": "08160" } },
      { type: "node", id: 2, tags: { shop: "supermarket", name: "Cadena SA", "brand:wikidata": "Q1" } },
      { type: "node", id: 3, tags: { craft: "carpenter", name: "Fusteria Pep" } },
    ] };
    const f = (async (url: string) => url.startsWith("https://nom.example/")
      ? new Response(JSON.stringify([{ lat: "41.53", lon: "2.24" }]), { status: 200 })
      : new Response(JSON.stringify(els), { status: 200 })) as unknown as typeof fetch;
    const p = createOsmProvider({ endpoints: ["https://a.example/"], nominatimUrl: "https://nom.example/search", userAgent: "t", fetchImpl: f });
    const r = await p.search({ country: "ES", postalCode: "08160", sector: "todos", limit: 20 });
    expect(r.kind === "ok" && r.businesses.map((b) => [b.name, b.sector])).toEqual([["Forn Local", "otros"], ["Fusteria Pep", "otros"]]);
    expect(r.kind === "ok" && r.partialReason).toMatch(/1 cadena/);
  });
});
