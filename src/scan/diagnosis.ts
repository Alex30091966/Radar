import { categoryPlural, type ScanCategory } from "./categories";

/** Diagnóstico comercial de un negocio a partir de lo comprobado (sin precios, sin inventar). */
function socialNames(list: string[] | undefined): string[] {
  const out = new Set<string>();
  for (const u of list ?? []) {
    if (/instagram\.com/i.test(u)) out.add("Instagram");
    else if (/facebook\.com|fb\.com/i.test(u)) out.add("Facebook");
    else if (/tiktok\.com/i.test(u)) out.add("TikTok");
  }
  return [...out];
}

export interface DiagnosisInput {
  name: string;
  category: string;
  municipality: string;
  competitors: number;
  webStatus: string | null; // encontrada | sin_web | inaccesible | sin_verificar | incompleta | pendiente | null
  webUrl: string | null;
  presence: { whatsapp: boolean; booking: boolean; chat: boolean; form: boolean; email: string | null } | null;
  hasPhone: boolean;
  /** Redes sociales conocidas por la fuente (Instagram, Facebook…). */
  socials?: string[];
}

export interface Diagnosis {
  checked: boolean;
  tags: string[];
  quePasa: string;
  offers: { titulo: string; porque: string }[];
  potential: "alto" | "medio" | "bajo" | "ninguno";
  score: number;
}

const BOOKABLE = new Set<string>(["restaurantes", "clinicas", "dentistas", "fisioterapia", "veterinarios", "estetica", "peluquerias", "gimnasios", "academias", "alojamientos"]);
const APPOINTMENTS = new Set<string>(["clinicas", "dentistas", "fisioterapia", "veterinarios", "estetica", "peluquerias"]);

function bookingWord(cat: string) {
  if (cat === "restaurantes") return { tag: "Sin reservas online", falta: "reservar mesa online", via: "las reservas solo entran por teléfono" };
  if (APPOINTMENTS.has(cat)) return { tag: "Sin citas online", falta: "pedir cita online", via: "las citas solo se piden por teléfono" };
  if (cat === "alojamientos") return { tag: "Sin reserva directa", falta: "reservar directamente en su web", via: "las reservas pasan por teléfono o por intermediarios" };
  return { tag: "Sin reservas online", falta: "reservar plaza o clase online", via: "las inscripciones dependen del teléfono" };
}

function whatsappOffer(cat: string): { titulo: string; porque: string } {
  switch (cat) {
    case "restaurantes": return { titulo: "Reservas por WhatsApp con IA", porque: "Un asistente contesta al momento, confirma la mesa y recuerda la reserva." };
    case "inmobiliarias": return { titulo: "Asistente IA de inmuebles por WhatsApp", porque: "Responde a cada interesado a cualquier hora, filtra y agenda visitas." };
    case "asesorias": return { titulo: "Asistente IA por WhatsApp para clientes", porque: "Resuelve dudas frecuentes y recoge documentación sin ocupar al equipo." };
    case "academias": return { titulo: "Información y matrículas por WhatsApp con IA", porque: "Contesta horarios y precios y apunta a los interesados al instante." };
    case "alojamientos": return { titulo: "Recepción por WhatsApp con IA", porque: "Atiende consultas y reservas directas a cualquier hora." };
    default:
      if (APPOINTMENTS.has(cat)) return { titulo: "Citas por WhatsApp con IA", porque: "Da, cambia y recuerda citas por WhatsApp sin atender el teléfono." };
      return { titulo: "Atención por WhatsApp con IA", porque: "Contesta al instante las consultas de clientes, también fuera de horario." };
  }
}

function bookingOffer(cat: string): { titulo: string; porque: string } {
  if (cat === "restaurantes") return { titulo: "Reservas de mesa online", porque: "Reserva desde la web o Google con recordatorio: menos llamadas y menos mesas vacías." };
  if (cat === "alojamientos") return { titulo: "Motor de reservas directas", porque: "Reservas desde su propia web sin comisión de intermediarios." };
  if (APPOINTMENTS.has(cat)) return { titulo: "Agenda de citas online con recordatorios", porque: "El cliente elige hueco a cualquier hora y recibe recordatorio: menos ausencias." };
  return { titulo: "Reserva de clases o plazas online", porque: "Inscripción y pago desde la web, sin depender del teléfono." };
}

export function diagnose(i: DiagnosisInput): Diagnosis {
  const plural = categoryPlural(i.category);
  const comp = i.competitors > 0 ? ` En ${i.municipality} compite con otros ${i.competitors} ${plural}.` : "";
  const host = i.webUrl ? (() => { try { return new URL(i.webUrl!).host.replace(/^www\./, ""); } catch { return i.webUrl; } })() : null;
  const tags: string[] = [];
  const offers: { titulo: string; porque: string }[] = [];
  let score = 0;

  if (!i.webStatus || i.webStatus === "pendiente") {
    return { checked: false, tags: [], quePasa: "Comprobando su web…", offers: [], potential: "ninguno", score: 0 };
  }

  if (i.webStatus === "sin_web") {
    tags.push("Sin web");
    if (socialNames(i.socials).length) tags.push("Solo redes sociales");
    score += 3;
    offers.push({ titulo: "Web profesional", porque: `Que aparezca cuando alguien busque ${plural} en ${i.municipality}, con horarios, contacto y cómo llegar.` });
    offers.push(whatsappOffer(i.category));
    score += 2;
    if (BOOKABLE.has(i.category)) { offers.push(bookingOffer(i.category)); score += 1; }
    return {
      checked: true, tags, offers, score, potential: score >= 5 ? "alto" : score >= 3 ? "medio" : "bajo",
      quePasa: socialNames(i.socials).length
        ? `${i.name} no tiene web propia: solo aparece en ${socialNames(i.socials).join(" y ")}, donde no se ven bien horarios, carta o cómo reservar.${comp}`
        : `${i.name} no tiene web propia: quien le busca en internet no encuentra dónde verle ni cómo contactar.${comp}`,
    };
  }

  if (i.webStatus === "inaccesible") {
    tags.push("Web caída");
    score += 3;
    offers.push({ titulo: "Recuperar y modernizar la web", porque: `Su web (${host}) no responde: hoy pierde a quien la visita.` });
    offers.push(whatsappOffer(i.category));
    score += 2;
    return { checked: true, tags, offers, score, potential: "alto", quePasa: `La web de ${i.name} (${host}) no carga: quien la visita se encuentra un error.${comp}` };
  }

  if (i.webStatus === "encontrada" && i.presence) {
    const p = i.presence;
    const faltas: string[] = [];
    let via = "el contacto depende de que alguien conteste el teléfono";
    if (!p.whatsapp) { tags.push("Sin WhatsApp"); faltas.push("WhatsApp"); offers.push(whatsappOffer(i.category)); score += 2; }
    if (BOOKABLE.has(i.category) && !p.booking) {
      const b = bookingWord(i.category);
      tags.push(b.tag); faltas.push(`forma de ${b.falta}`); via = b.via; offers.push(bookingOffer(i.category)); score += 2;
    }
    if (!p.chat) { tags.push("Sin chat"); offers.push({ titulo: "Asistente IA en la web", porque: "Responde preguntas frecuentes y capta contactos mientras el negocio está cerrado." }); score += 1; }
    if (!p.email && !p.form) { tags.push("Sin email ni formulario"); score += 1; }
    const quePasa = faltas.length
      ? `En la web de ${i.name} (${host}) no hemos encontrado ${faltas.join(" ni ")}: ${via}.${comp}`
      : p.chat
        ? `${i.name} ya tiene web con WhatsApp${BOOKABLE.has(i.category) ? " y reservas online" : ""} y chat.${comp}`
        : `${i.name} tiene web con WhatsApp${BOOKABLE.has(i.category) ? " y reservas online" : ""}, pero nadie atiende en la web fuera de horario.${comp}`;
    return { checked: true, tags, offers, score, potential: score >= 5 ? "alto" : score >= 3 ? "medio" : score >= 1 ? "bajo" : "ninguno", quePasa };
  }

  // Web encontrada sin análisis (visitas desactivadas) u otros estados.
  return { checked: true, tags, offers, score, potential: "ninguno", quePasa: host ? `Tiene web (${host}).${comp}` : `No se pudo completar la comprobación de su web.${comp}` };
}

export type { ScanCategory };
