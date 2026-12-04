/**
 * Extracción determinista y acotada de HTML (sin ejecutar nada). El contenido es
 * hostil: solo se leen textos y atributos concretos, y se recortan.
 */
export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) % 0x110000));
}

export function visibleText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function pageTitle(html: string): string {
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "";
  return visibleText(`${t} ${h1}`).slice(0, 300);
}

export interface Link {
  href: string;
  text: string;
}

export function links(html: string, base: string): Link[] {
  const out: Link[] = [];
  const re = /<a\b[^>]*?href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 500) {
    const raw = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "").trim();
    const text = visibleText(m[5]).slice(0, 120);
    if (/^(tel|mailto):/i.test(raw)) {
      out.push({ href: raw, text });
      continue;
    }
    try {
      out.push({ href: new URL(raw, base).toString(), text });
    } catch {
      /* enlace no válido: se ignora */
    }
  }
  return out;
}

export function hasForm(html: string): boolean {
  return /<form\b/i.test(html) && /<(textarea|input[^>]+type\s*=\s*["']?email)/i.test(html);
}

export const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}/g;
export const PHONE_IN_TEXT = /(?:\+34[\s.-]?)?[6789]\d{2}[\s.-]?\d{3}[\s.-]?\d{3}|(?:\+34[\s.-]?)?[6789]\d{2}[\s.-]?\d{2}[\s.-]?\d{2}[\s.-]?\d{2}/g;
