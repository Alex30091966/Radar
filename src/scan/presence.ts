import { links, hasForm, visibleText, EMAIL_IN_TEXT } from "@/resolver/html";

/**
 * Presencia digital observable en el HTML de la web oficial. Solo se informa de lo que se ve
 * en las páginas revisadas: «no se encontró» no prueba que no exista en otra página.
 */
export interface Presence {
  whatsapp: boolean;
  booking: boolean;
  chat: boolean;
  form: boolean;
  email: string | null;
  evidence: { tipo: string; detalle: string; url: string }[];
}

const WHATSAPP_HREF = /^(https?:\/\/(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|web\.whatsapp\.com)\/|whatsapp:)/i;
const WHATSAPP_HTML = /(wa\.me\/\d|api\.whatsapp\.com\/send|whatsapp-button|joinchat|wa-widget|whatsapp_widget|click-to-chat)/i;

const BOOKING_HOSTS = /(covermanager|thefork|eltenedor|resengo|opentable|restoo|tableo|bookitit|booksy|treatwell|fresha|doctoralia|top-doctors|calendly|simplybook|setmore|reservio|bewe|koibox|salonized|appointfix|timify|reservaplus|flowww|clinic-cloud|gesden|mrbooking|booking\.com\/hotel|cloudbeds|mews\.com|avirato|zenchef|sevenrooms|quandoo|ticketmaster|eventbrite|glofox|mindbody|aimharder|virtuagym|trainingym|deporsite)/i;
const BOOKING_TEXT = /\b(reserva(r)? (online|en l[ií]nea|tu mesa|mesa|ahora|cita)|reservas online|pide (tu )?cita|pedir cita|cita (previa )?online|book (now|online|a table)|reservar habitaci[oó]n|reserva tu (clase|sesi[oó]n|plaza))\b/i;

const CHAT_HTML = /(tawk\.to|crisp\.chat|intercom(cdn)?\.|tidio|livechatinc|zopim|zendesk\.com\/embeddable|smartsupp|hubspot.*conversations|jivosite|chatra|olark|drift\.com|landbot|manychat|botpress|chatbase|userlike|freshchat|purechat)/i;

export function detectPresence(pages: { url: string; html: string }[]): Presence {
  const p: Presence = { whatsapp: false, booking: false, chat: false, form: false, email: null, evidence: [] };
  for (const { url, html } of pages) {
    const ls = links(html, url);
    const wa = ls.find((l) => WHATSAPP_HREF.test(l.href));
    if (!p.whatsapp && (wa || WHATSAPP_HTML.test(html))) {
      p.whatsapp = true;
      p.evidence.push({ tipo: "whatsapp", detalle: wa ? `Enlace a WhatsApp: ${wa.href.slice(0, 80)}` : "Botón o widget de WhatsApp en el código de la página", url });
    }
    const bookLink = ls.find((l) => BOOKING_HOSTS.test(l.href));
    const bookTextLink = ls.find((l) => BOOKING_TEXT.test(l.text));
    if (!p.booking && (bookLink || BOOKING_HOSTS.test(html) || bookTextLink)) {
      p.booking = true;
      p.evidence.push({ tipo: "reservas", detalle: bookLink ? `Sistema de reservas/citas: ${new URL(bookLink.href).host}` : bookTextLink ? `Enlace «${bookTextLink.text.slice(0, 60)}»` : "Sistema de reservas o citas en el código de la página", url });
    }
    if (!p.chat && CHAT_HTML.test(html)) {
      p.chat = true;
      p.evidence.push({ tipo: "chat", detalle: "Chat en la web (widget de mensajería)", url });
    }
    if (!p.form && hasForm(html)) {
      p.form = true;
      p.evidence.push({ tipo: "formulario", detalle: "Formulario de contacto", url });
    }
    if (!p.email) {
      const mail = ls.find((l) => l.href.toLowerCase().startsWith("mailto:"));
      const fromText = visibleText(html).match(EMAIL_IN_TEXT)?.[0];
      const e = (mail ? decodeURIComponent(mail.href.slice(7).split("?")[0]) : fromText)?.trim().toLowerCase();
      if (e && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) && e.length < 120) {
        p.email = e;
        p.evidence.push({ tipo: "correo", detalle: `Correo publicado: ${e}`, url });
      }
    }
  }
  return p;
}
