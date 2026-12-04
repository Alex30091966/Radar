import { describe, it, expect } from "vitest";
import { openDb, nowIso } from "@/server/db";
import { enqueue, claimNext } from "@/jobs/queue";
import { categorizeOverture, filterToPlace, mapOvertureRow, type OvertureRow } from "@/scan/overture";
import { createOsmClient } from "@/scan/osmClient";
import { runScanJob } from "@/scan/scanJob";
import { scanView } from "@/scan/scanView";

const row = (o: Partial<OvertureRow>): OvertureRow => ({
  id: "ov" + Math.random(), name: "Negocio", cat: "restaurant", hier: ["food_and_drink", "restaurant"], confidence: 0.9, status: "open",
  website: null, phone: null, email: null, socials: null, address: "Carrer Major 1", locality: "Montornès del Vallès", postcode: "08170",
  brand_wikidata: null, lon: 2.267, lat: 41.543, ...o,
});

describe("Overture Maps", () => {
  it("convierte una ficha: una red social no cuenta como web", () => {
    const b = mapOvertureRow(row({ name: "Farmàcia Carme Pardos", website: "https://www.facebook.com/farmacia", phone: "+34 935 680 000" }))!;
    expect(b.website).toBeNull();
    expect(b.phone).toBe("+34 935 680 000");
    expect(mapOvertureRow(row({ website: "https://vinyallonga.com/" }))!.website).toBe("https://vinyallonga.com/");
  });

  it("clasifica por categoría", () => {
    expect(categorizeOverture(row({ cat: "pharmacy", hier: ["health_care", "pharmacy"] }))).toBe("farmacias");
    expect(categorizeOverture(row({ cat: "hair_salon", hier: ["beauty_and_spa", "hair_salon"] }))).toBe("peluquerias");
    expect(categorizeOverture(row({ cat: "auto_repair", hier: ["automotive", "auto_repair"] }))).toBe("talleres");
    expect(categorizeOverture(row({ cat: "cafe", hier: ["food_and_drink", "cafe"] }))).toBe("bares");
  });

  it("se queda solo con los del municipio o del código postal", () => {
    const rows = [
      row({ name: "A", locality: "Montornès del Vallès" }),
      row({ name: "B", locality: "Montornes", postcode: "08170" }),
      row({ name: "C", locality: "Mollet del Vallès", postcode: "08100" }),
      row({ name: "D", locality: "Martorelles", postcode: "08107" }),
    ];
    expect(filterToPlace(rows, "Montornès del Vallès", null).map((r) => r.name)).toEqual(["A", "B"]);
    expect(filterToPlace(rows, "Mollet del Vallès", "08100").map((r) => r.name)).toEqual(["C"]);
  });

  it("el escaneo usa Overture y añade de OpenStreetMap solo lo que falta", async () => {
    const db = openDb(":memory:");
    const fetchImpl = (async (url: string) => {
      if (url.includes("nominatim")) return new Response(JSON.stringify([{ osm_type: "relation", osm_id: 344964, class: "boundary", type: "administrative", lat: "41.543", lon: "2.267", name: "Montornès del Vallès", display_name: "Montornès del Vallès", boundingbox: ["41.52", "41.56", "2.23", "2.29"] }]));
      return new Response(JSON.stringify({ elements: [
        { type: "node", id: 1, lat: 41.5431, lon: 2.2671, tags: { amenity: "pharmacy", name: "Farmàcia Carme Pardos" } },
        { type: "node", id: 2, lat: 41.545, lon: 2.268, tags: { amenity: "bar", name: "Bar Parada" } },
      ] }));
    }) as unknown as typeof fetch;
    const client = createOsmClient({ overpassEndpoints: ["https://o.example/api"], nominatimSearchUrl: "https://nominatim.example/search", userAgent: "t", fetchImpl });
    const overture = async () => [
      row({ name: "Farmàcia Carme Pardos", cat: "pharmacy", hier: ["health_care", "pharmacy"], lat: 41.5432, lon: 2.2672 }),
      row({ name: "Pastisseria Viñallonga", cat: "bakery", hier: ["food_and_drink", "bakery"], website: "https://vinyallonga.com/" }),
      row({ name: "Mercadona", brand_wikidata: "Q377705" }),
      row({ name: "Ajuntament de Montornès", cat: "city_hall", hier: ["public_service", "city_hall"] }),
      row({ name: "Bar Tancat", status: "permanently_closed" }),
      row({ name: "Dudoso", confidence: 0.2 }),
      row({ name: "Taller Mollet", locality: "Mollet del Vallès", postcode: "08100" }),
    ];
    const scanId = Number(db.prepare("INSERT INTO scans (query, status, created_at) VALUES (?, 'en_cola', ?)").run("Montornès del Vallès", nowIso()).lastInsertRowid);
    enqueue(db, "search", "scan:m", { scanId });
    await runScanJob(db, claimNext(db, ["search"])!, client, 0, overture);
    const v = scanView(db, scanId)!;
    expect(v.businesses.map((b) => b.name).sort()).toEqual(["Bar Parada", "Farmàcia Carme Pardos", "Pastisseria Viñallonga"]);
    expect(v.scan.status_reason).toMatch(/Overture Maps y OpenStreetMap/);
    expect(v.scan.status_reason).toMatch(/1 cadena/);
    expect(v.scan.status_reason).toMatch(/cerrado/);
  });

  it("si Overture falla, sigue con OpenStreetMap y lo dice", async () => {
    const db = openDb(":memory:");
    const fetchImpl = (async (url: string) => url.includes("nominatim")
      ? new Response(JSON.stringify([{ osm_type: "relation", osm_id: 344964, class: "boundary", type: "administrative", lat: "41.543", lon: "2.267", name: "Montornès del Vallès", display_name: "x" }]))
      : new Response(JSON.stringify({ elements: [{ type: "node", id: 2, lat: 41.545, lon: 2.268, tags: { amenity: "bar", name: "Bar Parada" } }] }))) as unknown as typeof fetch;
    const client = createOsmClient({ overpassEndpoints: ["https://o.example/api"], nominatimSearchUrl: "https://nominatim.example/search", userAgent: "t", fetchImpl });
    const scanId = Number(db.prepare("INSERT INTO scans (query, status, created_at) VALUES (?, 'en_cola', ?)").run("Montornès del Vallès", nowIso()).lastInsertRowid);
    enqueue(db, "search", "scan:m2", { scanId });
    await runScanJob(db, claimNext(db, ["search"])!, client, 0, async () => { throw new Error("sin conexión"); });
    const v = scanView(db, scanId)!;
    expect(v.total).toBe(1);
    expect(v.scan.status_reason).toMatch(/Overture Maps no disponible/);
  });
});
