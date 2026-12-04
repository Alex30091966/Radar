import { describe, it, expect } from "vitest";
import { guessDomains, createDomainGuessSearch } from "@/providers/domainGuess";
import { openDb } from "@/server/db";
import { ensureSource, upsertBusiness } from "@/server/repo";
import { resolveBusinessWeb } from "@/resolver/resolveWeb";
import type { GateFetchResult } from "@/net/fetchViaGate";

describe("dominios probables", () => {
  it("genera variantes por nombre y TLD (.cat en Cataluña)", () => {
    const d = guessDomains("Perruqueria L'Ànec, S.L.", "08170");
    expect(d).toContain("perruquerialanec.es");
    expect(d).toContain("anec.cat");
    expect(d.length).toBeLessThanOrEqual(10);
    expect(guessDomains("Bar La Lira", "28012").some((x) => x.endsWith(".cat"))).toBe(false);
  });
});

const page = (body: string, url: string): GateFetchResult => ({ ok: true, status: 200, finalUrl: url, body, redirects: [] });
const fail = (url: string): GateFetchResult => ({ ok: false, status: null, finalUrl: url, body: "", error: "ENOTFOUND", redirects: [] });

describe("comprobación gratuita de webs (OSM + dominios)", () => {
  const db = openDb(":memory:");
  ensureSource(db, { id: "osm", kind: "provider", label: "OpenStreetMap", persist: true, export: true });
  const base = { sector: "otros" as const, address: "Carrer Major 1", locality: "Montornès del Vallès", postalCode: "08170", phone: null, email: null, profileUrl: null, businessStatus: "desconocido" as const, brandKey: null, fictitious: false };
  const deps = (sites: Record<string, string>) => ({
    db,
    webSearch: createDomainGuessSearch(),
    fetcher: async (u: string) => (sites[u] !== undefined ? page(sites[u], u) : fail(u)),
  });

  it("encuentra la web en un dominio con el nombre y la localidad", async () => {
    const { id } = upsertBusiness(db, "osm", { ...base, sourceRef: "n1", name: "Bar La Lira", website: null });
    const r = await resolveBusinessWeb(deps({ "https://barlalira.es/": "<title>Bar La Lira</title><p>Montornès del Vallès</p>" }), id);
    expect(r.status).toBe("encontrada");
    expect(r.officialUrl).toBe("https://barlalira.es/");
  });

  it("si ningún dominio existe: «No tiene web» (no «sin verificar»)", async () => {
    const { id } = upsertBusiness(db, "osm", { ...base, sourceRef: "n2", name: "Fusteria Pep", website: null });
    const r = await resolveBusinessWeb(deps({}), id);
    expect(r.status).toBe("sin_web");
    expect(r.reason).toMatch(/No tiene web.*dominios probados/);
  });

  it("un dominio con el mismo nombre de otra zona no se atribuye", async () => {
    const { id } = upsertBusiness(db, "osm", { ...base, sourceRef: "n3", name: "Bar Central Pep", website: null });
    const r = await resolveBusinessWeb(deps({ "https://barcentralpep.es/": "<title>Bar Central Pep</title><p>Sevilla</p>" }), id);
    expect(r.status).toBe("sin_web");
  });

  it("la web indicada en OSM se acepta si responde", async () => {
    const { id } = upsertBusiness(db, "osm", { ...base, sourceRef: "n4", name: "Farmàcia Padrós", website: "https://farmaciapadros.example/" });
    const r = await resolveBusinessWeb(deps({ "https://farmaciapadros.example/": "<title>Inicio</title>" }), id);
    expect(r.status).toBe("encontrada");
  });

  it("si el dominio solo funciona con www (CEM Les Vernedes), la encuentra en www", async () => {
    const { id } = upsertBusiness(db, "osm", { ...base, sourceRef: "n5", name: "CEM Les Vernedes", website: null });
    const r = await resolveBusinessWeb(deps({ "https://www.cemlesvernedes.cat/": "<title>CEM Les Vernedes</title><p>Montornès del Vallès</p>" }), id);
    expect(r.status).toBe("encontrada");
    expect(r.officialUrl).toBe("https://www.cemlesvernedes.cat/");
  });

  it("si el dominio existe pero bloquea la lectura (403), no dice «No tiene web»", async () => {
    const { id } = upsertBusiness(db, "osm", { ...base, sourceRef: "n6", name: "Taller Mogent", website: null });
    const r = await resolveBusinessWeb({
      db, webSearch: createDomainGuessSearch(),
      fetcher: async (u: string) => (u === "https://tallermogent.cat/" ? { ok: false, status: 403, finalUrl: u, body: "", redirects: [] } : fail(u)),
    }, id);
    expect(r.status).toBe("sin_verificar");
  });
});
