import { describe, expect, it } from "vitest";
import { checkPostalCode } from "@/domain/postalCode";
import { isRoleEmail, nameKey, normalizeEmail, normalizePhone, postalCodeFromAddress } from "@/domain/normalize";
import { classifyUrl } from "@/resolver/classifyUrl";
import { isPublicIp } from "@/net/ipPolicy";
import { checkExternalUrl } from "@/net/urlPolicy";
import { neutralizeCell, parseCsv, toCsv } from "@/importer/csv";
import { classifyCookie, classifyRequest } from "@/audit/trackers";
import { computePriority } from "@/domain/priority";

describe("código postal", () => {
  it("distingue formato incorrecto de ámbito no confirmado y conserva ceros", () => {
    expect(checkPostalCode("2801")).toMatchObject({ ok: false, kind: "formato" });
    expect(checkPostalCode("28O12")).toMatchObject({ ok: false, kind: "formato" });
    expect(checkPostalCode("99012")).toMatchObject({ ok: false, kind: "ambito" });
    expect(checkPostalCode("00123")).toMatchObject({ ok: false, kind: "ambito" });
    expect(checkPostalCode("08001")).toMatchObject({ ok: true, value: "08001" });
  });
  it("extrae el CP de una dirección", () => {
    expect(postalCodeFromAddress("Calle X 3, 28012 Madrid")).toBe("28012");
    expect(postalCodeFromAddress("Calle X 3, Madrid")).toBeNull();
  });
});

describe("normalización", () => {
  it("teléfonos españoles", () => {
    expect(normalizePhone("910 000 101")).toBe("+34910000101");
    expect(normalizePhone("+34 910-000-101")).toBe("+34910000101");
    expect(normalizePhone("0034910000101")).toBe("+34910000101");
    expect(normalizePhone("12345")).toBeNull();
  });
  it("correos de empresa frente a personales", () => {
    expect(normalizeEmail("mailto:Info@Ejemplo.es?subject=x")).toBe("info@ejemplo.es");
    expect(isRoleEmail("info@ejemplo.es")).toBe(true);
    expect(isRoleEmail("reservas@ejemplo.es")).toBe(true);
    expect(isRoleEmail("lucia.perez@ejemplo.es")).toBe(false);
  });
  it("clave de nombre", () => {
    expect(nameKey("Peluquería  Sol, S.L.")).toBe(nameKey("peluqueria sol"));
  });
});

describe("clasificación de enlaces de la fuente", () => {
  it("directorios, redes y agregadores no son web oficial", () => {
    expect(classifyUrl("https://www.instagram.com/x/")).toBe("red_social");
    expect(classifyUrl("https://linktr.ee/x")).toBe("agregador");
    expect(classifyUrl("https://www.paginasamarillas.es/f/x")).toBe("directorio");
    expect(classifyUrl("https://maps.app.goo.gl/abc")).toBe("directorio");
    expect(classifyUrl("https://peluqueria-x.es/")).toBe("web");
  });
});

describe("política de red", () => {
  it("bloquea direcciones privadas, reservadas y de metadatos (IPv4 e IPv6)", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "64:ff9b::a00:1", "2001:db8::1"]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
    for (const ip of ["8.8.8.8", "151.101.1.1", "2a00:1450:4003:80e::200e"]) expect(isPublicIp(ip), ip).toBe(true);
  });
  it("rechaza credenciales, esquemas, puertos, IP literales y nombres internos", () => {
    const bad = [
      "ftp://x.es/", "javascript:alert(1)", "http://user:pw@x.es/", "http://x.es:8080/", "http://127.0.0.1/", "http://2130706433/",
      "http://[::1]/", "http://localhost/", "http://metadata.google.internal/", "http://servidor/", "http://a.local/", "http://x.radar.test/",
    ];
    for (const u of bad) expect(checkExternalUrl(u, "real").ok, u).toBe(false);
    expect(checkExternalUrl("https://www.ejemplo.es/contacto", "real").ok).toBe(true);
    expect(checkExternalUrl("http://aurora.radar.test/", "fixtures").ok).toBe(true);
    expect(checkExternalUrl("http://127.0.0.1:8897/", "fixtures").ok).toBe(false);
  });
});

describe("CSV", () => {
  it("lee comillas, saltos de línea y separador ;", () => {
    const rows = parseCsv('a;b\n"x;1";"línea\nnueva"\n', { maxRows: 10 });
    expect(rows).toEqual([["a", "b"], ["x;1", "línea\nnueva"]]);
  });
  it("limita filas", () => {
    expect(() => parseCsv("a\n1\n2\n3\n", { maxRows: 2 })).toThrow(/máximo/);
  });
  it("neutraliza fórmulas y escapa comillas (caso 16)", () => {
    expect(neutralizeCell('=HYPERLINK("http://x","clic")')).toBe(`'=HYPERLINK("http://x","clic")`);
    expect(neutralizeCell("+34 910")).toBe("'+34 910");
    expect(neutralizeCell("@SUM(A1)")).toBe("'@SUM(A1)");
    const out = toCsv([["=1+1", 'di "hola"', "a;b\nc"]]);
    expect(out).toContain(`"'=1+1";"di ""hola""";"a;b\nc"`);
  });
});

describe("reglas de rastreadores", () => {
  it("cookie funcional no es seguimiento (caso 10) y una desconocida queda por verificar (caso 11)", () => {
    expect(classifyCookie("sesion").purpose).toBe("tecnica");
    expect(classifyCookie("consentimiento_cookies").purpose).toBe("tecnica");
    expect(classifyCookie("_ga").purpose).toBe("analitica");
    expect(classifyCookie("_fbp").purpose).toBe("publicidad");
    expect(classifyCookie("zz_pref_x").purpose).toBe("por_verificar");
  });
  it("solicitudes", () => {
    expect(classifyRequest("https://www.google-analytics.com/g/collect?x=1").purpose).toBe("analitica");
    expect(classifyRequest("https://connect.facebook.net/en_US/fbevents.js").purpose).toBe("publicidad");
    expect(classifyRequest("https://cdn.ejemplo.es/app.js").purpose).toBe("por_verificar");
  });
});

describe("prioridad", () => {
  it("un proveedor caído no cuenta como hallazgo", () => {
    expect(computePriority({ webStatus: "incompleta", hasConfirmedContact: true, reproducibleFindings: 0 }).level).toBe("baja");
    expect(computePriority({ webStatus: "sin_web", hasConfirmedContact: true, reproducibleFindings: 0 }).level).toBe("alta");
    expect(computePriority({ webStatus: "encontrada", hasConfirmedContact: true, reproducibleFindings: 2 }).level).toBe("alta");
  });
});
