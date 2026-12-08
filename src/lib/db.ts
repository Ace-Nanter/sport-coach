import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyMigrations } from "@/lib/migrate";
import { importHistory } from "@/lib/import";
import { seedWorkouts } from "@/lib/seed";
import { maybeArchiveUploadsIfStale, maybeBackupIfStale } from "@/lib/backup";
import { resolveUploadsPath } from "@/lib/captures";
import bundled from "../../data/coach-history.example.json";
import type { CoachHistory } from "@/lib/history";

/**
 * Single SQLite connection for the whole app. The database lives at
 * COACH_DB_PATH (default /data/sport-coach.db in the container); in
 * development, when /data is not usable, the path falls back to the
 * system tmp directory. On first open the migrations apply and an empty
 * database is seeded from the bundled coach history + workout catalogue.
 */

export const DEFAULT_DB_PATH = "/data/sport-coach.db";
export const DEV_FALLBACK_PATH = "sport-coach-dev.db";

/** Database location: COACH_DB_PATH, else /data/sport-coach.db (dev: tmp). */
export function resolveDbPath(): string {
  const configured = process.env.COACH_DB_PATH?.trim();
  if (configured) return configured;

  const dir = path.dirname(DEFAULT_DB_PATH);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return DEFAULT_DB_PATH;
  } catch (error) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        `COACH_DB_PATH is not set and ${DEFAULT_DB_PATH} is not usable — ` +
          "refusing to start with a silent fallback in production",
        { cause: error },
      );
    }
    return path.join(os.tmpdir(), DEV_FALLBACK_PATH);
  }
}

function bootstrapSeed(db: Database.Database): void {
  const seeded = db.prepare("SELECT 1 FROM sync_event WHERE kind = 'seed' LIMIT 1").get();
  if (seeded) return;
  importHistory(db, bundled as unknown as CoachHistory, {
    eventKind: "seed",
    source: "bundled",
  });
  seedWorkouts(db);
}

function openAndBootstrap(dbPath: string): Database.Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  applyMigrations(db);
  bootstrapSeed(db);
  try {
    maybeBackupIfStale(db, dbPath);
  } catch (error) {
    console.error("coach-db: startup snapshot failed", error);
  }
  // Independent try/catch: a tar failure must never mask or replace the
  // database snapshot above, and an absent/empty volume is a clean no-op.
  try {
    maybeArchiveUploadsIfStale(resolveUploadsPath(), dbPath);
  } catch (error) {
    console.error("coach-db: startup uploads archive failed", error);
  }
  return db;
}

interface CoachDbStore {
  connections: Map<string, Database.Database>;
}

// The standalone build gives each route its own module instance; keeping the
// connection registry on globalThis guarantees one handle per database file
// for the whole process.
const store = ((globalThis as Record<string, unknown>).__coachDbStore as CoachDbStore | undefined) ??
  { connections: new Map<string, Database.Database>() };
(globalThis as Record<string, unknown>).__coachDbStore = store;

/** The singleton connection (migrated + seeded). */
export function getDb(): Database.Database {
  const dbPath = resolveDbPath();
  const existing = store.connections.get(dbPath);
  if (existing) return existing;
  const db = openAndBootstrap(dbPath);
  store.connections.set(dbPath, db);
  return db;
}

/** Close every cached connection (tests). */
export function closeCoachDb(): void {
  for (const db of store.connections.values()) db.close();
  store.connections.clear();
}
