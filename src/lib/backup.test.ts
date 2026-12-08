import { beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bundled from "../../data/coach-history.example.json";
import { applyMigrations } from "@/lib/migrate";
import { importHistory } from "@/lib/import";
import { seedWorkouts } from "@/lib/seed";
import {
  BACKUP_KEEP,
  backupDirFor,
  createBackup,
  createUploadsArchive,
  maybeArchiveUploadsIfStale,
  maybeBackupIfStale,
  pruneBackups,
  pruneUploadsArchives,
} from "@/lib/backup";
import { captureDiskPath, createCapture } from "@/lib/captures";
import type { CoachHistory } from "@/lib/history";

let tmpDir: string;
let db: Database.Database;
let dbPath: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-backup-test-"));
  dbPath = path.join(tmpDir, "data", "sport-coach.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  importHistory(db, bundled as unknown as CoachHistory, { eventKind: "seed" });
  seedWorkouts(db);
});

describe("backupDirFor", () => {
  it("puts backups of a /data database in /data/backups", () => {
    expect(backupDirFor("/data/sport-coach.db")).toBe("/data/backups");
  });

  it("sits next to databases stored elsewhere", () => {
    expect(backupDirFor("/srv/coach/sport-coach.db")).toBe("/srv/coach/backups");
    expect(backupDirFor("sport-coach.db")).toBe("backups");
  });

  it("honours COACH_BACKUP_DIR", () => {
    process.env.COACH_BACKUP_DIR = "/somewhere/else";
    expect(backupDirFor("/data/sport-coach.db")).toBe("/somewhere/else");
    delete process.env.COACH_BACKUP_DIR;
  });
});

describe("createBackup", () => {
  it("snapshots the database with VACUUM INTO and the file is openable", () => {
    const result = createBackup(db, dbPath, { now: new Date("2026-12-07T15:04:05Z") });

    expect(fs.existsSync(result.file)).toBe(true);
    expect(path.basename(result.file)).toMatch(/^sport-coach-20261207-150405\.sqlite$/);
    expect(result.sizeBytes).toBeGreaterThan(0);

    const snapshot = new Database(result.file, { readonly: true });
    try {
      const sessions = (snapshot.prepare("SELECT COUNT(*) AS c FROM session").get() as { c: number }).c;
      expect(sessions).toBe(7);
      const workouts = (snapshot.prepare("SELECT COUNT(*) AS c FROM workout").get() as { c: number }).c;
      expect(workouts).toBe(20);
    } finally {
      snapshot.close();
    }
  });

  it("creates the backups directory when missing", () => {
    const dir = backupDirFor(dbPath);
    expect(fs.existsSync(dir)).toBe(false);
    createBackup(db, dbPath);
    expect(fs.existsSync(dir)).toBe(true);
  });

  it("never overwrites an existing snapshot (same-second collision)", () => {
    const now = new Date("2026-12-07T15:04:05Z");
    const first = createBackup(db, dbPath, { now });
    const second = createBackup(db, dbPath, { now });
    expect(second.file).not.toBe(first.file);
    expect(fs.existsSync(first.file)).toBe(true);
    expect(fs.existsSync(second.file)).toBe(true);
  });
});

describe("pruneBackups", () => {
  it("keeps the 7 newest snapshots and deletes the rest", () => {
    const dir = backupDirFor(dbPath);
    fs.mkdirSync(dir, { recursive: true });
    // Nine fake snapshots, oldest first in name (and mtime).
    for (let i = 1; i <= 9; i++) {
      const stamp = `2026120${i}-120000`;
      const file = path.join(dir, `sport-coach-${stamp}.sqlite`);
      fs.writeFileSync(file, "x");
      const time = new Date(2026, 11, i, 12, 0, 0);
      fs.utimesSync(file, time, time);
    }

    const deleted = pruneBackups(dir, BACKUP_KEEP);
    expect(deleted).toBe(2);
    const remaining = fs.readdirSync(dir).sort();
    expect(remaining).toHaveLength(7);
    expect(remaining[0]).toContain("20261203"); // oldest kept
    expect(remaining.at(-1)).toContain("20261209"); // newest kept
  });
});

describe("maybeBackupIfStale", () => {
  it("creates a snapshot when no backup exists yet", () => {
    expect(fs.existsSync(backupDirFor(dbPath))).toBe(false);
    const result = maybeBackupIfStale(db, dbPath, { now: new Date() });
    expect(result).not.toBeNull();
    expect(fs.existsSync(result!.file)).toBe(true);
  });

  it("skips the snapshot when the newest backup is under 24 h old", () => {
    maybeBackupIfStale(db, dbPath, { now: new Date() });
    const second = maybeBackupIfStale(db, dbPath, { now: new Date() });
    expect(second).toBeNull();
    const files = fs.readdirSync(backupDirFor(dbPath));
    expect(files).toHaveLength(1);
  });

  it("snapshots again once the newest backup is older than 24 h", () => {
    const stale = maybeBackupIfStale(db, dbPath, { now: new Date("2026-12-06T10:00:00Z") });
    expect(stale).not.toBeNull();
    // Age the snapshot on disk so the 24 h threshold is genuinely crossed.
    const old = new Date("2026-12-06T10:00:00Z");
    fs.utimesSync(stale!.file, old, old);

    const now = new Date("2026-12-08T10:00:00Z"); // 48 h later
    const fresh = maybeBackupIfStale(db, dbPath, { now });
    expect(fresh).not.toBeNull();
    expect(fresh!.file).not.toBe(stale!.file);
    expect(fs.readdirSync(backupDirFor(dbPath))).toHaveLength(2);
  });
});

// --- uploads archives ---------------------------------------------------------

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function tarList(archive: string): string[] {
  return execFileSync("tar", ["-tf", archive], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

describe("createUploadsArchive", () => {
  let uploadsDir: string;

  beforeEach(() => {
    uploadsDir = path.join(tmpDir, "uploads");
  });

  it("tars the capture files next to the snapshots, under the same <id>.<ext> names", () => {
    const png = createCapture(db, uploadsDir, { data: PNG, mime: "image/png", ext: "png" });
    const jpg = createCapture(db, uploadsDir, { data: JPEG, mime: "image/jpeg", ext: "jpg" });

    const result = createUploadsArchive(uploadsDir, dbPath, {
      now: new Date("2026-12-07T15:04:05Z"),
    });

    expect(result).not.toBeNull();
    expect(path.basename(result!.file)).toMatch(/^sport-coach-20261207-150405\.tar$/);
    expect(result!.files).toBe(2);
    expect(result!.sizeBytes).toBeGreaterThan(0);

    // Restoration contract: the system tar lists exactly the capture disk
    // names (the archive is built on the same ids as the database rows).
    const expected = [
      path.basename(captureDiskPath(uploadsDir, png)!),
      path.basename(captureDiskPath(uploadsDir, jpg)!),
    ].sort();
    expect(tarList(result!.file).sort()).toEqual(expected);
  });

  it("returns null for an absent uploads directory (no archive, no backup dir)", () => {
    expect(createUploadsArchive(path.join(tmpDir, "nope"), dbPath)).toBeNull();
    expect(fs.existsSync(backupDirFor(dbPath))).toBe(false);
  });

  it("returns null for a volume without regular files (dirs and symlinks ignored)", () => {
    fs.mkdirSync(path.join(uploadsDir, "nested"), { recursive: true });
    fs.symlinkSync("/etc/hostname", path.join(uploadsDir, "1.png"));
    expect(createUploadsArchive(uploadsDir, dbPath)).toBeNull();
    expect(fs.existsSync(backupDirFor(dbPath))).toBe(false);
  });

  it("never overwrites an existing archive (same-second collision)", () => {
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.writeFileSync(path.join(uploadsDir, "1.png"), "x");
    const now = new Date("2026-12-07T15:04:05Z");
    const first = createUploadsArchive(uploadsDir, dbPath, { now });
    const second = createUploadsArchive(uploadsDir, dbPath, { now });
    expect(second!.file).not.toBe(first!.file);
    expect(fs.existsSync(first!.file)).toBe(true);
    expect(fs.existsSync(second!.file)).toBe(true);
  });
});

describe("pruneUploadsArchives", () => {
  it("keeps the 7 newest tars and never touches the snapshots", () => {
    const dir = backupDirFor(dbPath);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 1; i <= 9; i++) {
      const file = path.join(dir, `sport-coach-2026120${i}-120000.tar`);
      fs.writeFileSync(file, "t");
      const time = new Date(2026, 11, i, 12, 0, 0);
      fs.utimesSync(file, time, time);
    }
    // A database snapshot must survive the uploads rotation untouched.
    const snapshot = path.join(dir, "sport-coach-20261201-000000.sqlite");
    fs.writeFileSync(snapshot, "s");

    expect(pruneUploadsArchives(dir, BACKUP_KEEP)).toBe(2);

    const remaining = fs.readdirSync(dir).sort();
    const remainingTars = remaining.filter((file) => file.endsWith(".tar"));
    expect(remainingTars).toHaveLength(7);
    expect(remainingTars[0]).toContain("20261203"); // oldest kept
    expect(remainingTars.at(-1)).toContain("20261209"); // newest kept
    expect(remaining).toContain(path.basename(snapshot));
  });

  it("pruneBackups never deletes uploads archives", () => {
    const dir = backupDirFor(dbPath);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 1; i <= 9; i++) {
      fs.writeFileSync(path.join(dir, `sport-coach-2026120${i}-120000.sqlite`), "s");
    }
    const archive = path.join(dir, "sport-coach-20261205-120000.tar");
    fs.writeFileSync(archive, "t");

    expect(pruneBackups(dir, BACKUP_KEEP)).toBe(2);

    const remaining = fs.readdirSync(dir);
    expect(remaining.filter((file) => file.endsWith(".sqlite"))).toHaveLength(7);
    expect(remaining).toContain(path.basename(archive));
  });
});

describe("maybeArchiveUploadsIfStale", () => {
  let uploadsDir: string;

  beforeEach(() => {
    uploadsDir = path.join(tmpDir, "uploads");
    fs.mkdirSync(uploadsDir, { recursive: true });
  });

  it("creates an archive when none exists yet", () => {
    fs.writeFileSync(path.join(uploadsDir, "1.png"), "x");
    const result = maybeArchiveUploadsIfStale(uploadsDir, dbPath, { now: new Date() });
    expect(result).not.toBeNull();
    const files = fs.readdirSync(backupDirFor(dbPath));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/\.tar$/);
  });

  it("skips the archive while the newest one is under 24 h (no duplicate)", () => {
    fs.writeFileSync(path.join(uploadsDir, "1.png"), "x");
    const first = maybeArchiveUploadsIfStale(uploadsDir, dbPath, { now: new Date() });
    expect(first).not.toBeNull();
    const second = maybeArchiveUploadsIfStale(uploadsDir, dbPath, { now: new Date() });
    expect(second).toBeNull();
    expect(fs.readdirSync(backupDirFor(dbPath))).toHaveLength(1);
  });

  it("archives again once the newest is older than 24 h and applies the retention", () => {
    fs.writeFileSync(path.join(uploadsDir, "1.png"), "x");
    const stale = maybeArchiveUploadsIfStale(uploadsDir, dbPath, {
      now: new Date("2026-12-06T10:00:00Z"),
    });
    expect(stale).not.toBeNull();
    const old = new Date("2026-12-06T10:00:00Z");
    fs.utimesSync(stale!.file, old, old);

    const dir = backupDirFor(dbPath);
    for (let i = 1; i <= 6; i++) {
      const fake = path.join(dir, `sport-coach-20261206-1${i}0000.tar`);
      fs.writeFileSync(fake, "t");
      const time = new Date(Date.UTC(2026, 11, 6, 10 + i, 0, 0));
      fs.utimesSync(fake, time, time);
    }
    expect(fs.readdirSync(dir).filter((file) => file.endsWith(".tar"))).toHaveLength(7);

    const fresh = maybeArchiveUploadsIfStale(uploadsDir, dbPath, {
      now: new Date("2026-12-08T10:00:00Z"), // newest is 26 h old
    });
    expect(fresh).not.toBeNull();

    const tars = fs.readdirSync(dir).filter((file) => file.endsWith(".tar"));
    expect(tars).toHaveLength(7); // 8 created, oldest pruned
    expect(tars).not.toContain(path.basename(stale!.file));
  });

  it("never archives an empty uploads volume, even when the newest is stale", () => {
    const dir = backupDirFor(dbPath);
    fs.mkdirSync(dir, { recursive: true });
    const ancient = path.join(dir, "sport-coach-20260101-000000.tar");
    fs.writeFileSync(ancient, "t");
    const time = new Date(Date.UTC(2026, 0, 1));
    fs.utimesSync(ancient, time, time);

    expect(maybeArchiveUploadsIfStale(uploadsDir, dbPath, { now: new Date() })).toBeNull();
    // No new archive; the ancient one is left alone (retention runs on success only).
    expect(fs.readdirSync(dir)).toEqual(["sport-coach-20260101-000000.tar"]);
  });
});
