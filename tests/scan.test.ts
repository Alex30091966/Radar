import { describe, it, expect, beforeAll } from "vitest";
import { categorize } from "@/scan/categories";
import { buildScanQuery, createOsmClient } from "@/scan/osmClient";
import { detectPresence } from "@/scan/presence";
import { exclusionReason } from "@/scan/categories";
import { looseNamePattern } from "@/scan/osmClient";
import { bestMunicipality, matchMunicipalities, normalizeName } from "@/scan/municipalities";
import { diagnose } from "@/scan/diagnosis";
import { openDb, setDbForTests, nowIso } from "@/server/db";
import { resetConfigForTests } from "@/server/config";
import { enqueue, claimNext } from "@/jobs/queue";
import { runScanJob } from "@/scan/scanJob";
import { scanView } from "@/scan/scanView";

describe("categorías", () => {
  it("clasifica por etiquetas OSM", () => {
    expect(categorize({ amenity: "dentist" })).toBe("dentistas");
    expect(categorize({ healthcare: "physiotherapist" })).toBe("fisioterapia");
    expect(categorize({ shop: "beauty" })).toBe("estetica");
    expect(categorize({ office: "estate_agent" })).toBe("inmobiliarias");
    expect(categorize({ office: "accountant" })).toBe("asesorias");
    expect(categorize({ shop: "bakery" })).toBe("tiendas");
    expect(categorize({ craft: "carpenter" })).toBe("talleres");
  });
  it("consulta por término municipal o por caja", () => {
    const base = { name: "X", displayName: "X", lat: 41.54, lon: 2.26, bbox: null, population: null };
    expect(buildScanQuery({ ...base, relationId: 343000 }, ['["shop"]'], 100)).toContain("area(id:3600343000)");
    expect(buildScanQuery({ ...base, relationId: null }, ['["shop"]'], 100)).toContain("[bbox:");
  });
});

describe("presencia digital", () => {
  it("detecta WhatsApp, reservas, chat, formulario y correo", () => {
    const html = `<a href="https://wa.me/34600000000">WhatsApp</a><a href="https://www.covermanager.com/reserve/x">Reservar</a>
      <script src="https://embed.tawk.to/abc"></script><form><textarea name="m"></textarea></form><a href="mailto:hola@bar.example">Escríbenos</a>`;
    const p = detectPresence([{ url: "https://bar.example/", html }]);
    expect(p).toMatchObject({ whatsapp: true, booking: true, chat: true, form: true, email: "hola@bar.example" });
    const q = detectPresence([{ url: "https://bar.example/", html: "<p>Llámanos al 930000000</p>" }]);
    expect(q).toMatchObject({ whatsapp: false, booking: false, chat: false, form: false, email: null });
  });
});

describe("diagnóstico", () => {
  const base = { name: "Bar Pep", category: "restaurantes", municipality: "Montornès del Vallès", competitors: 12, webUrl: null, presence: null, hasPhone: true };
  it("sin web: etiqueta, frase y ofertas", () => {
    const d = diagnose({ ...base, webStatus: "sin_web" });
    expect(d.tags).toEqual(["Sin web"]);
    expect(d.quePasa).toMatch(/no tiene web/);
    expect(d.quePasa).toMatch(/otros 12 restaurantes/);
    expect(d.offers.map((o) => o.titulo)).toContain("Web profesional");
    expect(d.potential).toBe("alto");
  });
  it("web sin WhatsApp ni reservas", () => {
    const d = diagnose({ ...base, webStatus: "encontrada", webUrl: "https://www.barpep.es/", presence: { whatsapp: false, booking: false, chat: false, form: true, email: null } });
    expect(d.tags).toEqual(["Sin WhatsApp", "Sin reservas online", "Sin chat"]);
    expect(d.quePasa).toMatch(/barpep\.es.*no hemos encontrado WhatsApp ni forma de reservar mesa online/);
    expect(d.offers.map((o) => o.titulo)).toEqual(["Reservas por WhatsApp con IA", "Reservas de mesa online", "Asistente IA en la web"]);
    expect(JSON.stringify(d)).not.toMatch(/€/);
  });
  it("pendiente: sin conclusiones", () => {
    expect(diagnose({ ...base, webStatus: null }).checked).toBe(false);
  });
});

describe("escaneo de un municipio (cliente OSM simulado)", () => {
  beforeAll(() => {
    process.env.APP_MODE = "real";
    resetConfigForTests();
    setDbForTests(openDb(":memory:"));
  });

  it("guarda negocios por categoría, excluye cadenas y encola la comprobación de webs", async () => {
    const db = openDb(":memory:");
    const fetchImpl = (async (url: string) => {
      if (url.includes("nominatim")) {
        return new Response(JSON.stringify([{ osm_type: "relation", osm_id: 343000, class: "boundary", type: "administrative", lat: "41.5436", lon: "2.2669", name: "Montornès del Vallès", display_name: "Montornès del Vallès, Barcelona", extratags: { population: "16500" } }]), { status: 200 });
      }
      return new Response(JSON.stringify({ elements: [
        { type: "node", id: 1, lat: 41.54, lon: 2.26, tags: { amenity: "restaurant", name: "Restaurant Viena", "addr:street": "Carrer de la Verneda del Congost" } },
        { type: "node", id: 2, lat: 41.545, lon: 2.267, tags: { amenity: "dentist", name: "Eva Morales Pérez", "addr:street": "Carrer de Jaume Balmes", "addr:housenumber": "9" } },
        { type: "way", id: 3, center: { lat: 41.541, lon: 2.262 }, tags: { shop: "supermarket", name: "Cadena SA", "brand:wikidata": "Q1" } },
      ] }), { status: 200 });
    }) as unknown as typeof fetch;
    const client = createOsmClient({ overpassEndpoints: ["https://overpass.example/api/interpreter"], nominatimSearchUrl: "https://nominatim.example/search", userAgent: "t", fetchImpl });
    const scanId = Number(db.prepare("INSERT INTO scans (query, status, created_at) VALUES (?, 'en_cola', ?)").run("Montornès del Vallès", nowIso()).lastInsertRowid);
    enqueue(db, "search", "scan:montornès del vallès", { scanId });
    const job = claimNext(db, ["search"])!;
    const out = await runScanJob(db, job, client);
    expect(out.status).toBe("completado");
    const v = scanView(db, scanId)!;
    expect(v.municipality).toBe("Montornès del Vallès");
    expect(v.businesses.map((b) => [b.name, b.category]).sort()).toEqual([["Eva Morales Pérez", "dentistas"], ["Restaurant Viena", "restaurantes"]]);
    expect(v.scan.status_reason).toMatch(/1 cadena/);
    const pending = db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'resolve' AND status = 'en_cola'").get() as { n: number };
    expect(pending.n).toBe(2);
    expect(v.businesses.every((b) => !b.checked)).toBe(true);
  });

  it("excluye equipamientos públicos y nombres que no identifican un negocio", () => {
    expect(exclusionReason({ amenity: "clinic", name: "CAP Montornès" })).toBe("publico");
    expect(exclusionReason({ leisure: "sports_centre", name: "Gimnàs Municipal", operator: "Ajuntament de Montornès del Vallès" })).toBe("publico");
    expect(exclusionReason({ office: "educational_institution", name: "Centre Juvenil Satèl·lit" })).toBe("publico");
    expect(exclusionReason({ shop: "clothes", name: "B" })).toBe("nombre");
    expect(exclusionReason({ shop: "hairdresser", name: "Pili" })).toBe("nombre");
    expect(exclusionReason({ shop: "hairdresser", name: "Pili", phone: "+34 935 000 000" })).toBeNull();
    expect(exclusionReason({ amenity: "bar", name: "Bar Parada" })).toBeNull();
    expect(exclusionReason({ amenity: "pharmacy", name: "Farmacia Yáñez" })).toBeNull();
  });

  it("si un servidor de OpenStreetMap responde vacío pregunta al siguiente, y si todos fallan el escaneo queda «fallido»", async () => {
    const db = openDb(":memory:");
    const nominatim = () => new Response(JSON.stringify([{ osm_type: "relation", osm_id: 344964, class: "boundary", type: "administrative", lat: "41.54", lon: "2.26", name: "Montornès del Vallès", display_name: "Montornès del Vallès" }]), { status: 200 });
    const okFetch = (async (url: string) => url.includes("nominatim") ? nominatim()
      : url.includes("uno") ? new Response(JSON.stringify({ elements: [], remark: "runtime error: Query timed out" }), { status: 200 })
      : new Response(JSON.stringify({ elements: [{ type: "node", id: 9, lat: 41.54, lon: 2.26, tags: { amenity: "bar", name: "Bar Parada" } }] }), { status: 200 })) as unknown as typeof fetch;
    const mk = (f: typeof fetch) => createOsmClient({ overpassEndpoints: ["https://uno.example/api", "https://dos.example/api"], nominatimSearchUrl: "https://nominatim.example/search", userAgent: "t", fetchImpl: f });
    const run = async (f: typeof fetch, q: string) => {
      const scanId = Number(db.prepare("INSERT INTO scans (query, status, created_at) VALUES (?, 'en_cola', ?)").run(q, nowIso()).lastInsertRowid);
      enqueue(db, "search", `scan:${q}`, { scanId });
      await runScanJob(db, claimNext(db, ["search"])!, mk(f), 0);
      return scanView(db, scanId)!;
    };
    const v1 = await run(okFetch, "Montornès del Vallès");
    expect(v1.total).toBe(1);
    const failFetch = (async (url: string) => url.includes("nominatim") ? nominatim() : new Response(JSON.stringify({ elements: [] }), { status: 200 })) as unknown as typeof fetch;
    const v2 = await run(failFetch, "Montornès");
    expect(v2.scan.status).toBe("fallido");
    expect(v2.scan.status_reason).toMatch(/Vuelve a intentarlo/);
  });

  it("encuentra el municipio aunque se escriba castellanizado o sin acentos («Codinas» → «Codines»)", async () => {
    const re = (q: string) => new RegExp(`^${looseNamePattern(q)!.replace(/\\\\/g, "\\")}$`, "i");
    expect(re("sant feliu de codinas").test("Sant Feliu de Codines")).toBe(true);
    expect(re("montornes del valles").test("Montornès del Vallès")).toBe(true);
    expect(re("castellbisbal").test("Castellbisbal")).toBe(true);
    expect(re("cardedu").test("Cardedeu")).toBe(true);
    expect(re("granollers").test("Granollers")).toBe(true);
    expect(re("sabadell").test("Terrassa")).toBe(false);
    let overpassQuery = "";
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url.includes("nominatim")) return new Response("[]", { status: 200 });
      overpassQuery = String((init?.body as URLSearchParams).get("data"));
      return new Response(JSON.stringify({ elements: [{ type: "relation", id: 340975, center: { lat: 41.69, lon: 2.16 }, tags: { name: "Sant Feliu de Codines", population: "6300" } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const client = createOsmClient({ overpassEndpoints: ["https://overpass.example/api"], nominatimSearchUrl: "https://nominatim.example/search", userAgent: "t", fetchImpl });
    const p = await client.findMunicipality("sant feliu de codinas");
    expect(p?.name).toBe("Sant Feliu de Codines");
    expect(p?.relationId).toBe(340975);
    expect(overpassQuery).toMatch(/admin_level"="8"/);
  });

  it("si el buscador de municipios no responde, el escaneo queda «fallido» (no «no encontrado»)", async () => {
    const fetchImpl = (async (url: string) => url.includes("nominatim") ? new Response("", { status: 429 }) : new Response(JSON.stringify({ elements: [] }), { status: 200 })) as unknown as typeof fetch;
    const client = createOsmClient({ overpassEndpoints: ["https://overpass.example/api"], nominatimSearchUrl: "https://nominatim.example/search", userAgent: "t", fetchImpl, retryDelayMs: 0 });
    await expect(client.findMunicipality("Montornès del Vallès")).rejects.toThrow(/no responde/);
  });

  it("reconoce municipios de Cataluña escritos sin acentos, castellanizados o con una falta", () => {
    const db = openDb(":memory:");
    const add = (id: number, name: string, pop: number, alias = "") =>
      db.prepare("INSERT INTO municipalities (relation_id, name, aliases, norm, lat, lon, population, updated_at) VALUES (?, ?, ?, ?, 41.6, 2.2, ?, ?)")
        .run(id, name, alias, [name, ...alias.split("|").filter(Boolean)].map(normalizeName).join("|"), pop, nowIso());
    add(1, "Cardedeu", 18000); add(2, "Sant Feliu de Codines", 6300); add(3, "Montornès del Vallès", 17000);
    add(4, "Sant Cugat del Vallès", 95000); add(5, "Lleida", 140000, "Lérida"); add(6, "Cardona", 4500); add(7, "Granollers", 62000);
    const name = (q: string) => bestMunicipality(db, q).place?.name ?? null;
    expect(name("Cardedeu")).toBe("Cardedeu");
    expect(name("cardedeu")).toBe("Cardedeu");
    expect(name("cardedu")).toBe("Cardedeu");
    expect(name("sant feliu de codinas")).toBe("Sant Feliu de Codines");
    expect(name("montornes del valles")).toBe("Montornès del Vallès");
    expect(name("Sant Cugat")).toBe("Sant Cugat del Vallès");
    expect(name("Lérida")).toBe("Lleida");
    expect(name("granolers")).toBe("Granollers");
    expect(name("Madrid")).toBeNull();
    expect(matchMunicipalities(db, "cardona")[0].row.name).toBe("Cardona");
  });

  it("con un código postal de fuera de Cataluña lo dice claramente", async () => {
    const db = openDb(":memory:");
    const client = createOsmClient({ overpassEndpoints: ["https://o.example/api"], nominatimSearchUrl: "https://nominatim.example/search", userAgent: "t", fetchImpl: (async () => new Response("[]")) as unknown as typeof fetch });
    const scanId = Number(db.prepare("INSERT INTO scans (query, status, created_at) VALUES (?, 'en_cola', ?)").run("28012", nowIso()).lastInsertRowid);
    enqueue(db, "search", "scan:28012", { scanId });
    await runScanJob(db, claimNext(db, ["search"])!, client, 0);
    expect(scanView(db, scanId)!.scan.status_reason).toMatch(/no es de Cataluña/);
  });

  it("con un código postal de Cataluña escanea su municipio", async () => {
    const db = openDb(":memory:");
    const fetchImpl = (async (url: string) => {
      if (url.includes("postalcode=08440")) return new Response(JSON.stringify([{ lat: "41.639", lon: "2.358" }]));
      if (url.includes("/reverse")) return new Response(JSON.stringify({ osm_type: "relation", osm_id: 340990, lat: "41.639", lon: "2.358", name: "Cardedeu", display_name: "Cardedeu", extratags: { population: "18000" } }));
      return new Response(JSON.stringify({ elements: [{ type: "node", id: 77, lat: 41.64, lon: 2.36, tags: { shop: "bakery", name: "Forn Cardedeu" } }] }));
    }) as unknown as typeof fetch;
    const client = createOsmClient({ overpassEndpoints: ["https://o.example/api"], nominatimSearchUrl: "https://nominatim.example/search", userAgent: "t", fetchImpl });
    const scanId = Number(db.prepare("INSERT INTO scans (query, status, created_at) VALUES (?, 'en_cola', ?)").run("08440", nowIso()).lastInsertRowid);
    enqueue(db, "search", "scan:08440", { scanId });
    await runScanJob(db, claimNext(db, ["search"])!, client, 0);
    const v = scanView(db, scanId)!;
    expect(v.municipality).toBe("Cardedeu (08440)");
    expect(v.total).toBe(1);
    expect((db.prepare("SELECT locality FROM businesses").get() as { locality: string }).locality).toBe("Cardedeu");
  });

  it("un escaneo nuevo pasa delante de las comprobaciones de webs pendientes", () => {
    const db = openDb(":memory:");
    for (let i = 0; i < 5; i++) enqueue(db, "resolve", `resolve:${i}`, { businessId: i, scanId: 1 });
    enqueue(db, "search", "scan:cardedeu", { scanId: 2 });
    expect(claimNext(db, ["search", "resolve"])!.kind).toBe("search");
    expect(JSON.parse(claimNext(db, ["search", "resolve"])!.payload).businessId).toBe(0);
  });

  it("si no tiene web pero sí redes sociales, lo dice", () => {
    const d = diagnose({ name: "A Bocados", category: "restaurantes", municipality: "Barcelona", competitors: 3, webStatus: "sin_web", webUrl: null, presence: null, hasPhone: true, socials: ["https://www.instagram.com/abocados.s.l", "https://facebook.com/Abocados.s.l"] });
    expect(d.tags).toContain("Solo redes sociales");
    expect(d.quePasa).toMatch(/solo aparece en Instagram y Facebook/);
  });
});
