import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyMigrations, migrationsDir } from "@/lib/migrate";

let tmpDir: string;
let db: Database.Database;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-migrate-test-"));
  db = new Database(path.join(tmpDir, "test.db"));
});

afterEach(() => {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const EXPECTED_TABLES = [
  "activity",
  "athlete",
  "capture",
  "forecast",
  "metric",
  "missed_session",
  "personal_record",
  "planned_session",
  "program",
  "program_step",
  "program_week",
  "session",
  "session_activity",
  "sync_event",
  "workout",
  "workout_segment",
  "workout_step",
].sort();

function tableNames(database: Database.Database): string[] {
  return (
    database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((row) => row.name);
}

describe("applyMigrations", () => {
  it("applies 001_init on a fresh database and stamps user_version", () => {
    const outcome = applyMigrations(db);
    expect(outcome.applied.map((m) => m.version)).toEqual([1]);
    expect(outcome.current).toBe(1);
    expect(db.pragma("user_version", { simple: true })).toBe(1);
  });

  it("creates the full entity schema with the required indexes", () => {
    applyMigrations(db);
    expect(tableNames(db)).toEqual(EXPECTED_TABLES);

    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(indexes).toContain("idx_capture_taken_on");

    // The required fast lookups are UNIQUE-backed (implicit indexes):
    // session.date, planned_session.date, metric(session_id,key),
    // forecast.horizon_start.
    for (const table of ["session", "planned_session", "metric", "forecast"]) {
      const info = db.pragma(`index_list(${table})`) as { name: string; unique: number; origin: string }[];
      expect(
        info.some((idx) => idx.unique === 1 && idx.origin === "u"),
        `${table} must carry a UNIQUE constraint index`,
      ).toBe(true);
    }
  });

  it("is a no-op when every migration is already applied", () => {
    applyMigrations(db);
    const second = applyMigrations(db);
    expect(second.applied).toEqual([]);
    expect(second.current).toBe(1);
  });

  it("refuses to apply migrations with a version gap", () => {
    const dir = path.join(tmpDir, "migrations");
    fs.mkdirSync(dir);
    const real = fs.readdirSync(migrationsDir()).filter((f) => f.endsWith(".sql"));
    for (const file of real) {
      fs.copyFileSync(path.join(migrationsDir(), file), path.join(dir, file));
    }
    fs.writeFileSync(path.join(dir, "003_gap.sql"), "SELECT 1;", "utf8");

    expect(() => applyMigrations(db, dir)).toThrow(/gap|002/i);
    // The first migration committed before the gap is detected stays applied.
    expect(db.pragma("user_version", { simple: true })).toBe(1);
  });

  it("refuses duplicate version numbers", () => {
    const dir = path.join(tmpDir, "migrations");
    fs.mkdirSync(dir);
    fs.copyFileSync(
      path.join(migrationsDir(), "001_init.sql"),
      path.join(dir, "001_init.sql"),
    );
    fs.writeFileSync(path.join(dir, "001_again.sql"), "SELECT 1;", "utf8");
    expect(() => applyMigrations(db, dir)).toThrow(/duplicate/i);
    expect(db.pragma("user_version", { simple: true })).toBe(0);
  });

  it("fails loudly when the migrations directory is missing", () => {
    expect(() => applyMigrations(db, path.join(tmpDir, "nowhere"))).toThrow();
  });
});

describe("migrationsDir", () => {
  it("defaults to db/migrations under the working directory and honours the env override", () => {
    const original = process.env.COACH_MIGRATIONS_DIR;
    delete process.env.COACH_MIGRATIONS_DIR;
    const def = migrationsDir();
    expect(def).toBe(path.join(process.cwd(), "db", "migrations"));
    expect(fs.existsSync(path.join(def, "001_init.sql"))).toBe(true);

    const override = path.join(tmpDir, "custom");
    process.env.COACH_MIGRATIONS_DIR = override;
    expect(migrationsDir()).toBe(override);
    process.env.COACH_MIGRATIONS_DIR = original;
  });
});
