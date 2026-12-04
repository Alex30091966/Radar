/** Estados y etiquetas de interfaz (es-ES). Compartido entre cliente y servidor. */

export const SECTORS = [
  { id: "peluquerias", label: "Peluquerías" },
  { id: "talleres", label: "Talleres" },
  { id: "floristerias", label: "Floristerías" },
  { id: "restaurantes", label: "Restaurantes" },
  { id: "clinicas_dentales", label: "Clínicas dentales" },
  { id: "otros", label: "Otros comercios" },
  { id: "todos", label: "Todos los comercios (pymes)" },
] as const;
export type SectorId = (typeof SECTORS)[number]["id"];
export const SECTOR_IDS = SECTORS.map((s) => s.id) as [SectorId, ...SectorId[]];
export const DEFAULT_SECTOR: SectorId = "todos";

export function sectorLabel(id: string): string {
  return SECTORS.find((s) => s.id === id)?.label ?? id;
}

export const WEB_STATUS = {
  encontrada: "Web oficial encontrada",
  inaccesible: "Web oficial inaccesible",
  sin_verificar: "Posible web (revisar)",
  sin_web: "No tiene web",
  incompleta: "Búsqueda incompleta",
  pendiente: "Comprobación pendiente",
} as const;
export type WebStatus = keyof typeof WEB_STATUS;

export const FINDING_STATUS = {
  observado: "Observado",
  posible_incidencia: "Posible incidencia",
  revision_manual: "Revisión manual",
  descartado: "Descartado por revisor",
  resuelto: "Resuelto",
} as const;
export type FindingStatus = keyof typeof FINDING_STATUS;

export const FINDING_CATEGORY = {
  cookies: "Cookies y consentimiento",
  privacidad: "Privacidad y formularios",
  aviso_legal: "Aviso legal",
  funcionamiento: "Funcionamiento y móvil",
  contenido: "Contenido",
} as const;
export type FindingCategory = keyof typeof FINDING_CATEGORY;

export const REVIEW_STATUS = {
  pendiente: "Pendiente",
  revisado: "Revisado",
  descartado: "Descartado",
} as const;
export type ReviewStatus = keyof typeof REVIEW_STATUS;

export const JOB_STATUS = {
  en_cola: "En cola",
  en_curso: "En curso",
  completado: "Completado",
  parcial: "Parcial",
  fallido: "Fallido",
  cancelado: "Cancelado",
} as const;
export type JobStatus = keyof typeof JOB_STATUS;

export const SEARCH_STATUS = {
  ...JOB_STATUS,
  ambito_no_confirmado: "Ámbito no confirmado",
} as const;

export const CONTACT_KIND = {
  telefono: "Teléfono",
  correo: "Correo",
  formulario: "Formulario",
  perfil: "Perfil comercial",
} as const;
export type ContactKind = keyof typeof CONTACT_KIND;

export const CONTACT_VERIFICATION = {
  verificado_en_web: "Visto en la web oficial",
  declarado_por_fuente: "Declarado por la fuente",
  manual: "Corrección manual",
  sin_verificar: "Sin verificar",
} as const;

export const LOCATION_MATCH = {
  exacta: "Coincide",
  por_verificar: "Cercano (sin CP en la ficha)",
} as const;

export const BUSINESS_STATUS = {
  operativo: "Operativo",
  cerrado_temporal: "Cerrado temporalmente",
  cerrado_permanente: "Cerrado permanentemente",
  desconocido: "No informado",
} as const;

/** Nombre visible de la fuente de una búsqueda. */
export function sourceLabel(id: string): string {
  if (id === "demo") return "Demo (datos ficticios)";
  if (id === "google") return "Google Places (Datos de Google Maps)";
  if (id === "osm") return "OpenStreetMap (© colaboradores de OSM)";
  if (id === "overture") return "Overture Maps (© Overture Maps Foundation)";
  return "Importados (CSV)";
}
