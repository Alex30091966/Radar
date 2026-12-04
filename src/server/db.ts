import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getConfig } from "./config";

export type DB = Database.Database;

const MIGRATIONS_DIR = path.resolve(process.cwd(), "db", "migrations");

let instance: DB | null = null;

export function nowIso(): string {
  return new Date().toISOString();
}

export function migrate(db: DB) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const applied = new Set(
    (db.prepare("SELECT name FROM schema_migrations").all() as { name: string }[]).map((r) => r.name),
  );
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(f, nowIso());
    })();
  }
}

export function openDb(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

/** Conexión compartida del proceso (app web o worker). */
export function getDb(): DB {
  if (instance) return instance;
  const c = getConfig();
  instance = openDb(path.join(c.dataDir, "radar.db"));
  return instance;
}

/** Solo para pruebas: usa una base aislada. */
export function setDbForTests(db: DB | null) {
  instance = db;
}
