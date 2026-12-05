import type { DB } from "@/server/db";
import { categoryLabel, SCAN_CATEGORIES } from "./categories";
import { diagnose, type Diagnosis } from "./diagnosis";
import { getScan } from "./scanJob";

interface Row {
  id: number; name: string; category: string | null; address: string | null; locality: string | null; postal_code: string | null;
  lat: number | null; lon: number | null; phone_raw: string | null; source_url: string | null; source_tags: string | null;
  web_status: string | null; official_url: string | null; web_reason: string | null;
  p_whatsapp: number | null; p_booking: number | null; p_chat: number | null; p_form: number | null; p_email: string | null; p_evidence: string | null;
  email: string | null;
}

const safeHttp = (u: string | null) => {
  if (!u) return null;
  try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:" ? x.toString() : null; } catch { return null; }
};

function socialsOf(tags: string | null): string[] {
  if (!tags) return [];
  try {
    const t = JSON.parse(tags) as Record<string, unknown>;
    const list = Array.isArray(t.socials) ? t.socials.filter((x): x is string => typeof x === "string") : [];
    for (const k of ["contact:instagram", "contact:facebook"]) if (typeof t[k] === "string") list.push(String(t[k]).startsWith("http") ? String(t[k]) : `https://${k.split(":")[1]}.com/${t[k]}`);
    return list;
  } catch {
    return [];
  }
}

export function scanView(db: DB, id: number) {
  const scan = getScan(db, id);
  if (!scan) return null;
  const rows = db
    .prepare(
      `SELECT b.id, b.name, b.category, b.address, b.locality, b.postal_code, b.lat, b.lon, b.phone_raw, b.source_url, b.source_tags,
              w.status AS web_status, w.official_url, w.reason AS web_reason,
              p.whatsapp AS p_whatsapp, p.booking AS p_booking, p.chat AS p_chat, p.form AS p_form, p.email AS p_email, p.evidence AS p_evidence,
              (SELECT value_raw FROM contacts c WHERE c.business_id = b.id AND c.kind = 'correo' AND c.deleted_at IS NULL ORDER BY c.id LIMIT 1) AS email
       FROM scan_businesses sb JOIN businesses b ON b.id = sb.business_id
       LEFT JOIN web_resolutions w ON w.business_id = b.id
       LEFT JOIN web_presence p ON p.business_id = b.id
       WHERE sb.scan_id = ? ORDER BY b.name COLLATE NOCASE`,
    )
    .all(id) as Row[];

  const perCat = new Map<string, number>();
  for (const r of rows) perCat.set(r.category ?? "otros", (perCat.get(r.category ?? "otros") ?? 0) + 1);
  const municipality = scan.place_name ?? scan.query;

  const businesses = rows.map((r) => {
    const cat = r.category ?? "otros";
    const presence = r.p_whatsapp === null ? null : { whatsapp: !!r.p_whatsapp, booking: !!r.p_booking, chat: !!r.p_chat, form: !!r.p_form, email: r.p_email };
    const d: Diagnosis = diagnose({
      name: r.name, category: cat, municipality, competitors: (perCat.get(cat) ?? 1) - 1,
      webStatus: r.web_status, webUrl: r.official_url, presence, hasPhone: !!r.phone_raw, socials: socialsOf(r.source_tags),
    });
    const email = r.email ?? r.p_email;
    return {
      id: r.id, name: r.name, category: cat, categoryLabel: categoryLabel(cat),
      address: [r.address, r.postal_code, r.locality].filter(Boolean).join(", "),
      lat: r.lat, lon: r.lon,
      phone: r.phone_raw, email: email && /^[^\s@<>"']+@[^\s@<>"']+$/.test(email) ? email : null,
      web: r.web_status === "encontrada" || r.web_status === "inaccesible" ? safeHttp(r.official_url) : null,
      webStatus: r.web_status, webReason: r.web_reason,
      evidence: r.p_evidence ? (JSON.parse(r.p_evidence) as { tipo: string; detalle: string; url: string }[]) : [],
      ...d,
    };
  });

  const order = { alto: 0, medio: 1, bajo: 2, ninguno: 3 } as const;
  businesses.sort((a, b) => order[a.potential] - order[b.potential] || b.score - a.score || a.name.localeCompare(b.name, "es"));
  const needing = businesses.filter((b) => b.potential !== "ninguno");
  const checked = businesses.filter((b) => b.checked).length;
  const categories = SCAN_CATEGORIES.map((c) => ({
    id: c.id, label: c.label,
    total: businesses.filter((b) => b.category === c.id).length,
    needing: needing.filter((b) => b.category === c.id).length,
  })).filter((c) => c.total > 0);

  // Si ya están comprobados todos, el escaneo está terminado aunque quede algún trabajo antiguo colgado.
  if (scan.status === "en_curso" && businesses.length > 0 && checked === businesses.length) {
    const active = db.prepare("SELECT 1 FROM jobs WHERE kind = 'search' AND json_extract(payload, '$.scanId') = ? AND status IN ('en_cola','en_curso')").get(id);
    if (!active) {
      db.prepare("UPDATE scans SET status = 'completado', finished_at = ? WHERE id = ? AND status = 'en_curso'").run(new Date().toISOString(), id);
      scan.status = "completado";
    }
  }

  const tracked = (db.prepare("SELECT COUNT(*) AS n FROM businesses WHERE source_id = 'osm'").get() as { n: number }).n;
  return {
    scan: { ...scan, bbox: scan.bbox ? (JSON.parse(scan.bbox) as number[]) : null },
    municipality,
    total: businesses.length,
    checked,
    progress: businesses.length ? Math.round((checked / businesses.length) * 100) : scan.status === "completado" ? 100 : 0,
    needing: needing.length,
    withWeb: businesses.filter((b) => b.webStatus === "encontrada").length,
    withoutWeb: businesses.filter((b) => b.webStatus === "sin_web").length,
    categories,
    businesses,
    tracked,
  };
}

export type ScanView = NonNullable<ReturnType<typeof scanView>>;

export function listRecentScans(db: DB, limit = 8) {
  return db.prepare("SELECT id, query, place_name, status, created_at FROM scans ORDER BY id DESC LIMIT ?").all(limit) as { id: number; query: string; place_name: string | null; status: string; created_at: string }[];
}
