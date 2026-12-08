import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeCoachDb, getDb } from "@/lib/db";
import {
  DEFAULT_DATA_PATH,
  dataPath,
  getHistory,
  sortedSessions,
} from "@/lib/history";

// The JSON history file is gone as app storage: getHistory() now rebuilds
// the coach history from the SQLite database.

let tmpDir: string;

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-history-test-"));
  process.env.COACH_DB_PATH = path.join(tmpDir, "app.db");
  getDb();
});

afterAll(() => {
  closeCoachDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("getHistory", () => {
  it("reads the coach history from the database", () => {
    const snapshot = getHistory();
    expect(snapshot.source).toBe("db");
    expect(snapshot.history.sessions).toHaveLength(7);
    expect(snapshot.history.athlete).toBe("Alex");
    expect(snapshot.history.goal).toContain("6-week conditioning");
    expect(snapshot.history.plan.programme.debut).toBe("2026-01-05");
    expect(snapshot.history.prs).toEqual({ planche_sec: 45, pompes_reps: 22 });
    expect(snapshot.history.manques).toHaveLength(1);
  });

  it("serves the latest session with its metrics mapped back", () => {
    const last = getHistory().history.sessions.at(-1)!;
    expect(last).toMatchObject({
      date: "2026-01-05",
      duration_min: 17,
      difficulty: null,
      hr_avg: 139,
      hr_max: 168,
      jumps: 712,
    });
  });
});

describe("sortedSessions", () => {
  it("sorts sessions chronologically", () => {
    const sessions = getHistory().history.sessions;
    const sorted = sortedSessions([...sessions].reverse());
    expect(sorted.map((s) => s.date)).toEqual([...sessions].map((s) => s.date).sort());
  });
});

describe("deprecated JSON-archive compat (Health Connect in-flight card)", () => {
  it("still resolves the legacy archive path", () => {
    const original = process.env.COACH_DATA_PATH;
    delete process.env.COACH_DATA_PATH;
    expect(dataPath()).toBe(DEFAULT_DATA_PATH);
    process.env.COACH_DATA_PATH = "/tmp/legacy.json";
    expect(dataPath()).toBe("/tmp/legacy.json");
    process.env.COACH_DATA_PATH = original;
  });
});
