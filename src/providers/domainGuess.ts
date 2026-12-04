import type { WebSearchProvider } from "./types";

/**
 * Buscador de webs gratuito y sin clave: propone los dominios más probables a partir del
 * nombre del negocio (nombre.es, nombre.com, nombre.cat…). No decide nada por sí mismo: el
 * resolvedor visita cada dominio y solo lo acepta si la página muestra el nombre del negocio
 * junto a su teléfono, dirección, CP o localidad.
 */
const GENERIC = new Set([
  "bar", "cafe", "cafeteria", "restaurante", "restaurant", "peluqueria", "perruqueria", "barberia", "farmacia", "farmacia",
  "taller", "talleres", "clinica", "dental", "centro", "estetica", "tienda", "botiga", "floristeria", "panaderia", "forn",
  "carniceria", "fruteria", "academia", "gimnasio", "hotel", "hostal", "bodega", "pizzeria", "autoescuela", "optica",
]);
const STOP = new Set(["de", "del", "la", "el", "los", "las", "i", "y", "e", "d", "l", "en", "a"]);
const LEGAL = /\b(s\.?\s?l\.?u?|s\.?\s?a\.?|s\.?\s?c\.?p\.?|s\.?\s?coop\.?|c\.?\s?b\.?)\s*$/i;

function words(name: string): string[] {
  return name
    .replace(/\(fictici[oa]\)/i, "")
    .replace(LEGAL, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " y ")
    .replace(/[^a-z0-9ñç]+/g, " ")
    .replace(/ñ/g, "n")
    .replace(/ç/g, "c")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Dominios candidatos, del más al menos probable. */
export function guessDomains(name: string, postalCode: string | null): string[] {
  const w = words(name);
  if (w.length === 0) return [];
  const content = w.filter((x) => !STOP.has(x));
  const noGeneric = content.filter((x) => !GENERIC.has(x));
  const variants = [w, noGeneric.join("").length >= 4 ? noGeneric : [], content].filter((v) => v.length > 0);
  const bases = new Set<string>();
  // Primero las formas sin guiones (las más habituales), después con guiones.
  for (const v of variants) { const j = v.join(""); if (j.length >= 4 && j.length <= 40) bases.add(j); }
  for (const v of variants) { const h = v.join("-"); if (v.length > 1 && h.length <= 40) bases.add(h); }
  // Sin CP no se sabe la comunidad: se prueba también .cat.
  const catalan = postalCode ? ["08", "17", "25", "43"].includes(postalCode.slice(0, 2)) : true;
  const tlds = catalan ? ["es", "com", "cat"] : ["es", "com"];
  const out: string[] = [];
  for (const b of [...bases].slice(0, 4)) for (const t of tlds) out.push(`${b}.${t}`);
  return out.slice(0, 10);
}

export function createDomainGuessSearch(): WebSearchProvider {
  return {
    id: "dominios",
    label: "Dominios probables (comprobados visitándolos)",
    async find(q) {
      const urls = guessDomains(q.name, q.postalCode).map((d) => `https://${d}/`);
      return { kind: "ok", urls };
    },
  };
}
