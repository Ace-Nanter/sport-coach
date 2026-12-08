import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { closeCoachDb } from "./lib/db";

/**
 * Vitest setup: give every worker process its own SQLite database.
 *
 * Several suites (and in-flight cards) read the database through getDb()
 * without setting COACH_DB_PATH; without this they would all land on the
 * shared dev fallback (/tmp/sport-coach-dev.db) and leak state between
 * parallel files AND between runs. When no suite manages its own path, the
 * auto-assigned database is wiped after every test so each test boots from
 * a fresh seeded database.
 */

function uniqueDbPath(): string {
  return path.join(
    os.tmpdir(),
    `coach-vitest-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`,
  );
}

// Housekeeping: drop vitest databases older than an hour.
try {
  const tmp = os.tmpdir();
  for (const file of fs.readdirSync(tmp)) {
    if (!/^coach-vitest-.*\.db(-wal|-shm)?$/.test(file)) continue;
    const full = path.join(tmp, file);
    if (Date.now() - fs.statSync(full).mtimeMs > 3_600_000) {
      fs.rmSync(full, { force: true });
    }
  }
} catch {
  // best-effort housekeeping — never break the test run
}

let autoPath: string | null = null;
if (!process.env.COACH_DB_PATH) {
  autoPath = uniqueDbPath();
  process.env.COACH_DB_PATH = autoPath;
}

if (autoPath) {
  afterEach(() => {
    // A suite that sets its own COACH_DB_PATH manages its own lifecycle.
    if (process.env.COACH_DB_PATH !== autoPath) return;
    closeCoachDb();
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        fs.rmSync(`${autoPath}${suffix}`, { force: true });
      } catch {
        // ignore
      }
    }
    autoPath = uniqueDbPath();
    process.env.COACH_DB_PATH = autoPath;
  });
}
