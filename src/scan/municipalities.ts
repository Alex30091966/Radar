import type { DB } from "@/server/db";
import { nowIso } from "@/server/db";
import type { OverpassElement, Place } from "./osmClient";

/** Lista local de los municipios de Cataluña (OpenStreetMap). */
export interface MunicipalityRow {
  relation_id: number; name: string; aliases: string; norm: string; lat: number; lon: number; population: number | null; updated_at: string;
}

export const CATALONIA_MUNICIPALITIES_QUERY =
  `[out:json][timeout:180];area["ISO3166-2"="ES-CT"]->.ct;rel(area.ct)["boundary"="administrative"]["admin_level"="8"];out tags center;`;

/** Cataluña tiene 947 municipios: si hay muchos menos, la lista está incompleta. */
export const MIN_MUNICIPALITIES = 900;
const MAX_AGE_DAYS = 90;

export function normalizeName(v: string): string {
  return v
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/l·l|l\.l/g, "ll")
    .replace(/[^a-z0-9ñç ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Forma «suelta»: sin artículos ni preposiciones y con vocales unificadas (Codinas ≈ Codines). */
function skeleton(n: string): string {
  return n
    .split(" ")
    .filter((w) => !["de", "del", "dels", "la", "les", "el", "els", "l", "d", "i", "y", "los", "las", "sa", "es", "s"].includes(w))
    .join("")
    .replace(/ny/g, "ñ").replace(/ç/g, "c")
    .replace(/[aeiou]+/g, "a");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

export function municipalityCount(db: DB): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM municipalities").get() as { n: number }).n;
}

export function listIsFresh(db: DB): boolean {
  const r = db.prepare("SELECT COUNT(*) AS n, MIN(updated_at) AS oldest FROM municipalities").get() as { n: number; oldest: string | null };
  return r.n >= MIN_MUNICIPALITIES && !!r.oldest && Date.now() - Date.parse(r.oldest) < MAX_AGE_DAYS * 86_400_000;
}

/** Guarda la lista a partir de la respuesta de Overpass. Devuelve cuántos municipios guardó. */
export function storeMunicipalities(db: DB, elements: OverpassElement[]): number {
  const rows = elements
    .filter((e) => e.type === "relation" && e.tags?.name && e.center)
    .map((e) => {
      const t = e.tags!;
      const names = [t.name, t["name:ca"], t["name:es"], t.official_name, t.alt_name, t.short_name].filter((x): x is string => !!x);
      const uniq = [...new Set(names.flatMap((n) => n.split(";").map((s) => s.trim())).filter(Boolean))];
      const pop = Number(t.population);
      return {
        relation_id: e.id, name: t.name, aliases: uniq.filter((n) => n !== t.name).join("|"),
        norm: uniq.map(normalizeName).join("|"), lat: e.center!.lat, lon: e.center!.lon,
        population: Number.isFinite(pop) && pop > 0 ? Math.round(pop) : null,
      };
    });
  if (rows.length < MIN_MUNICIPALITIES) return rows.length;
  const now = nowIso();
  db.transaction(() => {
    db.prepare("DELETE FROM municipalities").run();
    const ins = db.prepare("INSERT INTO municipalities (relation_id, name, aliases, norm, lat, lon, population, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const r of rows) ins.run(r.relation_id, r.name, r.aliases, r.norm, r.lat, r.lon, r.population, now);
  })();
  return rows.length;
}

export interface MunicipalityMatch { row: MunicipalityRow; exact: boolean; distance: number }

/**
 * Busca el municipio en la lista local: nombre exacto (sin acentos ni mayúsculas), después la forma
 * suelta (Codinas → Codines) y por último la distancia de edición (faltas de una o dos letras).
 */
export function matchMunicipalities(db: DB, query: string, limit = 5): MunicipalityMatch[] {
  const q = normalizeName(query);
  if (q.length < 2) return [];
  const all = db.prepare("SELECT * FROM municipalities").all() as MunicipalityRow[];
  const qs = skeleton(q);
  const scored: MunicipalityMatch[] = [];
  for (const row of all) {
    const norms = row.norm.split("|");
    let best = Infinity;
    for (const n of norms) {
      if (n === q) { best = 0; break; }
      const sk = skeleton(n);
      if (sk === qs) best = Math.min(best, 0.5);
      else if (n.startsWith(q) && q.length >= 4) best = Math.min(best, 0.8 + (n.length - q.length) / 100);
      else best = Math.min(best, levenshtein(q, n), levenshtein(qs, sk) + 0.3);
    }
    scored.push({ row, exact: best === 0, distance: best });
  }
  const maxDist = Math.max(1, Math.min(3, Math.floor(q.length / 5)));
  return scored
    .filter((m) => m.distance <= maxDist)
    .sort((a, b) => a.distance - b.distance || (b.row.population ?? 0) - (a.row.population ?? 0))
    .slice(0, limit);
}

/** Mejor coincidencia sin ambigüedad (o null). */
export function bestMunicipality(db: DB, query: string): { place: Place | null; suggestions: string[] } {
  const m = matchMunicipalities(db, query, 5);
  if (m.length === 0) return { place: null, suggestions: [] };
  const top = m[0];
  const tie = m.length > 1 && m[1].distance === top.distance && !top.exact && m[1].row.name !== top.row.name;
  if (tie) return { place: null, suggestions: m.slice(0, 5).map((x) => x.row.name) };
  const r = top.row;
  return {
    place: { name: r.name, displayName: `${r.name}, Cataluña`, relationId: r.relation_id, lat: r.lat, lon: r.lon, bbox: null, population: r.population },
    suggestions: [],
  };
}
