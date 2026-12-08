import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

/**
 * Homegrown migration runner. Migrations live in db/migrations/NNN_*.sql,
 * are applied strictly in order, each inside its own transaction, and each
 * stamps PRAGMA user_version with its number. Re-running is a no-op: only
 * files with a version greater than the current user_version apply.
 */

const MIGRATION_RE = /^(\d{3})_[a-z0-9_]+\.sql$/;

export interface AppliedMigration {
  version: number;
  file: string;
}

export interface MigrationOutcome {
  applied: AppliedMigration[];
  current: number;
}

/** Migrations directory: COACH_MIGRATIONS_DIR override, else <cwd>/db/migrations. */
export function migrationsDir(): string {
  const override = process.env.COACH_MIGRATIONS_DIR?.trim();
  if (override) return override;
  return path.join(process.cwd(), "db", "migrations");
}

export function listMigrations(dir: string): AppliedMigration[] {
  // The migrations directory is shipped next to the server (Dockerfile COPY
  // db/), not traced into the bundle.
  const files = fs
    .readdirSync(/* turbopackIgnore: true */ dir)
    .filter((file) => MIGRATION_RE.test(file))
    .sort();
  const out: AppliedMigration[] = [];
  const seen = new Set<number>();
  for (const file of files) {
    const version = Number(file.slice(0, 3));
    if (seen.has(version)) {
      throw new Error(`duplicate migration version ${String(version).padStart(3, "0")}: ${file}`);
    }
    seen.add(version);
    out.push({ version, file });
  }
  return out;
}

export function applyMigrations(
  db: Database.Database,
  dir: string = migrationsDir(),
): MigrationOutcome {
  const migrations = listMigrations(dir);
  const current = db.pragma("user_version", { simple: true }) as number;
  const applied: AppliedMigration[] = [];
  let expected = current + 1;

  for (const migration of migrations) {
    if (migration.version <= current) continue;
    if (migration.version !== expected) {
      throw new Error(
        `migration gap: expected ${String(expected).padStart(3, "0")}_*.sql, ` +
          `found ${migration.file} (current user_version=${current})`,
      );
    }
    const sql = fs.readFileSync(/* turbopackIgnore: true */ path.join(dir, migration.file), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${migration.version}`);
    })();
    applied.push(migration);
    expected++;
  }

  return {
    applied,
    current: db.pragma("user_version", { simple: true }) as number,
  };
}
