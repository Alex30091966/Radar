/** Categorías del escáner (a partir de etiquetas de OpenStreetMap). */
export const SCAN_CATEGORIES = [
  { id: "clinicas", label: "Clínicas", plural: "clínicas" },
  { id: "dentistas", label: "Dentistas", plural: "dentistas" },
  { id: "fisioterapia", label: "Fisioterapia", plural: "centros de fisioterapia" },
  { id: "veterinarios", label: "Veterinarios", plural: "veterinarios" },
  { id: "estetica", label: "Estética", plural: "centros de estética" },
  { id: "peluquerias", label: "Peluquerías", plural: "peluquerías" },
  { id: "inmobiliarias", label: "Inmobiliarias", plural: "inmobiliarias" },
  { id: "asesorias", label: "Asesorías", plural: "asesorías y despachos" },
  { id: "academias", label: "Academias", plural: "academias y autoescuelas" },
  { id: "restaurantes", label: "Restaurantes", plural: "restaurantes" },
  { id: "bares", label: "Bares y cafés", plural: "bares y cafés" },
  { id: "gimnasios", label: "Gimnasios", plural: "gimnasios y centros deportivos" },
  { id: "alojamientos", label: "Alojamientos", plural: "alojamientos" },
  { id: "talleres", label: "Talleres y oficios", plural: "talleres y oficios" },
  { id: "farmacias", label: "Farmacias", plural: "farmacias" },
  { id: "tiendas", label: "Tiendas", plural: "tiendas" },
  { id: "otros", label: "Otros", plural: "negocios de este tipo" },
] as const;

export type ScanCategory = (typeof SCAN_CATEGORIES)[number]["id"];

export function categoryLabel(id: string): string {
  return SCAN_CATEGORIES.find((c) => c.id === id)?.label ?? "Otros";
}
export function categoryPlural(id: string): string {
  return SCAN_CATEGORIES.find((c) => c.id === id)?.plural ?? "negocios de este tipo";
}

const has = (t: Record<string, string>, k: string, re: RegExp) => typeof t[k] === "string" && re.test(t[k]);

export function categorize(t: Record<string, string>): ScanCategory {
  if (has(t, "amenity", /^dentist$/) || has(t, "healthcare", /^dentist$/)) return "dentistas";
  if (has(t, "healthcare", /^physiotherapist$/) || has(t, "healthcare:speciality", /physiotherapy/)) return "fisioterapia";
  if (has(t, "amenity", /^veterinary$/)) return "veterinarios";
  if (has(t, "amenity", /^(clinic|doctors)$/) || has(t, "healthcare", /^(clinic|doctor|centre|psychotherapist|podiatrist|optometrist|speech_therapist|alternative|laboratory)$/)) return "clinicas";
  if (has(t, "shop", /^hairdresser$/)) return "peluquerias";
  if (has(t, "shop", /^(beauty|cosmetics|massage|tattoo|nails)$/) || has(t, "leisure", /^spa$/)) return "estetica";
  if (has(t, "office", /^estate_agent$/) || has(t, "shop", /^estate_agent$/)) return "inmobiliarias";
  if (has(t, "office", /^(lawyer|accountant|tax_advisor|consulting|insurance|notary|financial|architect|employment_agency|property_management)$/)) return "asesorias";
  if (has(t, "amenity", /^(language_school|music_school|driving_school|training|prep_school|dancing_school)$/) || has(t, "office", /^educational_institution$/)) return "academias";
  if (has(t, "amenity", /^(restaurant|fast_food)$/)) return "restaurantes";
  if (has(t, "amenity", /^(bar|cafe|pub|ice_cream)$/)) return "bares";
  if (has(t, "leisure", /^(fitness_centre|sports_centre|dance)$/)) return "gimnasios";
  if (has(t, "tourism", /^(hotel|guest_house|hostel|apartment|motel)$/)) return "alojamientos";
  if (has(t, "amenity", /^pharmacy$/) || has(t, "healthcare", /^pharmacy$/)) return "farmacias";
  if (has(t, "shop", /^(car_repair|tyres|car|motorcycle|motorcycle_repair)$/) || has(t, "amenity", /^(car_wash|car_rental)$/) || t.craft) return "talleres";
  if (t.shop) return "tiendas";
  return "otros";
}

/** Selectores Overpass del escáner: pymes de todo tipo (las cadenas se quitan después). */
export const SCAN_SELECTORS = [
  `["shop"]["shop"!~"^(vacant|no|mall|department_store)$"]`,
  `["craft"]`,
  `["amenity"~"^(restaurant|cafe|bar|pub|biergarten|fast_food|food_court|ice_cream|nightclub|dentist|clinic|doctors|veterinary|pharmacy|driving_school|language_school|music_school|training|prep_school|dancing_school|car_wash|car_rental|childcare|events_venue|studio)$"]`,
  `["office"]["office"!~"^(government|ngo|association|religion|political_party|diplomatic|union|public_service|administrative|yes)$"]`,
  `["healthcare"]["healthcare"!~"^(hospital|pharmacy)$"]`,
  `["leisure"~"^(fitness_centre|sports_centre|dance|spa|escape_game|amusement_arcade|horse_riding)$"]`,
  `["tourism"~"^(hotel|guest_house|hostel|apartment|motel|camp_site|chalet)$"]`,
];

const PUBLIC_OPERATOR = /\b(ajuntament|ayuntamiento|generalitat|diputaci[oó]|consell comarcal|consorci|institut catal[aà] de la salut|servei catal[aà]|servicio (andaluz|madrile[nñ]o|vasco|gallego|canario|aragon[eé]s|murciano|navarro|extreme[nñ]o|cántabro|riojano|valenciano)|osakidetza|sacyl|sergas|ministerio|gobierno|municipal|p[uú]blic[oa]?)\b|^ICS$/i;
const PUBLIC_NAME = /^(CAP|CUAP|ABS|CEIP|IES|INS|CEM|ZEM|SES|EBM|Escola (bressol )?municipal|Llar d'infants municipal|Centre (juvenil|c[ií]vic|cultural|obert|de salut|d'atenci[oó] prim[aà]ria)|Casal (d'avis|de gent gran|municipal)|Biblioteca|Poliesportiu|Pavell[oó]|Piscina municipal|Ajuntament|Ayuntamiento|Centro de salud|Consultorio( local)?|Mercat municipal)\b/i;

const FIRST_NAMES = new Set(
  "ana anna pili pilar maria mari rosa rosi carmen carme montse pepi pepa juan jose josé pepe toni laura marta nuria núria cristina sonia eva isabel lola paqui conchi merche mercè jordi josep joan pere marc david sara elena silvia sílvia raquel lucia lucía paula alba irene noelia vanesa yolanda susana manoli loli encarna nati".split(" "),
);

/**
 * Descarta lo que no es un cliente posible: equipamientos públicos (CAP, centros municipales…) y fichas
 * de OpenStreetMap con un nombre que no identifica al negocio («B», «Ana») y sin ningún dato de contacto.
 * Devuelve el motivo o null si se conserva.
 */
export function exclusionReason(t: Record<string, string>): "publico" | "nombre" | null {
  const name = (t.name ?? "").trim();
  const ops = [t.operator, t["operator:type"], t.ownership, t["healthcare:funding"]].filter(Boolean).join(" ");
  if (/^(public|government|municipal|national|state|regional|community)$/i.test(t["operator:type"] ?? "") || /^(public|municipal|national|state)$/i.test(t.ownership ?? "")) return "publico";
  if (t.operator && PUBLIC_OPERATOR.test(t.operator)) return "publico";
  if (PUBLIC_NAME.test(name)) return "publico";
  if (/\b(public|nhs)\b/i.test(ops) && /^(clinic|doctors|centre)$/.test(t.amenity ?? t.healthcare ?? "")) return "publico";
  const contact = ["phone", "contact:phone", "website", "contact:website", "email", "contact:email", "contact:instagram", "contact:facebook"].some((k) => t[k]);
  const letters = name.replace(/[^\p{L}]/gu, "");
  if (letters.length < 3) return "nombre";
  const single = !/\s/.test(name);
  if (!contact && single && (letters.length <= 4 || FIRST_NAMES.has(name.toLowerCase()))) return "nombre";
  return null;
}
