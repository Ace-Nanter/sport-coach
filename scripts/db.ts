/**
 * Database CLI — debug tooling for the SQLite storage.
 *
 *   npm run db:migrate [-- --db=path]   apply pending db/migrations/NNN_*.sql
 *   npm run db:seed     [-- --db=path]   migrate, then import the bundled
 *                                       coach history + workout catalogue
 *
 * The path comes from --db= or COACH_DB_PATH (default: /data/sport-coach.db,
 * which is the volume path inside the container).
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { applyMigrations } from "../src/lib/migrate";
import { importHistory } from "../src/lib/import";
import { seedWorkouts } from "../src/lib/seed";
import bundled from "../data/coach-history.example.json";
import type { CoachHistory } from "../src/lib/history";

function resolveDbPath(): string {
  const arg = process.argv.find((value) => value.startsWith("--db="));
  if (arg) return arg.slice("--db=".length);
  const env = process.env.COACH_DB_PATH?.trim();
  if (env) return env;
  console.error(
    "No database path: pass --db=<path> or set COACH_DB_PATH " +
      "(the container default is /data/sport-coach.db).",
  );
  process.exit(2);
}

function openDb(dbPath: string): Database.Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  return db;
}

function count(db: Database.Database, table: string): number {
  return (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
}

const TABLES = [
  "athlete",
  "program",
  "program_week",
  "program_step",
  "workout",
  "workout_step",
  "workout_segment",
  "planned_session",
  "session",
  "session_activity",
  "activity",
  "metric",
  "personal_record",
  "missed_session",
  "capture",
  "forecast",
  "sync_event",
] as const;

const command = process.argv[2] ?? "help";

if (command === "migrate") {
  const db = openDb(resolveDbPath());
  try {
    const outcome = applyMigrations(db);
    if (outcome.applied.length === 0) {
      console.log(`Nothing to do — schema_version ${outcome.current}.`);
    } else {
      for (const migration of outcome.applied) {
        console.log(`applied ${migration.file}`);
      }
      console.log(`schema_version is now ${outcome.current}.`);
    }
  } finally {
    db.close();
  }
} else if (command === "seed") {
  const db = openDb(resolveDbPath());
  try {
    const outcome = applyMigrations(db);
    for (const migration of outcome.applied) console.log(`applied ${migration.file}`);
    const imported = importHistory(db, bundled as unknown as CoachHistory, {
      eventKind: "seed",
      source: "cli",
    });
    const seeded = seedWorkouts(db);
    console.log(
      `imported ${imported.sessions} sessions, seeded ` +
        `${seeded.workouts} workouts / ${seeded.segments} segments / ` +
        `${seeded.planned} planned sessions.`,
    );
    for (const table of TABLES) {
      console.log(`${table.padEnd(20)} ${count(db, table)}`);
    }
  } finally {
    db.close();
  }
} else {
  console.log(
    "Usage:\n" +
      "  npm run db:migrate [-- --db=path]   apply pending migrations\n" +
      "  npm run db:seed     [-- --db=path]   migrate + import the bundled history\n",
  );
}
