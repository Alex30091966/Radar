import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStack } from "./helpers/stack";
import { resetConfigForTests } from "@/server/config";
import { openDb, setDbForTests, type DB } from "@/server/db";
import { ensureBaseSources, getResolution, listCandidates, listContacts, latestFindings, updateReview, getBusiness } from "@/server/repo";
import { processOne } from "@/jobs/worker";
import { enqueue } from "@/jobs/queue";
import { businessDetail, recheckBusiness, searchView, startSearch } from "@/server/services";
import { importCsv } from "@/importer/importService";
import { exportSearchCsv } from "@/export/exportService";

/**
 * Flujo completo con la demo: búsqueda -> resolución de web -> auditoría con fixtures
 * a través de la pasarela. Sin webs de terceros. Cubre los casos de la sección 9.
 */
let st: Awaited<ReturnType<typeof startStack>>;
let db: DB;
let view: NonNullable<ReturnType<typeof searchView>>;

async function drain() {
  for (let i = 0; i < 500; i++) if (!(await processOne(db))) return;
}
const byName = (n: string) => view.results.find((r) => r.name.startsWith(n))!;
const ruleIds = (id: number) => latestFindings(db, id).findings.map((f) => f.rule_id);

beforeAll(async () => {
  st = await startStack();
  Object.assign(process.env, {
    APP_MODE: "demo",
    DATA_DIR: path.join(st.tmp, "data"),
    FIXTURES_ENABLED: "true",
    AUDIT_GATE_URL: st.gateUrl,
    AUDIT_ALLOW_NO_SANDBOX_FOR_FIXTURES: "true",
    AUDIT_OBSERVE_MS: "500",
    AUDIT_NAV_TIMEOUT_MS: "8000",
    DEMO_WEBSEARCH_DOWN: "false",
  });
  resetConfigForTests();
  db = openDb(":memory:");
  setDbForTests(db);
  ensureBaseSources(db);
  const s = startSearch(db, { postalCode: "28012", sector: "todos", source: "demo" });
  if ("error" in s) throw new Error(String(s.error));
  // Caso 17: doble clic en «Buscar» no crea una segunda búsqueda.
  const again = startSearch(db, { postalCode: "28012", sector: "todos", source: "demo" });
  expect(again).toMatchObject({ searchId: s.searchId, reused: true });
  await drain();
  view = searchView(db, s.searchId)!;
}, 600_000);

afterAll(async () => {
  setDbForTests(null);
  await st.stop();
});

describe("búsqueda demo 28012", () => {
  it("excluye cerrados permanentemente y marca la ubicación dudosa como «Por verificar» (caso 5)", () => {
    expect(view.results.some((r) => r.name.startsWith("Peluquería Antigua"))).toBe(false);
    expect(view.search.status_reason).toMatch(/cerrado/);
    expect(byName("Peluquería Nube").location_match).toBe("por_verificar");
    expect(byName("Peluquería Aurora").location_match).toBe("exacta");
  });

  it("caso 1: web, teléfono y correo comerciales con procedencia", () => {
    const a = byName("Peluquería Aurora");
    expect(a.webStatus).toBe("encontrada");
    const cs = listContacts(db, a.id);
    expect(cs.find((c) => c.kind === "correo")?.value_normalized).toBe("info@aurora.radar.test");
    expect(cs.find((c) => c.kind === "telefono")?.verification).toBe("verificado_en_web");
    expect(cs.find((c) => c.kind === "formulario")?.value_raw).toBe("http://aurora.radar.test/contacto");
  });

  it("caso 2: sin web, con teléfono y perfil comercial", () => {
    const l = byName("Barbería Lince");
    expect(l.webStatus).toBe("sin_web");
    const kinds = listContacts(db, l.id).map((c) => c.kind).sort();
    expect(kinds).toEqual(["perfil", "telefono"]);
    // El perfil de Instagram es un contacto, no una web oficial.
    expect(listCandidates(db, l.id)).toHaveLength(0);
    expect(getResolution(db, l.id)?.sources_consulted).toContain("Buscador web de demostración");
  });

  it("caso 3: la web de un homónimo no se atribuye", () => {
    const s = byName("Peluquería Sol");
    expect(s.webStatus).toBe("sin_web");
    const c = listCandidates(db, s.id).find((x) => x.url.includes("peluqueriasol"));
    expect(c?.decision).toBe("descartado");
    expect(c?.decision_reason).toMatch(/homónimo/);
  });

  it("caso 4: sucursales con el mismo dominio se conservan y se distingue su página", () => {
    const t = view.results.filter((r) => r.name.startsWith("Estudio Trenza"));
    expect(t).toHaveLength(2);
    const locs = t.map((x) => getResolution(db, x.id)?.location_url).sort();
    expect(locs).toEqual(["http://trenza.radar.test/centros/argumosa", "http://trenza.radar.test/centros/ave-maria"]);
  });

  it("web sin verificar y web oficial inaccesible", () => {
    expect(byName("Peluquería Duna").webStatus).toBe("sin_verificar");
    const o = byName("Peluquería Ocaso");
    expect(o.webStatus).toBe("inaccesible");
    expect(getResolution(db, o.id)?.last_error).toMatch(/500/);
  });

  it("caso 14: proveedor indisponible produce «Búsqueda incompleta» sin contar como hallazgo", () => {
    const e = byName("Taller Engranaje");
    expect(e.webStatus).toBe("incompleta");
    expect(e.priority.level).toBe("baja");
    expect(view.search.status).toBe("parcial");
  });

  it("caso 6: error reproducible frente a fallo transitorio", () => {
    expect(ruleIds(byName("Peluquería Marea").id)).toContain("FUNC-003");
    const brisa = byName("Peluquería Brisa").id;
    expect(ruleIds(brisa)).not.toContain("FUNC-002");
    const run = latestFindings(db, brisa).run!;
    expect(JSON.parse(run.observations).transient.join(" ")).toMatch(/transitorio/);
  });

  it("casos 7, 10: banner con aceptar y rechazar en primera capa y cookie funcional sin hallazgo", () => {
    const a = byName("Peluquería Aurora").id;
    const run = latestFindings(db, a).run!;
    expect(JSON.parse(run.observations).banner.firstLayer.join(" ")).toMatch(/Rechazar/);
    expect(ruleIds(a)).toEqual([]);
    const before = JSON.parse(run.scenarios).find((s: { id: string }) => s.id === "antes");
    expect(before.cookies.find((c: { name: string }) => c.name === "sesion").purpose).toBe("tecnica");
  });

  it("casos 8 y 9: rechazo en segunda capa con capturas y analítica antes de elegir / tras rechazar", () => {
    const coral = byName("Peluquería Coral").id;
    expect(ruleIds(coral)).toEqual(expect.arrayContaining(["COOKIE-003", "COOKIE-002"]));
    const f = latestFindings(db, coral).findings.find((x) => x.rule_id === "COOKIE-003")!;
    expect(JSON.parse(f.evidence).capturas.length).toBeGreaterThanOrEqual(2);
    expect(ruleIds(byName("Peluquería Marea").id)).toContain("COOKIE-001");
  });

  it("caso 11: cookie desconocida pendiente de clasificación", () => {
    const f = latestFindings(db, byName("Peluquería Marea").id).findings.find((x) => x.rule_id === "COOKIE-008")!;
    expect(f.status).toBe("revision_manual");
    expect(f.evidence).toContain("zz_pref_x");
  });

  it("caso 12: formulario con aviso visible frente a formulario sin aviso, y casilla premarcada", () => {
    expect(ruleIds(byName("Peluquería Aurora").id)).not.toContain("PRIV-002");
    expect(ruleIds(byName("Peluquería Marea").id)).toEqual(expect.arrayContaining(["PRIV-002", "PRIV-003"]));
    // El correo personal del empleado no se guarda.
    expect(listContacts(db, byName("Peluquería Marea").id).map((c) => c.value_normalized)).not.toContain("lucia.perez@marea.radar.test");
  });

  it("caso 13: enlace de contacto roto, promoción vencida y desbordamiento en móvil", () => {
    expect(ruleIds(byName("Floristería Jazmín").id)).toEqual(expect.arrayContaining(["FUNC-002", "CONT-001", "FUNC-004"]));
    // Un carrusel contenido no cuenta como desbordamiento.
    expect(ruleIds(byName("Peluquería Aurora").id)).not.toContain("FUNC-004");
  });

  it("caso 15: la web que apunta a destinos internos queda bloqueada", () => {
    const run = latestFindings(db, byName("Peluquería Faro").id).run!;
    const blocked = JSON.parse(run.observations).blocked.map((b: { url: string }) => b.url).join(" ");
    expect(blocked).toMatch(/127\.0\.0\.1:8897/);
    expect(blocked).toMatch(/169\.254\.169\.254/);
    expect(st.internalHits).toEqual([]);
  });

  it("prioridad con motivo: contacto confirmado y hallazgo reproducible, o sin web", () => {
    expect(byName("Floristería Jazmín").priority).toMatchObject({ level: "alta" });
    expect(byName("Barbería Lince").priority.reason).toMatch(/Sin web/);
  });

  it("las evidencias se guardan en disco con caducidad", () => {
    const d = businessDetail(db, byName("Peluquería Coral").id)!;
    expect(d.evidence.length).toBeGreaterThan(0);
    const row = db.prepare("SELECT rel_path, expires_at FROM evidence_files LIMIT 1").get() as { rel_path: string; expires_at: string };
    expect(fs.existsSync(path.join(process.env.DATA_DIR!, "evidence", row.rel_path))).toBe(true);
    expect(row.expires_at > new Date().toISOString()).toBe(true);
  });
});

describe("caso 17: repetir comprobación sin duplicados ni pérdida de trabajo", () => {
  it("doble clic en «Volver a comprobar» crea un único trabajo y conserva notas y decisiones", async () => {
    const id = byName("Floristería Jazmín").id;
    updateReview(db, id, { reviewStatus: "revisado", notes: "Llamar el lunes" });
    const promo = latestFindings(db, id).findings.find((f) => f.rule_id === "CONT-001")!;
    db.prepare("INSERT INTO finding_reviews (business_id, fingerprint, decision, note, updated_at) VALUES (?, ?, 'descartado', 'No aplica', ?)").run(id, promo.fingerprint, new Date().toISOString());
    const a = recheckBusiness(db, id);
    const b = recheckBusiness(db, id);
    expect(b.job.id).toBe(a.job.id);
    expect(b.reused).toBe(true);
    expect(enqueue(db, "resolve", `resolve:${id}`, {}).created).toBe(false);
    await drain();
    const runs = db.prepare("SELECT COUNT(*) AS n FROM audit_runs WHERE business_id = ?").get(id) as { n: number };
    expect(runs.n).toBe(2);
    const biz = getBusiness(db, id)!;
    expect(biz.notes).toBe("Llamar el lunes");
    expect(biz.review_status).toBe("revisado");
    const again = latestFindings(db, id).findings.find((f) => f.rule_id === "CONT-001")!;
    expect(again.review_decision).toBe("descartado");
  });
});

describe("importación CSV y exportación (casos 16 y filas inválidas)", () => {
  it("importa válidas, informa inválidas y duplicadas, y conserva el texto hostil como texto", () => {
    const csv = fs.readFileSync(path.join(process.cwd(), "ejemplos", "ejemplo-negocios.csv"), "utf8");
    const r = importCsv(db, csv, { filename: "ejemplo.csv", sourceName: "Ejemplo", allowExport: true, authorizationConfirmed: true, maxRows: 100, maxBytes: 100_000 });
    expect(r.valid).toBe(4);
    expect(r.invalid).toBe(2);
    expect(r.duplicates).toBe(1);
    const zero = db.prepare("SELECT postal_code FROM businesses WHERE name LIKE 'Floristería Cero%'").get() as { postal_code: string };
    expect(zero.postal_code).toBe("08001");
    const hostile = db.prepare("SELECT name, address FROM businesses WHERE name LIKE '=HYPERLINK%'").get() as { name: string; address: string };
    expect(hostile.address).toContain("<script>");
    expect(() => importCsv(db, csv, { filename: "x.csv", sourceName: "Ejemplo", allowExport: true, authorizationConfirmed: false, maxRows: 100, maxBytes: 100_000 })).toThrow(/autorización/);
  });

  it("busca en importados y exporta solo lo permitido, con fórmulas neutralizadas", async () => {
    const s = startSearch(db, { postalCode: "28012", sector: "todos", source: "csv" });
    if ("error" in s) throw new Error("fuente");
    await drain();
    const out = exportSearchCsv(db, s.searchId);
    expect(out.exported).toBe(3);
    expect(out.csv).toContain(`"'=HYPERLINK(""http://ejemplo.invalid"",""clic"")"`);
    expect(out.csv).not.toContain("notas_privadas");
    // Una fuente sin permiso de exportación queda fuera.
    db.prepare("UPDATE sources SET allow_export = 0 WHERE id = 'csv:ejemplo'").run();
    expect(exportSearchCsv(db, s.searchId).exported).toBe(0);
  });
});
