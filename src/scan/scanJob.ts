import type { DB } from "@/server/db";
import { nowIso } from "@/server/db";
import { getConfig } from "@/server/config";
import { log } from "@/server/log";
import { ensureSource, getResolution, upsertBusiness } from "@/server/repo";
import { enqueue, isCancelRequested, JobCancelled, setProgress, type JobRow } from "@/jobs/queue";
import { isChain, mapOsmElement, OSM_ATTRIBUTION } from "@/providers/osm";
import { categorize, exclusionReason, SCAN_SELECTORS } from "./categories";
import { categorizeOverture, filterToPlace, fold as foldName, isOvertureBusiness, mapOvertureRow, OVERTURE_ATTRIBUTION, queryOverture, type OvertureFetch, type OvertureRow } from "./overture";
import type { SourceBusiness } from "@/providers/types";
import { bestMunicipality, CATALONIA_MUNICIPALITIES_QUERY, listIsFresh, MIN_MUNICIPALITIES, municipalityCount, storeMunicipalities } from "./municipalities";
import { buildScanQuery, createOsmClient, MunicipalityLookupError, type Place } from "./osmClient";

export interface ScanRow {
  id: number; query: string; place_name: string | null; osm_relation: number | null; lat: number | null; lon: number | null;
  bbox: string | null; population: number | null; status: string; status_reason: string | null; created_at: string; finished_at: string | null;
}

export function getScan(db: DB, id: number): ScanRow | undefined {
  return db.prepare("SELECT * FROM scans WHERE id = ?").get(id) as ScanRow | undefined;
}

function setScan(db: DB, id: number, status: string, reason: string | null, finished = false) {
  db.prepare("UPDATE scans SET status = ?, status_reason = ?, finished_at = CASE WHEN ? THEN ? ELSE finished_at END WHERE id = ?").run(status, reason, finished ? 1 : 0, nowIso(), id);
}

/** Fecha del último cambio en la comprobación de webs: lo comprobado antes se vuelve a comprobar. */
export const WEB_CHECKER_UPDATED_AT = "2026-12-04T20:25:00.000Z";

const fold = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const KEEP_TAGS = ["shop", "amenity", "office", "craft", "healthcare", "leisure", "tourism", "opening_hours", "contact:whatsapp", "contact:instagram", "contact:facebook", "cuisine"];

export function osmClientFromConfig(fetchImpl?: typeof fetch) {
  const c = getConfig();
  return createOsmClient({ overpassEndpoints: c.OSM_OVERPASS_URL, nominatimSearchUrl: c.NOMINATIM_URL, userAgent: c.OSM_USER_AGENT, fetchImpl });
}

export async function runScanJob(
  db: DB,
  job: JobRow,
  client = osmClientFromConfig(),
  retryDelayMs = 20_000,
  overture: OvertureFetch | null = getConfig().OVERTURE_ENABLED ? queryOverture : null,
) {
  const { scanId } = JSON.parse(job.payload) as { scanId: number };
  const scan = getScan(db, scanId);
  if (!scan) return { status: "fallido" as const, result: null, error: "Escaneo no encontrado" };
  const c = getConfig();
  setScan(db, scanId, "en_curso", null);
  setProgress(db, job.id, "Buscando el municipio");

  const coords = scan.query.match(/^@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
  const cp = scan.query.trim().match(/^\d{5}$/)?.[0];
  let place: Place | null = null;
  try {
    if (cp) {
      if (!["08", "17", "25", "43"].includes(cp.slice(0, 2))) {
        setScan(db, scanId, "no_encontrado", `El código postal ${cp} no es de Cataluña (empiezan por 08, 17, 25 o 43).`, true);
        return { status: "completado" as const, result: { encontrados: 0 } };
      }
      const c0 = await client.postalCodeCenter(cp);
      const muni = c0 ? await client.municipalityAt(c0.lat, c0.lon) : null;
      if (!c0 || !muni) {
        setScan(db, scanId, "no_encontrado", `No se encontró el código postal ${cp} en OpenStreetMap.`, true);
        return { status: "completado" as const, result: { encontrados: 0 } };
      }
      // En ciudades grandes (varios CP) se rastrea solo la zona del código postal.
      const big = (muni.population ?? 0) > 100_000;
      const d = 0.012;
      place = big
        ? { ...muni, name: `${muni.name} (${cp})`, relationId: null, lat: c0.lat, lon: c0.lon, bbox: [c0.lat - d, c0.lon - d * 1.35, c0.lat + d, c0.lon + d * 1.35] }
        : { ...muni, name: `${muni.name} (${cp})` };
    } else if (coords) {
      place = await client.municipalityAt(Number(coords[1]), Number(coords[2]));
    } else {
      // Lista local de los 947 municipios de Cataluña: se descarga una vez y se renueva cada 90 días.
      if (!listIsFresh(db)) {
        setProgress(db, job.id, "Cargando la lista de municipios de Cataluña");
        const list = await client.overpass(CATALONIA_MUNICIPALITIES_QUERY, { nonEmpty: true });
        if (!("error" in list)) storeMunicipalities(db, list.elements);
      }
      if (municipalityCount(db) >= MIN_MUNICIPALITIES) {
        const m = bestMunicipality(db, scan.query);
        if (!m.place) {
          const hint = m.suggestions.length ? ` ¿Quisiste decir ${m.suggestions.map((n) => `«${n}»`).join(", ")}?` : " Revisa el nombre (por ejemplo, «Montornès del Vallès»).";
          setScan(db, scanId, "no_encontrado", `«${scan.query}» no coincide con ningún municipio de Cataluña.${hint}`, true);
          return { status: "completado" as const, result: { encontrados: 0 } };
        }
        place = m.place;
      } else {
        place = await client.findMunicipality(scan.query);
      }
    }
  } catch (e) {
    if (!(e instanceof MunicipalityLookupError)) throw e;
    setScan(db, scanId, "fallido", e.message, true);
    return { status: "fallido" as const, result: null, error: e.message };
  }
  if (!place) {
    setScan(db, scanId, "no_encontrado", "No se encontró ese municipio en Cataluña. Revisa el nombre (por ejemplo, «Montornès del Vallès»).", true);
    return { status: "completado" as const, result: { encontrados: 0 } };
  }
  db.prepare("UPDATE scans SET place_name = ?, osm_relation = ?, lat = ?, lon = ?, bbox = ?, population = ? WHERE id = ?")
    .run(place.name, place.relationId, place.lat, place.lon, place.bbox ? JSON.stringify(place.bbox) : null, place.population, scanId);

  const muniName = place.name.replace(/ \(\d{5}\)$/, "");
  const cpFilter = cp ?? null;
  const reasons: string[] = [];

  // 1) Overture Maps (fuente principal: muchos más comercios, con web y teléfono).
  let overtureRows: OvertureRow[] = [];
  let overtureOk = false;
  if (overture) {
    setProgress(db, job.id, `Buscando comercios de ${place.name} (Overture Maps)`);
    const bbox = place.bbox ?? (place.relationId ? await client.relationBbox(place.relationId) : null) ?? [place.lat - 0.04, place.lon - 0.05, place.lat + 0.04, place.lon + 0.05];
    try {
      const t0 = Date.now();
      const raw = await overture(bbox, (m) => { setProgress(db, job.id, `Overture: ${m}`); log("info", "overture.paso", { scanId, paso: m }); });
      log("info", "overture.ok", { scanId, filas: raw.length, ms: Date.now() - t0, bbox });
      overtureRows = filterToPlace(raw, muniName, cpFilter);
      overtureOk = true;
    } catch (e) {
      log("warn", "overture.error", { scanId, error: e instanceof Error ? e.message.slice(0, 300) : String(e) });
      reasons.push(`Overture Maps no disponible ahora (${e instanceof Error ? e.message.slice(0, 120) : "error"}): solo OpenStreetMap`);
    }
  }

  // 2) OpenStreetMap (complementa a Overture; si Overture falla, es la única fuente).
  setProgress(db, job.id, `Rastreando comercios de ${place.name} (OpenStreetMap)`);
  const query = buildScanQuery(place, SCAN_SELECTORS, Math.min(c.SCAN_MAX_BUSINESSES * 2, 8000));
  let data = await client.overpass(query, { nonEmpty: true });
  for (let round = 1; round < (overtureOk ? 1 : 3) && "error" in data; round++) {
    if (isCancelRequested(db, job.id)) throw new JobCancelled();
    setProgress(db, job.id, `OpenStreetMap no responde bien; reintento ${round} de 2`);
    await new Promise((r) => setTimeout(r, retryDelayMs));
    data = await client.overpass(query, { nonEmpty: true });
  }
  const osmElements = "error" in data ? [] : data.elements;
  if (osmElements.length === 0 && overtureRows.length === 0) {
    const why = "error" in data ? data.error : `Ninguna fuente devolvió comercios para ${place.name}. Vuelve a intentarlo en unos minutos.`;
    setScan(db, scanId, "fallido", [why, ...reasons].join(" · "), true);
    return { status: "fallido" as const, result: null, error: why };
  }
  if ("error" in data) reasons.push("OpenStreetMap no respondió: solo Overture Maps");

  if (overtureOk) ensureSource(db, { id: "overture", kind: "provider", label: "Overture Maps", persist: true, export: true, note: `${OVERTURE_ATTRIBUTION}.` });
  ensureSource(db, { id: "osm", kind: "provider", label: "OpenStreetMap", persist: true, export: true, note: `${OSM_ATTRIBUTION}. Licencia ODbL.` });

  let chains = 0, publicPlaces = 0, badNames = 0, lowConfidence = 0, closed = 0, added = 0;
  // Una comprobación se reutiliza si es reciente y posterior al último cambio del comprobador de webs.
  const recheck = new Date(Date.now() - c.WEB_RECHECK_DAYS * 86_400_000).toISOString();
  const cutoff = recheck > WEB_CHECKER_UPDATED_AT ? recheck : WEB_CHECKER_UPDATED_AT;
  const placeKey = fold(muniName);
  const kept: { key: string; lat: number; lon: number }[] = [];
  const nameKey = (n: string) => foldName(n).replace(/\b(s ?l|s ?a|s ?c ?p|s ?l ?u)\b/g, "").replace(/\s+/g, " ").trim();
  const isDuplicate = (name: string, lat: number | null, lon: number | null) => {
    const k = nameKey(name);
    return kept.some((x) => (x.key === k || (k.length >= 6 && (x.key.includes(k) || k.includes(x.key)))) && (lat == null || lon == null || (Math.abs(x.lat - lat) < 0.003 && Math.abs(x.lon - lon) < 0.004)));
  };
  const excluded = (tags: Record<string, string>) => {
    const nm = fold(tags.name ?? "");
    // Servicios municipales con el nombre del pueblo (p. ej. «Ràdio Montornès»).
    const municipalService = /^(radio|televisio|television|tv|museu|museo|arxiu|archivo|escola|oficina|punt|servei|servicio|deixalleria|policia|bombers)\b/.test(nm) && nm.includes(placeKey.split(" ")[0]);
    return municipalService ? "publico" : exclusionReason(tags);
  };
  const save = (sourceId: string, b: SourceBusiness, category: string, lat: number | null, lon: number | null, tags: Record<string, unknown>) => {
    b.locality ??= muniName;
    const id = db.transaction(() => {
      const r = upsertBusiness(db, sourceId, b);
      db.prepare("UPDATE businesses SET category = ?, lat = ?, lon = ?, source_tags = ? WHERE id = ?").run(category, lat, lon, JSON.stringify(tags), r.id);
      db.prepare("INSERT OR IGNORE INTO scan_businesses (scan_id, business_id) VALUES (?, ?)").run(scanId, r.id);
      return r.id;
    })();
    added++;
    if (lat != null && lon != null) kept.push({ key: nameKey(b.name), lat, lon });
    const res = getResolution(db, id);
    const fresh = res && res.status !== "pendiente" && res.status !== "incompleta" && res.checked_at > cutoff;
    if (!fresh) enqueue(db, "resolve", `resolve:${id}`, { businessId: id, scanId, audit: false });
  };

  for (const r of overtureRows) {
    if (isCancelRequested(db, job.id)) throw new JobCancelled();
    if (added >= c.SCAN_MAX_BUSINESSES) break;
    if (r.status === "permanently_closed") { closed++; continue; }
    if ((r.confidence ?? 0) < c.OVERTURE_MIN_CONFIDENCE) { lowConfidence++; continue; }
    if (!isOvertureBusiness(r)) { publicPlaces++; continue; }
    if (r.brand_wikidata) { chains++; continue; }
    const b = mapOvertureRow(r);
    if (!b) continue;
    const excl = excluded({ name: b.name, ...(b.phone ? { phone: b.phone } : {}), ...(b.website ? { website: b.website } : {}) });
    if (excl === "publico") { publicPlaces++; continue; }
    if (excl === "nombre") { badNames++; continue; }
    if (isDuplicate(b.name, r.lat, r.lon)) continue;
    const socials = (r.socials ?? []).filter((x) => typeof x === "string").slice(0, 5);
    save("overture", b, categorizeOverture(r), r.lat, r.lon, { overture_category: r.cat, ...(socials.length ? { socials } : {}) });
  }

  for (const el of osmElements) {
    if (isCancelRequested(db, job.id)) throw new JobCancelled();
    if (added >= c.SCAN_MAX_BUSINESSES) break;
    const tags = el.tags ?? {};
    if (isChain(tags)) { chains++; continue; }
    const excl = excluded(tags);
    if (excl === "publico") { publicPlaces++; continue; }
    if (excl === "nombre") { badNames++; continue; }
    const b = mapOsmElement({ type: el.type, id: el.id, tags });
    if (!b) continue;
    const lat = el.lat ?? el.center?.lat ?? null;
    const lon = el.lon ?? el.center?.lon ?? null;
    if (isDuplicate(b.name, lat, lon)) continue;
    const keptTags = Object.fromEntries(Object.entries(tags).filter(([k]) => KEEP_TAGS.includes(k)));
    save("osm", b, categorize(tags), lat, lon, keptTags);
  }

  if (overtureOk) reasons.unshift(`Fuentes: Overture Maps y OpenStreetMap`);
  if (chains) reasons.push(`${chains} cadena(s) o franquicia(s) excluida(s)`);
  if (publicPlaces) reasons.push(`${publicPlaces} lugar(es) público(s) o que no son comercios excluido(s)`);
  if (badNames) reasons.push(`${badNames} ficha(s) sin nombre de negocio reconocible ni contacto excluida(s)`);
  if (closed) reasons.push(`${closed} cerrado(s) definitivamente excluido(s)`);
  if (lowConfidence) reasons.push(`${lowConfidence} ficha(s) dudosa(s) de Overture excluida(s)`);
  if (added >= c.SCAN_MAX_BUSINESSES) reasons.push(`Se muestran los primeros ${c.SCAN_MAX_BUSINESSES} negocios (SCAN_MAX_BUSINESSES)`);
  if (!("error" in data) && data.remark && /timed out/i.test(data.remark)) reasons.push("OpenStreetMap cortó la consulta: puede haber más negocios");
  setScan(db, scanId, added === 0 ? "completado" : "en_curso", reasons.join(" · ") || null, added === 0);
  setProgress(db, job.id, `${added} negocios encontrados; comprobando sus webs`);
  return { status: "completado" as const, result: { encontrados: added, cadenas: chains } };
}

/** Cierra el escaneo cuando no quedan comprobaciones de web pendientes. */
export function refreshScanCompletion(db: DB, scanId: number) {
  const s = getScan(db, scanId);
  if (!s || s.status !== "en_curso") return;
  const active = db.prepare("SELECT 1 FROM jobs WHERE kind = 'search' AND json_extract(payload, '$.scanId') = ? AND status IN ('en_cola','en_curso')").get(scanId);
  if (active) return;
  const pending = db
    .prepare(
      `SELECT 1 FROM scan_businesses sb JOIN jobs j ON j.dedupe_key = 'resolve:' || sb.business_id
       WHERE sb.scan_id = ? AND j.status IN ('en_cola','en_curso') LIMIT 1`,
    )
    .get(scanId);
  if (pending) return;
  setScan(db, scanId, "completado", s.status_reason, true);
}
