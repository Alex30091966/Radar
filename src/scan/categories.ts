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
  if (has(t, "shop", /^(car_repair|tyres|car|motorcycle|motorcycle_repair)$/) || t.craft) return "talleres";
  if (t.shop) return "tiendas";
  return "otros";
}

/** Selectores Overpass del escáner: pymes de todo tipo. */
export const SCAN_SELECTORS = [
  `["shop"]["shop"!~"^(vacant|no|mall|department_store|kiosk|supermarket|convenience)$"]`,
  `["craft"]`,
  `["amenity"~"^(restaurant|cafe|bar|pub|fast_food|ice_cream|dentist|clinic|doctors|veterinary|pharmacy|driving_school|language_school|music_school|training|prep_school|dancing_school)$"]`,
  `["office"~"^(lawyer|accountant|estate_agent|architect|insurance|tax_advisor|consulting|financial|notary|employment_agency|property_management|educational_institution)$"]`,
  `["healthcare"]["healthcare"!~"^(hospital|pharmacy)$"]`,
  `["leisure"~"^(fitness_centre|sports_centre|dance|spa)$"]`,
  `["tourism"~"^(hotel|guest_house|hostel|apartment|motel)$"]`,
];
