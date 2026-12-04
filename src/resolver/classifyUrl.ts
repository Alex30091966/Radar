/**
 * Clasifica un enlace aportado por una fuente. Directorios, redes sociales y
 * agregadores de enlaces no cuentan por sí solos como web oficial.
 */
export type UrlKind = "web" | "directorio" | "red_social" | "agregador";

const SOCIAL = ["instagram.com", "facebook.com", "fb.com", "tiktok.com", "x.com", "twitter.com", "linkedin.com", "youtube.com", "wa.me", "whatsapp.com", "pinterest.com"];
const AGGREGATORS = ["linktr.ee", "linkin.bio", "beacons.ai", "bio.link", "taplink.cc", "carrd.co", "msha.ke"];
const DIRECTORIES = [
  "google.com", "goo.gl", "maps.app.goo.gl", "paginasamarillas.es", "tripadvisor.es", "tripadvisor.com", "yelp.es", "yelp.com",
  "thefork.es", "eltenedor.es", "booksy.com", "treatwell.es", "fresha.com", "doctoralia.es", "cylex.es", "infoisinfo.es",
  "einforma.com", "axesor.es", "empresite.eleconomista.es", "qdq.com", "habitissimo.es", "just-eat.es", "glovoapp.com", "ubereats.com",
];

function matches(host: string, list: string[]) {
  return list.some((d) => host === d || host.endsWith(`.${d}`));
}

export function classifyUrl(raw: string): UrlKind {
  let host = "";
  try {
    host = new URL(raw).hostname.toLowerCase();
  } catch {
    return "directorio";
  }
  if (matches(host, SOCIAL)) return "red_social";
  if (matches(host, AGGREGATORS)) return "agregador";
  if (matches(host, DIRECTORIES)) return "directorio";
  return "web";
}

export const URL_KIND_LABEL: Record<UrlKind, string> = {
  web: "Web",
  directorio: "Ficha de directorio",
  red_social: "Perfil en red social",
  agregador: "Agregador de enlaces",
};
