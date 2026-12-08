import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_DB_PATH, closeCoachDb, getDb, resolveDbPath } from "@/lib/db";

let tmpDir: string;
let originalDbPath: string | undefined;
let originalNodeEnv: string | undefined;

/** process.env.NODE_ENV is typed read-only by Next's augmentation. */
function setNodeEnv(value: string | undefined): void {
  (process.env as Record<string, string | undefined>).NODE_ENV = value;
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-db-test-"));
  originalDbPath = process.env.COACH_DB_PATH;
  originalNodeEnv = process.env.NODE_ENV;
  closeCoachDb();
});

afterEach(() => {
  if (originalDbPath === undefined) delete process.env.COACH_DB_PATH;
  else process.env.COACH_DB_PATH = originalDbPath;
  setNodeEnv(originalNodeEnv);
  closeCoachDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("resolveDbPath", () => {
  it("honours COACH_DB_PATH when set", () => {
    const custom = path.join(tmpDir, "custom.db");
    process.env.COACH_DB_PATH = custom;
    expect(resolveDbPath()).toBe(custom);
  });

  it("falls back to the tmp directory in dev when /data is not writable", () => {
    delete process.env.COACH_DB_PATH;
    setNodeEnv("development");
    const resolved = resolveDbPath();
    expect(resolved.startsWith(os.tmpdir())).toBe(true);
    expect(resolved).not.toBe(DEFAULT_DB_PATH);
  });

  it("refuses to fall back silently in production", () => {
    delete process.env.COACH_DB_PATH;
    setNodeEnv("production");
    // On this host /data is not creatable/writable, so the default path
    // must fail loudly instead of quietly swapping in a tmp file.
    if (!fs.existsSync("/data") || !isWritable("/data")) {
      expect(() => resolveDbPath()).toThrow();
    }
  });
});

function isWritable(dir: string): boolean {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

describe("getDb (singleton bootstrap)", () => {
  it("migrates and seeds a fresh database on first access", () => {
    process.env.COACH_DB_PATH = path.join(tmpDir, "app.db");
    const db = getDb();

    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(db.pragma("busy_timeout", { simple: true })).toBe(5000);
    expect(db.pragma("user_version", { simple: true })).toBe(1);

    const sessions = (db.prepare("SELECT COUNT(*) AS c FROM session").get() as { c: number }).c;
    expect(sessions).toBe(7);
    const workouts = (db.prepare("SELECT COUNT(*) AS c FROM workout").get() as { c: number }).c;
    expect(workouts).toBe(20);
    const planned = (db.prepare("SELECT COUNT(*) AS c FROM planned_session").get() as { c: number }).c;
    expect(planned).toBe(18);

    // WAL side files exist next to the database.
    expect(fs.existsSync(`${process.env.COACH_DB_PATH}-wal`)).toBe(true);
  });

  it("returns the same connection on repeated calls", () => {
    process.env.COACH_DB_PATH = path.join(tmpDir, "app.db");
    expect(getDb()).toBe(getDb());
  });

  it("does not re-seed after a restart (idempotent bootstrap)", () => {
    const dbPath = path.join(tmpDir, "app.db");
    process.env.COACH_DB_PATH = dbPath;
    getDb();
    closeCoachDb();

    const db = getDb();
    expect(db).toBeInstanceOf(Database);
    const sessions = (db.prepare("SELECT COUNT(*) AS c FROM session").get() as { c: number }).c;
    expect(sessions).toBe(7);
    const seedEvents = (
      db.prepare("SELECT COUNT(*) AS c FROM sync_event WHERE kind = 'seed'").get() as { c: number }
    ).c;
    expect(seedEvents).toBe(1);

    // The startup backup ran once and is not duplicated by the restart
    // (fresh backup < 24 h).
    const backups = fs
      .readdirSync(path.join(tmpDir, "backups"))
      .filter((f) => f.endsWith(".sqlite"));
    expect(backups).toHaveLength(1);
  });
});
