import type Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { writeTarArchive } from "@/lib/tar";

/**
 * Database snapshots via VACUUM INTO and uploads archives as plain tar.
 * A fresh snapshot/archive is taken at startup when the newest one is older
 * than 24 h, and only the 7 newest of each kind are kept:
 *
 * - `sport-coach-<stamp>.sqlite` — VACUUM INTO snapshot of the database;
 * - `sport-coach-<stamp>.tar` — flat archive of every regular file under
 *   the uploads directory (absent or empty volume ⇒ no archive at all).
 */

/** How many snapshots of each kind to keep in the backups directory. */
export const BACKUP_KEEP = 7;

/** Startup snapshot age threshold (database and uploads alike). */
export const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const BACKUP_RE = /^sport-coach-\d{8}-\d{6}(-\d+)?\.sqlite$/;
const UPLOADS_ARCHIVE_RE = /^sport-coach-\d{8}-\d{6}(-\d+)?\.tar$/;

/** Where snapshots of the given database live. */
export function backupDirFor(dbPath: string): string {
  const override = process.env.COACH_BACKUP_DIR?.trim();
  if (override) return override;
  if (path.dirname(dbPath) === "/data") return "/data/backups";
  return path.join(path.dirname(dbPath), "backups");
}

function stampFor(now: Date): string {
  return now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

/** A unique target in `dir` for the given stamp and extension (never overwrites). */
function uniqueArchivePath(dir: string, stamp: string, ext: string): string {
  let file = path.join(dir, `sport-coach-${stamp}.${ext}`);
  for (let attempt = 2; fs.existsSync(file); attempt++) {
    file = path.join(dir, `sport-coach-${stamp}-${attempt}.${ext}`);
  }
  return file;
}

function quoteSqlPath(file: string): string {
  return `'${file.replace(/'/g, "''")}'`;
}

export interface BackupResult {
  file: string;
  sizeBytes: number;
}

/** Snapshot the database with VACUUM INTO (never overwrites a file). */
export function createBackup(
  db: Database.Database,
  dbPath: string,
  options: { now?: Date } = {},
): BackupResult {
  const dir = backupDirFor(dbPath);
  fs.mkdirSync(dir, { recursive: true });

  const file = uniqueArchivePath(dir, stampFor(options.now ?? new Date()), "sqlite");
  db.exec(`VACUUM INTO ${quoteSqlPath(file)}`);
  return { file, sizeBytes: fs.statSync(file).size };
}

export interface UploadsArchiveResult {
  file: string;
  sizeBytes: number;
  /** Number of files written into the archive. */
  files: number;
}

/**
 * Tar every regular file of the uploads directory next to the database
 * snapshots (same directory, same stamp, `.tar`). Returns null when the
 * directory is absent or holds no regular file — an empty volume must not
 * produce an archive, and a failing archive is the caller's error to
 * handle (startup logs it, the route answers 500).
 */
export function createUploadsArchive(
  uploadsDir: string,
  dbPath: string,
  options: { now?: Date } = {},
): UploadsArchiveResult | null {
  if (!fs.existsSync(uploadsDir)) return null;
  const entries = fs
    .readdirSync(/* turbopackIgnore: true */ uploadsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile()); // dirs and symlinks never enter the archive
  if (entries.length === 0) return null;

  const dir = backupDirFor(dbPath);
  fs.mkdirSync(dir, { recursive: true });

  const file = uniqueArchivePath(dir, stampFor(options.now ?? new Date()), "tar");
  const sources = entries.map((entry) => ({
    name: entry.name,
    path: path.join(uploadsDir, entry.name),
  }));
  const files = writeTarArchive(sources, file);
  if (files === 0) {
    // Nothing usable to archive (every name was skipped): no empty tar file.
    fs.rmSync(file, { force: true });
    return null;
  }
  return { file, sizeBytes: fs.statSync(file).size, files };
}

/** Delete the oldest files matching `pattern` beyond the `keep` newest. */
function pruneByPattern(dir: string, pattern: RegExp, keep: number): number {
  if (!fs.existsSync(dir)) return 0;
  const files = fs
    .readdirSync(/* turbopackIgnore: true */ dir)
    .filter((file) => pattern.test(file))
    .map((file) => {
      const full = path.join(dir, file);
      return { file: full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime || b.file.localeCompare(a.file));

  let deleted = 0;
  for (const entry of files.slice(keep)) {
    fs.rmSync(entry.file);
    deleted++;
  }
  return deleted;
}

/** Delete the oldest snapshots beyond the `keep` newest. Returns the count removed. */
export function pruneBackups(dir: string, keep: number = BACKUP_KEEP): number {
  return pruneByPattern(dir, BACKUP_RE, keep);
}

/** Same retention for the uploads archives. Returns the count removed. */
export function pruneUploadsArchives(dir: string, keep: number = BACKUP_KEEP): number {
  return pruneByPattern(dir, UPLOADS_ARCHIVE_RE, keep);
}

function newestAgeMs(dir: string, pattern: RegExp, now: Date): number | null {
  if (!fs.existsSync(dir)) return null;
  let newest: number | null = null;
  for (const file of fs.readdirSync(dir)) {
    if (!pattern.test(file)) continue;
    const mtime = fs.statSync(path.join(dir, file)).mtimeMs;
    if (newest === null || mtime > newest) newest = mtime;
  }
  if (newest === null) return null;
  return Math.max(0, now.getTime() - newest);
}

/**
 * Startup policy: snapshot when there is no backup yet or when the newest
 * one is older than 24 h; then apply the retention. A failing backup never
 * takes the app down — the error is returned for the caller to log.
 */
export function maybeBackupIfStale(
  db: Database.Database,
  dbPath: string,
  options: { now?: Date; maxAgeMs?: number } = {},
): BackupResult | null {
  const now = options.now ?? new Date();
  const maxAge = options.maxAgeMs ?? BACKUP_MAX_AGE_MS;
  const age = newestAgeMs(backupDirFor(dbPath), BACKUP_RE, now);
  if (age !== null && age < maxAge) return null;
  const result = createBackup(db, dbPath, { now });
  pruneBackups(backupDirFor(dbPath));
  return result;
}

/**
 * Same policy for the uploads volume: archive when there is none yet or
 * when the newest one is older than 24 h, then apply the retention. The
 * staleness is tracked per kind — a fresh database snapshot never blocks
 * an uploads archive and vice versa. An absent/empty volume is a clean
 * no-op, never an error.
 */
export function maybeArchiveUploadsIfStale(
  uploadsDir: string,
  dbPath: string,
  options: { now?: Date; maxAgeMs?: number } = {},
): UploadsArchiveResult | null {
  const now = options.now ?? new Date();
  const maxAge = options.maxAgeMs ?? BACKUP_MAX_AGE_MS;
  const dir = backupDirFor(dbPath);
  const age = newestAgeMs(dir, UPLOADS_ARCHIVE_RE, now);
  if (age !== null && age < maxAge) return null;
  const result = createUploadsArchive(uploadsDir, dbPath, { now });
  if (result) pruneUploadsArchives(dir);
  return result;
}
