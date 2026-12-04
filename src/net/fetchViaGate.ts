import { ProxyAgent, fetch as undiciFetch } from "undici";
import { checkExternalUrl, type UrlPolicyMode } from "./urlPolicy";

/**
 * Descarga acotada de una página pública a través de la pasarela de salida.
 * Sigue redirecciones a mano (cada salto se revalida), limita bytes y tiempo,
 * respeta 429/Retry-After con un único reintento y nunca desactiva TLS.
 */
export interface GateFetchResult {
  ok: boolean;
  status: number | null;
  finalUrl: string;
  body: string;
  error?: string;
  redirects: string[];
  blocked?: boolean;
}

export interface GateFetchOptions {
  gateUrl: string;
  mode: UrlPolicyMode;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
}

const agents = new Map<string, ProxyAgent>();
function agentFor(gateUrl: string) {
  let a = agents.get(gateUrl);
  if (!a) {
    a = new ProxyAgent({ uri: gateUrl });
    agents.set(gateUrl, a);
  }
  return a;
}

export async function fetchViaGate(rawUrl: string, o: GateFetchOptions): Promise<GateFetchResult> {
  const maxBytes = o.maxBytes ?? 2_000_000;
  const maxRedirects = o.maxRedirects ?? 5;
  const redirects: string[] = [];
  let current = rawUrl;
  let retried429 = false;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = checkExternalUrl(current, o.mode);
    if (!check.ok) return { ok: false, status: null, finalUrl: current, body: "", error: check.reason, redirects, blocked: true };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 10_000);
    try {
      const res = await undiciFetch(check.url.toString(), {
        dispatcher: agentFor(o.gateUrl),
        redirect: "manual",
        signal: ctrl.signal,
        headers: { "accept-language": "es-ES,es;q=0.9", "user-agent": "RadarAuditoria/0.1 (+revision manual)" },
      });
      if (res.headers.get("x-radar-gate") === "bloqueado") {
        return { ok: false, status: res.status, finalUrl: current, body: "", error: "Bloqueado por la pasarela de red", redirects, blocked: true };
      }
      if (res.status === 429 && !retried429) {
        retried429 = true;
        const wait = Math.min(Number(res.headers.get("retry-after")) || 2, 10) * 1000;
        await res.body?.cancel();
        await new Promise((r) => setTimeout(r, wait));
        hop--;
        continue;
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        await res.body?.cancel();
        current = new URL(res.headers.get("location")!, current).toString();
        redirects.push(current);
        continue;
      }
      const body = await readLimited(res.body as ReadableStream<Uint8Array> | null, maxBytes);
      return { ok: res.status >= 200 && res.status < 300, status: res.status, finalUrl: current, body, redirects };
    } catch (err) {
      const msg = err instanceof Error && err.name === "AbortError" ? "Tiempo de espera agotado" : "Error de conexión";
      return { ok: false, status: null, finalUrl: current, body: "", error: msg, redirects };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, status: null, finalUrl: current, body: "", error: "Demasiadas redirecciones", redirects };
}

async function readLimited(stream: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<string> {
  if (!stream) return "";
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
