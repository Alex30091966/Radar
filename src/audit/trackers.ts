/**
 * Reglas conservadoras y versionadas para reconocer proveedores y cookies de
 * analítica o publicidad. Lo que no encaja queda como «Finalidad por verificar».
 * Una coincidencia indica una finalidad ATRIBUIDA, no un problema por sí sola.
 */
export const TRACKER_RULES_VERSION = "2026.12.0";

export type Purpose = "analitica" | "publicidad" | "tecnica" | "por_verificar";

export const PURPOSE_LABEL: Record<Purpose, string> = {
  analitica: "Posible analítica",
  publicidad: "Posible publicidad",
  tecnica: "Técnica o funcional",
  por_verificar: "Finalidad por verificar",
};

interface DomainRule {
  domain: string;
  path?: RegExp;
  purpose: Exclude<Purpose, "por_verificar" | "tecnica">;
  vendor: string;
}

export const DOMAIN_RULES: DomainRule[] = [
  { domain: "google-analytics.com", purpose: "analitica", vendor: "Google Analytics" },
  { domain: "analytics.google.com", purpose: "analitica", vendor: "Google Analytics" },
  { domain: "googletagmanager.com", path: /\/(gtag\/js|collect)/, purpose: "analitica", vendor: "Google Tag (gtag)" },
  { domain: "doubleclick.net", purpose: "publicidad", vendor: "Google Ads / DoubleClick" },
  { domain: "googleadservices.com", purpose: "publicidad", vendor: "Google Ads" },
  { domain: "googlesyndication.com", purpose: "publicidad", vendor: "Google AdSense" },
  { domain: "connect.facebook.net", purpose: "publicidad", vendor: "Meta Pixel" },
  { domain: "facebook.com", path: /^\/tr\/?/, purpose: "publicidad", vendor: "Meta Pixel" },
  { domain: "analytics.tiktok.com", purpose: "publicidad", vendor: "TikTok Pixel" },
  { domain: "bat.bing.com", purpose: "publicidad", vendor: "Microsoft Ads" },
  { domain: "hotjar.com", purpose: "analitica", vendor: "Hotjar" },
  { domain: "clarity.ms", purpose: "analitica", vendor: "Microsoft Clarity" },
  { domain: "plausible.io", purpose: "analitica", vendor: "Plausible" },
  { domain: "mc.yandex.ru", purpose: "analitica", vendor: "Yandex Metrica" },
  { domain: "criteo.com", purpose: "publicidad", vendor: "Criteo" },
  { domain: "criteo.net", purpose: "publicidad", vendor: "Criteo" },
  { domain: "taboola.com", purpose: "publicidad", vendor: "Taboola" },
  { domain: "outbrain.com", purpose: "publicidad", vendor: "Outbrain" },
  // Dominios simulados de la demo (fixtures).
  { domain: "analytics.radar.test", purpose: "analitica", vendor: "Analítica simulada (demo)" },
  { domain: "ads.radar.test", purpose: "publicidad", vendor: "Publicidad simulada (demo)" },
];

const COOKIE_RULES: { re: RegExp; purpose: Purpose; vendor: string }[] = [
  { re: /^_ga($|_)/, purpose: "analitica", vendor: "Google Analytics" },
  { re: /^_gid$/, purpose: "analitica", vendor: "Google Analytics" },
  { re: /^_gat/, purpose: "analitica", vendor: "Google Analytics" },
  { re: /^__utm[abcz]$/, purpose: "analitica", vendor: "Google Analytics (clásico)" },
  { re: /^_hj/, purpose: "analitica", vendor: "Hotjar" },
  { re: /^_cl(ck|sk)$/, purpose: "analitica", vendor: "Microsoft Clarity" },
  { re: /^_pk_(id|ses)/, purpose: "analitica", vendor: "Matomo" },
  { re: /^_fbp$|^fr$/, purpose: "publicidad", vendor: "Meta" },
  { re: /^_gcl_/, purpose: "publicidad", vendor: "Google Ads" },
  { re: /^(IDE|DSID|test_cookie)$/, purpose: "publicidad", vendor: "DoubleClick" },
  { re: /^_tt_enable_cookie$|^_ttp$/, purpose: "publicidad", vendor: "TikTok" },
  { re: /^_uetsid$|^_uetvid$/, purpose: "publicidad", vendor: "Microsoft Ads" },
  { re: /^demo_analitica/, purpose: "analitica", vendor: "Analítica simulada (demo)" },
  {
    re: /^(PHPSESSID|JSESSIONID|ASP\.NET_SessionId|sesion|session|sessionid|sid|csrftoken|XSRF-TOKEN|wordpress_test_cookie|wp-settings.*|woocommerce_.*|wp_woocommerce_session_.*|carrito|cart|idioma|lang|cookie_?consent.*|cookieconsent_status|cookies_(aceptadas|rechazadas|preferencias)|consentimiento_cookies|cmplz_.*|CookieConsent|OptanonConsent|OptanonAlertBoxClosed|euconsent(-v2)?|__cf_bm|cf_clearance)$/i,
    purpose: "tecnica",
    vendor: "Técnica",
  },
];

export function classifyRequest(url: string): { purpose: Purpose; vendor: string | null } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { purpose: "por_verificar", vendor: null };
  }
  const host = u.hostname.toLowerCase();
  for (const r of DOMAIN_RULES) {
    if ((host === r.domain || host.endsWith(`.${r.domain}`)) && (!r.path || r.path.test(u.pathname))) return { purpose: r.purpose, vendor: r.vendor };
  }
  return { purpose: "por_verificar", vendor: null };
}

export function classifyCookie(name: string): { purpose: Purpose; vendor: string | null } {
  for (const r of COOKIE_RULES) if (r.re.test(name)) return { purpose: r.purpose, vendor: r.vendor };
  return { purpose: "por_verificar", vendor: null };
}
