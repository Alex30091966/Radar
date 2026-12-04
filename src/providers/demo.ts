import type { BusinessProvider, SourceBusiness, WebSearchProvider } from "./types";
import { nameKey } from "@/domain/normalize";

/**
 * Proveedor de DEMOSTRACIÓN. Todos los negocios, teléfonos, correos y webs son
 * FICTICIOS (dominios *.radar.test servidos por fixtures locales). Cubre los
 * casos de prueba de la especificación (sección 9).
 */
const F = (b: Omit<SourceBusiness, "fictitious" | "email" | "profileUrl" | "brandKey" | "businessStatus"> & Partial<SourceBusiness>): SourceBusiness => ({
  email: null,
  profileUrl: null,
  brandKey: null,
  businessStatus: "operativo",
  fictitious: true,
  ...b,
});

export const DEMO_BUSINESSES: SourceBusiness[] = [
  // 1 y 7: web, teléfono y correo; banner con aceptar y rechazar en primera capa; cookie funcional.
  F({ sourceRef: "demo-001", name: "Peluquería Aurora (ficticia)", sector: "peluquerias", address: "Calle Ficticia del Olmo 3", locality: "Madrid", postalCode: "28012", phone: "910 000 101", website: "http://aurora.radar.test/" }),
  // 2: sin web, con teléfono y perfil comercial.
  F({ sourceRef: "demo-002", name: "Barbería Lince (ficticia)", sector: "peluquerias", address: "Calle Ficticia de la Fe 8", locality: "Madrid", postalCode: "28012", phone: "910 000 202", website: null, profileUrl: "https://www.instagram.com/barberia_lince_ficticia/" }),
  // 3: homónimos. El de 28012 no tiene web; el buscador devuelve la del homónimo de Valencia.
  F({ sourceRef: "demo-003", name: "Peluquería Sol (ficticia)", sector: "peluquerias", address: "Calle Ficticia de Valencia 12", locality: "Madrid", postalCode: "28012", phone: "910 000 303", website: null }),
  F({ sourceRef: "demo-003v", name: "Peluquería Sol (ficticia)", sector: "peluquerias", address: "Carrer Fictici de la Pau 4", locality: "Valencia", postalCode: "46001", phone: "960 000 303", website: null }),
  // 4: sucursales con el mismo dominio y centralita, distintas direcciones.
  F({ sourceRef: "demo-004a", name: "Estudio Trenza (ficticio)", sector: "peluquerias", address: "Calle Ficticia de Argumosa 10", locality: "Madrid", postalCode: "28012", phone: "910 000 400", website: "http://trenza.radar.test/", brandKey: "trenza" }),
  F({ sourceRef: "demo-004b", name: "Estudio Trenza (ficticio)", sector: "peluquerias", address: "Calle Ficticia del Ave María 20", locality: "Madrid", postalCode: "28012", phone: "910 000 400", website: "http://trenza.radar.test/", brandKey: "trenza" }),
  // 5: ubicación cercana sin código postal confirmado.
  F({ sourceRef: "demo-005", name: "Peluquería Nube (ficticia)", sector: "peluquerias", address: "Calle Ficticia de Mesón de Paredes 5", locality: "Madrid", postalCode: null, phone: "910 000 505", website: null }),
  // 6: error reproducible (privacidad 404) + analítica antes de elegir + cookie desconocida + formulario sin aviso.
  F({ sourceRef: "demo-006", name: "Peluquería Marea (ficticia)", sector: "peluquerias", address: "Calle Ficticia del Tribulete 7", locality: "Madrid", postalCode: "28012", phone: "910 000 606", website: "http://marea.radar.test/" }),
  // 6: fallo transitorio en contacto (un reintento lo resuelve).
  F({ sourceRef: "demo-007", name: "Peluquería Brisa (ficticia)", sector: "peluquerias", address: "Calle Ficticia de Lavapiés 30", locality: "Madrid", postalCode: "28012", phone: "910 000 707", website: "http://brisa.radar.test/" }),
  // 8 y 9: rechazo en segunda capa y analítica tras rechazar.
  F({ sourceRef: "demo-008", name: "Peluquería Coral (ficticia)", sector: "peluquerias", address: "Calle Ficticia de Embajadores 40", locality: "Madrid", postalCode: "28012", phone: "910 000 808", website: "http://coral.radar.test/" }),
  // Web sin verificar: el enlace de la fuente no muestra ni teléfono ni dirección del negocio.
  F({ sourceRef: "demo-009", name: "Peluquería Duna (ficticia)", sector: "peluquerias", address: "Calle Ficticia de la Esgrima 2", locality: "Madrid", postalCode: "28012", phone: "910 000 909", website: "http://duna.radar.test/" }),
  // Web oficial inaccesible: atribuida manualmente antes; su portada devuelve 500.
  F({ sourceRef: "demo-010", name: "Peluquería Ocaso (ficticia)", sector: "peluquerias", address: "Calle Ficticia de Santa Isabel 15", locality: "Madrid", postalCode: "28012", phone: "910 000 110", website: "http://ocaso.radar.test/" }),
  // 15: la web intenta cargar destinos internos; la pasarela los bloquea.
  F({ sourceRef: "demo-011", name: "Peluquería Faro (ficticia)", sector: "peluquerias", address: "Calle Ficticia de Cabestreros 6", locality: "Madrid", postalCode: "28012", phone: "910 000 111", website: "http://faro.radar.test/" }),
  // Cerrado permanentemente: excluido del listado principal.
  F({ sourceRef: "demo-012", name: "Peluquería Antigua (ficticia)", sector: "peluquerias", address: "Calle Ficticia del Doctor Piga 1", locality: "Madrid", postalCode: "28012", phone: "910 000 112", website: null, businessStatus: "cerrado_permanente" }),
  // 13: enlace de contacto roto, promoción vencida y desbordamiento en móvil.
  F({ sourceRef: "demo-013", name: "Floristería Jazmín (ficticia)", sector: "floristerias", address: "Calle Ficticia de Valencia 22", locality: "Madrid", postalCode: "28012", phone: "910 000 113", website: "http://jazmin.radar.test/" }),
  // 14: el buscador web no está disponible para este negocio -> Búsqueda incompleta.
  F({ sourceRef: "demo-014", name: "Taller Engranaje (ficticio)", sector: "talleres", address: "Calle Ficticia de Sombrerete 9", locality: "Madrid", postalCode: "28012", phone: "910 000 114", website: null }),
  F({ sourceRef: "demo-015", name: "Restaurante La Cazuela (ficticio)", sector: "restaurantes", address: "Calle Ficticia de Ministriles 4", locality: "Madrid", postalCode: "28012", phone: "910 000 115", website: null, profileUrl: "https://www.facebook.com/lacazuela.ficticia" }),
  F({ sourceRef: "demo-016", name: "Clínica Dental Sonrisa (ficticia)", sector: "clinicas_dentales", address: "Calle Ficticia de Amparo 18", locality: "Madrid", postalCode: "28012", phone: "910 000 116", email: "citas@sonrisa.radar.test", website: null }),
];

export const DEMO_COVERAGE = ["28012", "46001"];

/** Ubicaciones "cercanas" que la fuente asocia a un código sin declararlo. */
const NEARBY: Record<string, string[]> = { "28012": ["demo-005"] };

export const demoProvider: BusinessProvider = {
  id: "demo",
  label: "Demo (datos ficticios)",
  permissions: { persist: true, export: true, note: "Datos ficticios generados para la demostración." },
  async search(q) {
    if (!DEMO_COVERAGE.includes(q.postalCode)) {
      return {
        kind: "ambito_no_confirmado",
        reason: `La fuente demo solo cubre los códigos ${DEMO_COVERAGE.join(" y ")}. No se puede confirmar qué negocios pertenecen a ${q.postalCode}.`,
      };
    }
    const nearby = new Set(NEARBY[q.postalCode] ?? []);
    const list = DEMO_BUSINESSES.filter(
      (b) => (b.postalCode === q.postalCode || nearby.has(b.sourceRef)) && (q.sector === "todos" || b.sector === q.sector),
    );
    return { kind: "ok", businesses: list.slice(0, q.limit) };
  },
};

/** Buscador web de demostración: índice fijo de resultados ficticios. */
const DEMO_WEB_INDEX: Record<string, string[]> = {
  // Homónimo: el buscador devuelve la web del negocio de Valencia.
  [nameKey("Peluquería Sol (ficticia)")]: ["http://peluqueriasol.radar.test/"],
  [nameKey("Peluquería Aurora (ficticia)")]: ["http://aurora.radar.test/"],
};

export function createDemoWebSearch(opts: { down?: boolean } = {}): WebSearchProvider {
  return {
    id: "demo-buscador",
    label: "Buscador web de demostración",
    async find(q) {
      if (opts.down || nameKey(q.name).includes("engranaje")) {
        return { kind: "no_disponible", reason: "El buscador web no respondió (caída simulada del proveedor)." };
      }
      return { kind: "ok", urls: DEMO_WEB_INDEX[nameKey(q.name)] ?? [] };
    },
  };
}
