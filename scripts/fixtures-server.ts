/** Servidor de webs ficticias para la demo (solo 127.0.0.1). */
import { createFixtureServer } from "@/fixtures/server";
import { log } from "@/server/log";

const port = Number(new URL(process.env.FIXTURE_SERVER_URL ?? "http://127.0.0.1:8898").port || 8898);
const s = createFixtureServer();
s.listen(port).then((p) => log("info", "fixtures.arranque", { port: p }));
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => s.close().then(() => process.exit(0)));
