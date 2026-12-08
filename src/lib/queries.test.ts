import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bundled from "../../data/coach-history.example.json";
import { applyMigrations } from "@/lib/migrate";
import { importHistory } from "@/lib/import";
import { seedWorkouts } from "@/lib/seed";
import { WORKOUTS } from "@/lib/workout-data";
import { difficultyLabel, type TrainingDay } from "@/lib/program";
import type { CoachHistory } from "@/lib/history";
import {
  buildHistory,
  getActiveForecast,
  getNextPlanned,
  getPlannedForDate,
  getRecentAnalyzedCaptures,
  getShortWorkoutFromDb,
  getWorkoutFromDb,
  lastSessions,
  upsertForecast,
  upsertPlannedOverride,
  weekProgressFromDb,
  type ForecastInput,
} from "@/lib/queries";

const HISTORY = bundled as unknown as CoachHistory;

let tmpDir: string;
let db: Database.Database;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-queries-test-"));
  db = new Database(path.join(tmpDir, "test.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  importHistory(db, HISTORY, { eventKind: "seed", source: "bundled" });
  seedWorkouts(db);
});

afterEach(() => {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("buildHistory (DB read model)", () => {
  it("rebuilds the coach history from the database", () => {
    const history = buildHistory(db);

    expect(history.athlete).toBe("Alex");
    expect(history.goal).toContain("6-week conditioning");
    expect(history.plan.norm_min_per_week).toBe(3);
    expect(history.plan.session_target_min).toBe(20);
    expect(history.plan.programme.debut).toBe("2026-01-05");
    expect(history.plan.programme.semaines).toHaveLength(6);
    expect(history.plan.programme.semaines[0].lundi).toContain("6 × 20 s corde / 40 s récup");
    expect(history.plan.programme.echauffement).toHaveLength(7);
    expect(history.plan.short_session.option_2).toContain("Shadow boxing");

    expect(history.sessions).toHaveLength(7);
    const sorted = history.sessions.map((s) => s.date);
    expect([...sorted].sort()).toEqual(sorted);

    const last = history.sessions.at(-1)!;
    expect(last).toMatchObject({
      date: "2026-01-05",
      duration_min: 17,
      difficulty: null,
      hr_avg: 139,
      hr_max: 168,
      kcal_active: 165,
      jumps: 712,
    });
    expect(last.activities).toHaveLength(3);
    expect(last.activities[0]).toBe("corde à sauter 16:30 (712 sauts)");

    expect(history.prs).toEqual({ planche_sec: 45, pompes_reps: 22 });
    expect(history.manques).toEqual([
      { date: "2025-12-22", jour: "lundi", raison: "non réalisée (déclarée par l’athlète le 23 déc.)" },
    ]);

    // weekly stats are recomputed from the session rows
    const w02 = history.weekly.find((w) => w.week === "2026-W02");
    expect(w02).toMatchObject({ sessions: 1, total_min: 17, avg_difficulty: null });
  });
});

describe("workout reads", () => {
  it("returns week 1 lundi from the database, identical to the reference data", () => {
    const workout = getWorkoutFromDb(db, 1, "lundi" as TrainingDay);
    expect(workout).toEqual(WORKOUTS[1]["lundi"]);
  });

  it("returns the short workouts and nulls for unknown keys", () => {
    expect(getWorkoutFromDb(db, 7, "lundi" as TrainingDay)).toBeNull();
    expect(getShortWorkoutFromDb(db, 1)?.title).toBe("Circuit poids du corps");
    expect(getShortWorkoutFromDb(db, 2)?.segments).toHaveLength(12);
    expect(getShortWorkoutFromDb(db, 3)).toBeNull();
  });
});

describe("week progress (programme week window)", () => {
  it("counts 1/3 · 17 min for the rope session on the current programme week", () => {
    // 2026-01-09 (Friday) is inside programme week 1 (2026-01-05 .. 2026-01-11),
    // which contains the 2026-01-05 session.
    const progress = weekProgressFromDb(db, "2026-01-09");
    expect(progress).toEqual({
      count: 1,
      target: 3,
      totalMin: 17,
      avgDifficulty: null,
    });
  });

  it("falls back to the ISO week outside the programme window", () => {
    // 2025-11-24 sits in ISO week 2025-W48 — no sessions there.
    const progress = weekProgressFromDb(db, "2025-11-24");
    expect(progress).toEqual({
      count: 0,
      target: 3,
      totalMin: 0,
      avgDifficulty: null,
    });
  });
});

describe("lastSessions", () => {
  it("returns the latest sessions, most recent first, difficulty null included", () => {
    const sessions = lastSessions(db, 5);
    expect(sessions).toHaveLength(5);
    expect(sessions[0].date).toBe("2026-01-05");
    expect(sessions[0].difficulty).toBeNull();
    expect(difficultyLabel(sessions[0].difficulty)).toBe("—");
    expect(sessions[0].hr_avg).toBe(139);
  });
});

describe("forecast upsert + read", () => {
  const input: ForecastInput = {
    horizonStart: "2026-01-14",
    title: "Semaine 2 — on installe le rythme",
    body: "Corde en blocs plus longs ; si les mollets tirent, vélo.",
    payload: { sessions: 3 },
  };

  it("stores a forecast and reads it back as the active one", () => {
    const stored = upsertForecast(db, input, { now: new Date("2026-01-12T09:00:00Z") });
    expect(stored).toMatchObject({ horizonStart: "2026-01-14", status: "active" });

    const active = getActiveForecast(db);
    expect(active?.title).toBe(input.title);
    expect(active?.body).toBe(input.body);
    expect(active?.payload).toEqual({ sessions: 3 });
  });

  it("updates in place when the same horizon is pushed again (no duplicates)", () => {
    upsertForecast(db, input);
    upsertForecast(db, { ...input, title: "Semaine 2 — ajustée" });
    const rows = db.prepare("SELECT COUNT(*) AS c FROM forecast").get() as { c: number };
    expect(rows.c).toBe(1);
    expect(getActiveForecast(db)?.title).toBe("Semaine 2 — ajustée");
  });

  it("supersedes the previous active forecast when a new horizon arrives", () => {
    upsertForecast(db, input);
    upsertForecast(db, { ...input, horizonStart: "2026-01-21", title: "Semaine 3 — volume" });

    const active = getActiveForecast(db);
    expect(active?.horizonStart).toBe("2026-01-21");
    const statuses = db
      .prepare("SELECT horizon_start, status FROM forecast ORDER BY horizon_start")
      .all() as { horizon_start: string; status: string }[];
    expect(statuses.find((s) => s.horizon_start === "2026-01-14")?.status).toBe("superseded");
    expect(statuses.find((s) => s.horizon_start === "2026-01-21")?.status).toBe("active");
  });

  it("returns null when no forecast exists", () => {
    expect(getActiveForecast(db)).toBeNull();
  });
});

describe("planned sessions", () => {
  it("resolves today's planned session with the workout and prescription fallbacks", () => {
    const planned = getPlannedForDate(db, "2026-01-07");
    expect(planned).toMatchObject({
      date: "2026-01-07",
      status: "planned",
      week: 1,
      day: "mercredi",
    });
    expect(planned?.title).toBe("3 tours : corde / squats / corde / fentes arrière");
    expect(planned?.prescription).toContain("Échauffement 3 min 30");
  });

  it("returns done for the day-one slot", () => {
    expect(getPlannedForDate(db, "2026-01-05")?.status).toBe("done");
  });

  it("points to the next planned session after a rest day", () => {
    const next = getNextPlanned(db, "2026-01-06");
    expect(next).toMatchObject({ date: "2026-01-07", day: "mercredi", week: 1 });
  });

  it("accepts a coach override and resolves it ahead of the programme data", () => {
    upsertPlannedOverride(db, "2026-01-12", {
      status: "skipped",
      note: "déplacement",
      title: "Remplacement corde",
    });
    const planned = getPlannedForDate(db, "2026-01-12");
    expect(planned).toMatchObject({
      status: "skipped",
      source: "coach",
      title: "Remplacement corde",
      note: "déplacement",
    });

    // Creating an override on a rest day inserts a brand-new planned row.
    upsertPlannedOverride(db, "2026-01-08", {
      title: "Séance bonus",
      prescription: "20 min vélo très facile",
      status: "planned",
    });
    expect(getPlannedForDate(db, "2026-01-08")).toMatchObject({
      status: "planned",
      source: "coach",
      title: "Séance bonus",
      prescription: "20 min vélo très facile",
      week: null,
    });
  });
});

describe("analyzed captures", () => {
  it("is empty before any capture upload (the prompt section is skipped)", () => {
    expect(getRecentAnalyzedCaptures(db, 3)).toEqual([]);
  });

  it("lists the most recent analyzed captures first", () => {
    const insert = db.prepare(
      `INSERT INTO capture (file_path, mime, size_bytes, taken_on, label, analysis_text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run("/data/uploads/a.jpg", "image/jpeg", 100, "2026-12-04", "Corde", "Bon appui avant.", "2026-12-04T20:00:00Z");
    insert.run("/data/uploads/b.jpg", "image/jpeg", 100, "2026-12-05", "Squats", "Genoux qui rentrent.", "2026-12-05T20:00:00Z");

    const captures = getRecentAnalyzedCaptures(db, 3);
    expect(captures).toHaveLength(2);
    expect(captures[0].takenOn).toBe("2026-12-05");
    expect(captures[0].analysisText).toContain("Genoux");
  });
});
