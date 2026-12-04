import type { FindingCategory, FindingStatus } from "@/domain/labels";

/**
 * Catálogo versionado de reglas de observación. Cada hallazgo guarda el
 * identificador y la versión de la regla que lo generó. Las reglas describen
 * OBSERVACIONES; la valoración jurídica queda para revisión humana.
 */
export const RULES_VERSION = "2026.12.0";

export interface Rule {
  id: string;
  version: string;
  category: FindingCategory;
  title: string;
  defaultStatus: FindingStatus;
  explanation: string;
  limitations: string;
  refs: string[];
}

/** Referencias oficiales (fecha de consulta: 2026-12-04). */
export const REFERENCES: Record<string, { label: string; url: string; consulted: string }> = {
  aepd_cookies: {
    label: "AEPD — Guía sobre el uso de las cookies (versión vigente, actualizada para las directrices del CEPD)",
    url: "https://www.aepd.es/prensa-y-comunicacion/notas-de-prensa/aepd-actualiza-guia-cookies-para-adaptarla-a-nuevas-directrices-cepd",
    consulted: "2026-12-04",
  },
  rgpd_13: {
    label: "Reglamento (UE) 2016/679 (RGPD), artículo 13 — Información que deberá facilitarse cuando los datos se obtengan del interesado",
    url: "https://eur-lex.europa.eu/legal-content/ES/TXT/?uri=CELEX:32016R0679",
    consulted: "2026-12-04",
  },
  lssi: {
    label: "Ley 34/2002 (LSSI), texto consolidado — art. 10 (información general del prestador) y art. 22.2 (almacenamiento y acceso en equipos terminales)",
    url: "https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758",
    consulted: "2026-12-04",
  },
};

const r = (x: Omit<Rule, "version">): Rule => ({ version: RULES_VERSION, ...x });

export const RULES = {
  COOKIE_ANTES: r({
    id: "COOKIE-001",
    category: "cookies",
    title: "Actividad de posible analítica o publicidad antes de la elección",
    defaultStatus: "posible_incidencia",
    explanation:
      "Al abrir la página como visitante nuevo, y antes de interactuar con el aviso de cookies, se observaron cookies o solicitudes que las reglas asocian a analítica o publicidad.",
    limitations:
      "La finalidad se atribuye por reglas de dominio y nombre. Una cookie o una petición a un tercero no prueba por sí sola un problema de consentimiento; requiere revisión humana.",
    refs: ["aepd_cookies", "lssi"],
  }),
  COOKIE_TRAS_RECHAZO: r({
    id: "COOKIE-002",
    category: "cookies",
    title: "Actividad de posible analítica o publicidad tras el rechazo",
    defaultStatus: "posible_incidencia",
    explanation: "Después de pulsar la opción de rechazo, se observaron nuevas cookies o solicitudes que las reglas asocian a analítica o publicidad.",
    limitations: "Solo se observa durante un tiempo acotado tras la elección y tras una recarga. La finalidad es atribuida, no comprobada.",
    refs: ["aepd_cookies", "lssi"],
  }),
  COOKIE_RECHAZO_SEGUNDA_CAPA: r({
    id: "COOKIE-003",
    category: "cookies",
    title: "«Aceptar» en la primera capa y «Rechazar» en una capa posterior",
    defaultStatus: "observado",
    explanation: "La opción de aceptar estaba visible en la primera capa del aviso; la de rechazar solo apareció tras abrir la configuración.",
    limitations: "La valoración de prominencia, contraste o accesibilidad queda para revisión manual.",
    refs: ["aepd_cookies"],
  }),
  COOKIE_SIN_RECHAZO: r({
    id: "COOKIE-004",
    category: "cookies",
    title: "No se localizó una opción inequívoca de rechazo",
    defaultStatus: "revision_manual",
    explanation: "Se mostró un aviso de cookies, pero no se identificó un botón de rechazo total ni en la primera capa ni en la configuración.",
    limitations: "La detección se basa en textos de botón habituales; un texto inusual puede no reconocerse.",
    refs: ["aepd_cookies"],
  }),
  COOKIE_RECHAZO_NO_PERSISTE: r({
    id: "COOKIE-005",
    category: "cookies",
    title: "El aviso vuelve a aparecer tras rechazar y recargar",
    defaultStatus: "observado",
    explanation: "Tras rechazar y recargar la página, el aviso de cookies volvió a mostrarse, lo que sugiere que la elección no se conservó.",
    limitations: "Puede deberse a una configuración deliberada del sitio; requiere revisión.",
    refs: ["aepd_cookies"],
  }),
  COOKIE_SIN_CAMBIO: r({
    id: "COOKIE-006",
    category: "cookies",
    title: "No se localizó un control visible para cambiar la elección",
    defaultStatus: "revision_manual",
    explanation: "Después de elegir, no se encontró un enlace o botón visible para reabrir el panel de cookies y modificar la elección.",
    limitations: "El control puede existir con un texto no reconocido o en una página no revisada.",
    refs: ["aepd_cookies"],
  }),
  COOKIE_IFRAME: r({
    id: "COOKIE-007",
    category: "cookies",
    title: "Aviso de cookies dentro de un iframe: prueba parcial",
    defaultStatus: "revision_manual",
    explanation: "El aviso de cookies parece estar en un iframe; no se interactuó con él para evitar pulsaciones ambiguas.",
    limitations: "Los escenarios de rechazo, aceptación y cambio quedan sin completar.",
    refs: ["aepd_cookies"],
  }),
  COOKIE_DESCONOCIDA: r({
    id: "COOKIE-008",
    category: "cookies",
    title: "Cookies con finalidad por verificar",
    defaultStatus: "revision_manual",
    explanation: "Se observaron cookies que las reglas no reconocen como técnicas, de analítica ni de publicidad.",
    limitations: "Pendiente de clasificación por un revisor. No implica un problema.",
    refs: ["aepd_cookies"],
  }),
  PRIV_NO_LOCALIZADA: r({
    id: "PRIV-001",
    category: "privacidad",
    title: "Política de privacidad no localizada en las páginas revisadas",
    defaultStatus: "observado",
    explanation: "No se encontró un enlace visible a la política de privacidad en las páginas revisadas mediante navegación normal.",
    limitations: "Solo se revisan portada y páginas enlazadas de contacto, privacidad, cookies y aviso legal.",
    refs: ["rgpd_13"],
  }),
  PRIV_FORM_SIN_AVISO: r({
    id: "PRIV-002",
    category: "privacidad",
    title: "Formulario sin aviso de privacidad localizado junto a él",
    defaultStatus: "observado",
    explanation: "Se encontró un formulario de contacto sin enlace ni texto sobre privacidad en el propio formulario o su contenedor.",
    limitations: "El aviso puede mostrarse en otro lugar de la página. No se rellenó ni envió el formulario.",
    refs: ["rgpd_13"],
  }),
  PRIV_PREMARCADA: r({
    id: "PRIV-003",
    category: "privacidad",
    title: "Casilla premarcada de comunicaciones comerciales",
    defaultStatus: "posible_incidencia",
    explanation: "Un formulario incluye una casilla marcada por defecto cuya etiqueta se refiere a publicidad o comunicaciones comerciales.",
    limitations: "Se detecta por el texto de la etiqueta. No se envió el formulario.",
    refs: ["rgpd_13"],
  }),
  PRIV_CONTENIDO: r({
    id: "PRIV-004",
    category: "privacidad",
    title: "Información de privacidad por revisar",
    defaultStatus: "revision_manual",
    explanation: "En la política de privacidad no se localizaron señales de alguno de estos elementos: responsable, finalidad o ejercicio de derechos.",
    limitations: "Búsqueda por palabras clave; el contenido puede estar redactado de otra forma o en un PDF/iframe no evaluado.",
    refs: ["rgpd_13"],
  }),
  LEGAL_NO_LOCALIZADO: r({
    id: "LEGAL-001",
    category: "aviso_legal",
    title: "Aviso legal no localizado en las páginas revisadas",
    defaultStatus: "observado",
    explanation: "No se encontró un enlace visible al aviso legal o información equivalente del titular.",
    limitations: "La información puede estar integrada en otra página no revisada.",
    refs: ["lssi"],
  }),
  LEGAL_TITULAR: r({
    id: "LEGAL-002",
    category: "aviso_legal",
    title: "Datos del titular no localizados en el aviso legal",
    defaultStatus: "revision_manual",
    explanation: "En la página de aviso legal no se localizaron señales de identificación del titular (NIF/CIF) o de medios de contacto.",
    limitations: "Búsqueda por patrones; requiere revisión humana.",
    refs: ["lssi"],
  }),
  FUNC_PORTADA: r({
    id: "FUNC-001",
    category: "funcionamiento",
    title: "Portada inaccesible",
    defaultStatus: "observado",
    explanation: "La portada no respondió correctamente en visitas acotadas con un reintento.",
    limitations: "Puede tratarse de una caída temporal; se distingue de un bloqueo por automatización cuando es posible.",
    refs: [],
  }),
  FUNC_CONTACTO: r({
    id: "FUNC-002",
    category: "funcionamiento",
    title: "El enlace principal de contacto falla",
    defaultStatus: "observado",
    explanation: "El enlace de contacto de la portada devolvió un error en la visita y en un reintento.",
    limitations: "Se comprueba con navegación normal y un único reintento para errores transitorios.",
    refs: [],
  }),
  FUNC_ENLACE_LEGAL: r({
    id: "FUNC-003",
    category: "funcionamiento",
    title: "Enlace a información legal que falla",
    defaultStatus: "observado",
    explanation: "Un enlace a privacidad, cookies o aviso legal devolvió un error de forma reproducible.",
    limitations: "Se comprueba con dos visitas acotadas.",
    refs: [],
  }),
  FUNC_DESBORDAMIENTO: r({
    id: "FUNC-004",
    category: "funcionamiento",
    title: "Desbordamiento horizontal de la página en móvil",
    defaultStatus: "observado",
    explanation: "En vista móvil, el ancho del documento supera el de la pantalla y obliga a desplazarse horizontalmente.",
    limitations: "Medido en una sola anchura de móvil. Los carruseles contenidos no cuentan.",
    refs: [],
  }),
  CONT_PROMO_VENCIDA: r({
    id: "CONT-001",
    category: "contenido",
    title: "Promoción destacada con fecha vencida",
    defaultStatus: "posible_incidencia",
    explanation: "Un texto destacado anuncia una promoción cuya fecha límite ya ha pasado.",
    limitations: "Se basa en el texto literal. Puede descartarse en la ficha si no aplica.",
    refs: [],
  }),
  FUNC_CERTIFICADO: r({
    id: "FUNC-005",
    category: "funcionamiento",
    title: "Error de certificado HTTPS",
    defaultStatus: "observado",
    explanation: "El navegador rechazó el certificado del sitio durante la visita normal. La validación TLS no se desactiva.",
    limitations: "Puede ser un problema temporal de renovación.",
    refs: [],
  }),
} satisfies Record<string, Rule>;

export type RuleKey = keyof typeof RULES;
