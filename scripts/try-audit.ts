import { startStack } from "../tests/helpers/stack";
import { runAudit } from "@/audit/runner";
async function main() {
  const st = await startStack();
  for (const site of process.argv.slice(2)) {
    const r = await runAudit({ url: `http://${site}.radar.test/`, mode: "fixtures", gateUrl: st.gateUrl, evidenceDir: st.tmp + "/" + site, allowNoSandbox: true, isCancelled: () => false,
      limits: { navTimeoutMs: 8000, observeMs: 600, maxPages: 5, maxRequests: 200, maxBytes: 5e6, jobTimeoutMs: 90000 } });
    console.log("=== " + site, r.status, JSON.stringify(r.observations.banner), r.observations.https);
    console.log(r.pages.map(p => `${p.kind}:${p.status}:${p.note}`).join(" | "));
    console.log(r.scenarios.map(s => `${s.id}:${s.status}:${s.notes.join(";")}`).join("\n"));
    console.log("FINDINGS:", r.findings.map(f => `${f.rule.id} ${f.title ?? f.rule.title}`).join("\n  "));
    console.log("blocked", JSON.stringify(r.observations.blocked), "transient", r.observations.transient, "lim", r.limitations, "ev", r.evidence.length);
  }
  console.log("internal hits", st.internalHits);
  await st.stop();
}
main();
