import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bundled from "../../data/coach-history.example.json";
import { importHistory } from "@/lib/import";
import { seedWorkouts } from "@/lib/seed";
import { applyMigrations } from "@/lib/migrate";
import { type TrainingDay } from "@/lib/program";
import { SHORT_WORKOUTS, WORKOUTS } from "@/lib/workouts";
import type { CoachHistory, Session } from "@/lib/history";

const HISTORY = bundled as unknown as CoachHistory;

let tmpDir: string;
let db: Database.Database;

function makeDb(): Database.Database {
  const fresh = new Database(path.join(tmpDir, `test-${Math.random().toString(36).slice(2)}.db`));
  fresh.pragma("journal_mode = WAL");
  fresh.pragma("foreign_keys = ON");
  applyMigrations(fresh);
  return fresh;
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-import-test-"));
  db = makeDb();
});

afterEach(() => {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function bootstrap(database: Database.Database): void {
  importHistory(database, HISTORY, { eventKind: "seed", source: "bundled" });
  seedWorkouts(database);
}

function count(database: Database.Database, table: string): number {
  return (database.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
}

const DATA_TABLES = [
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
  "workout",
  "workout_segment",
  "workout_step",
] as const;

function dataCounts(database: Database.Database): Record<string, number> {
  return Object.fromEntries(DATA_TABLES.map((t) => [t, count(database, t)]));
}

function expectedSegmentTotal(): number {
  let total = 0;
  for (const week of [1, 2, 3, 4, 5, 6] as const) {
    for (const day of ["lundi", "mercredi", "vendredi"] as const) {
      total += WORKOUTS[week][day as TrainingDay].segments.length;
    }
  }
  for (const short of SHORT_WORKOUTS) total += short.workout.segments.length;
  return total;
}

function expectedStepTotal(): number {
  let total = 0;
  for (const week of [1, 2, 3, 4, 5, 6] as const) {
    for (const day of ["lundi", "mercredi", "vendredi"] as const) {
      const w = WORKOUTS[week][day as TrainingDay];
      total += w.warmup.length + w.cooldown.length;
    }
  }
  for (const short of SHORT_WORKOUTS) {
    total += short.workout.warmup.length + short.workout.cooldown.length;
  }
  return total;
}

describe("bootstrap import of the bundled history", () => {
  beforeEach(() => bootstrap(db));

  it("imports athlete and program scalars", () => {
    const athlete = db.prepare("SELECT * FROM athlete WHERE id = 1").get() as {
      name: string;
      goal: string;
      timezone: string;
    };
    expect(athlete).toMatchObject({
      name: "Alex",
      goal: "Return to sport — 6-week conditioning",
      timezone: "Europe/Paris",
    });

    const program = db.prepare("SELECT * FROM program WHERE id = 1").get() as Record<string, unknown>;
    expect(program).toMatchObject({
      debut: "2026-01-05",
      weeks: 6,
            objectif: "6 semaines de reconditionnement progressif",
      statut: "active",
      norm_min_per_week: 3,
      session_target_min: 20,
    });
    expect(String(program.short_option_1)).toContain("Circuit poids du corps");
    expect(String(program.leg_rule)).toContain("RÉPÉTITIONS");
  });

  it("imports the 6 programme weeks with prescriptions and focus", () => {
    expect(count(db, "program_week")).toBe(6);
    const week1 = db
      .prepare("SELECT * FROM program_week WHERE program_id = 1 AND n = 1")
      .get() as { titre: string; focus: string; lundi: string };
    expect(week1.titre).toBe("Reprise — remettre les tissus en route");
    expect(week1.focus).toContain("Reprise");
    expect(week1.lundi).toContain("6 × 20 s corde / 40 s récup");
  });

  it("stores the 7-step reference warm-up as program steps", () => {
    expect(count(db, "program_step")).toBe(7);
    const first = db
      .prepare("SELECT label FROM program_step WHERE position = 1")
      .get() as { label: string };
    expect(first.label).toContain("marche rapide");
  });

  it("seeds 18 program workouts + 2 short workouts with steps and segments", () => {
    expect(count(db, "workout")).toBe(20);
    expect(count(db, "workout_segment")).toBe(expectedSegmentTotal());
    expect(count(db, "workout_segment")).toBeGreaterThan(0);
    expect(count(db, "workout_step")).toBe(expectedStepTotal());

    const w1lundi = db
      .prepare(
        "SELECT * FROM workout WHERE kind = 'program' AND week = 1 AND day = 'lundi'",
      )
      .get() as { id: number; title: string; estimated_min: number };
    expect(w1lundi.title).toBe("6 × 20 s corde / 40 s récup");
    expect(w1lundi.estimated_min).toBe(12);

    const segments = db
      .prepare("SELECT * FROM workout_segment WHERE workout_id = ? ORDER BY position")
      .all(w1lundi.id) as { kind: string; seconds: number }[];
    expect(segments).toHaveLength(12);
    expect(segments[0]).toMatchObject({ kind: "effort", seconds: 20 });
    expect(segments[1]).toMatchObject({ kind: "repos", seconds: 40 });

    const short = db
      .prepare("SELECT * FROM workout WHERE kind = 'short' AND short_id = 1")
      .get() as { title: string };
    expect(short.title).toBe("Circuit poids du corps");
  });

  it("plans one session per training day of the programme (18) and marks the day-one slot done", () => {
    expect(count(db, "planned_session")).toBe(18);

    const done = db
      .prepare("SELECT * FROM planned_session WHERE date = '2026-01-05'")
      .get() as { status: string; workout_id: number };
    expect(done.status).toBe("done");
    const workout = db
      .prepare("SELECT week, day FROM workout WHERE id = ?")
      .get(done.workout_id) as { week: number; day: string };
    expect(workout).toMatchObject({ week: 1, day: "lundi" });

    const upcoming = db
      .prepare("SELECT status FROM planned_session WHERE date = '2026-01-07'")
      .get() as { status: string };
    expect(upcoming.status).toBe("planned");

    // Every planned date falls on a training day inside the programme window.
    const rows = db.prepare("SELECT date FROM planned_session ORDER BY date").all() as {
      date: string;
    }[];
    expect(rows.at(-1)?.date).toBe("2026-02-13"); // vendredi of week 6
  });

  it("imports the 7 sessions with metrics, activities and PRs", () => {
    expect(count(db, "session")).toBe(7);

    const last = db
      .prepare("SELECT * FROM session ORDER BY date DESC LIMIT 1")
      .get() as {
      date: string;
      duration_min: number;
      difficulty: number | null;
      notes: string;
      external_key: string;
    };
    expect(last).toMatchObject({
      date: "2026-01-05",
      duration_min: 17,
      difficulty: null,
      external_key: "hermes:2026-01-05",
    });
    expect(last.notes).toContain("712 sauts");

    // difficulty null is stored as SQL NULL, never coerced to 0
    expect(last.difficulty).toBeNull();

    const metrics = db
      .prepare("SELECT key, value_num, value_text FROM metric WHERE session_id = (SELECT id FROM session WHERE date = '2026-01-05') ORDER BY key")
      .all() as { key: string; value_num: number | null; value_text: string | null }[];
    expect(count(db, "metric")).toBe(13);
    expect(metrics.find((m) => m.key === "hr_avg")).toMatchObject({ value_num: 139 });
    expect(metrics.find((m) => m.key === "jumps")).toMatchObject({ value_num: 712 });
    expect(metrics.find((m) => m.key === "zones")?.value_text).toContain("endurance");

    const details = db
      .prepare(
        "SELECT sa.detail, a.slug FROM session_activity sa LEFT JOIN activity a ON a.id = sa.activity_id WHERE sa.session_id = (SELECT id FROM session WHERE date = '2026-01-05') ORDER BY sa.position",
      )
      .all() as { detail: string; slug: string | null }[];
    expect(details).toHaveLength(3);
    expect(details[0].detail).toBe("corde à sauter 16:30 (712 sauts)");
    expect(details[0].slug).toBe("corde");

    const reps = db
      .prepare(
        "SELECT sa.reps, sa.seconds FROM session_activity sa WHERE sa.detail LIKE '%15 pompes%'",
      )
      .get() as { reps: number | null; seconds: number | null };
    expect(reps.reps).toBe(15);

    expect(count(db, "session_activity")).toBe(22);
    expect(count(db, "activity")).toBeGreaterThanOrEqual(8);

    const planche = db
      .prepare("SELECT * FROM personal_record WHERE exercise = 'planche'")
      .get() as { value: number; unit: string };
    expect(planche).toMatchObject({ value: 45, unit: "sec" });
    expect(count(db, "personal_record")).toBe(2);

    const missed = db
      .prepare("SELECT * FROM missed_session WHERE date = '2025-12-22'")
      .get() as { day: string; reason: string };
    expect(missed.day).toBe("lundi");
    expect(missed.reason).toContain("non réalisée");
  });

  it("writes an audit sync_event for the import", () => {
    const event = db
      .prepare("SELECT * FROM sync_event ORDER BY id DESC LIMIT 1")
      .get() as { kind: string; sessions_touched: number };
    expect(event.kind).toBe("seed");
    expect(event.sessions_touched).toBe(7);
  });
});

describe("idempotence and non-destructive guarantees", () => {
  beforeEach(() => bootstrap(db));

  it("a second bootstrap import yields identical data counts", () => {
    const before = dataCounts(db);
    bootstrap(db);
    const after = dataCounts(db);
    expect(after).toEqual(before);
  });

  it("never touches captures and forecasts on re-import", () => {
    db.prepare(
      "INSERT INTO forecast (generated_at, horizon_start, title, body, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("2026-01-12T10:00:00Z", "2026-01-14", "Semaine 2 en vue", "On installe le rythme.", "2026-01-12T10:00:00Z");
    db.prepare(
      "INSERT INTO capture (file_path, mime, size_bytes, taken_on, label, analysis_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("/data/uploads/x.jpg", "image/jpeg", 1024, "2026-01-08", "Séance corde", "Forme correcte.", "2026-01-08T10:00:00Z");

    importHistory(db, HISTORY, { eventKind: "import", source: "hermes" });

    expect(count(db, "forecast")).toBe(1);
    expect(count(db, "capture")).toBe(1);
    const forecast = db.prepare("SELECT title FROM forecast").get() as { title: string };
    expect(forecast.title).toBe("Semaine 2 en vue");
  });

  it("updates a session in place when the payload changes (upsert by date)", () => {
    const changed: CoachHistory = {
      ...HISTORY,
      sessions: HISTORY.sessions.map((s) =>
        s.date === "2025-11-20" ? { ...s, difficulty: 6.5 } : s,
      ),
    };
    importHistory(db, changed, { eventKind: "import", source: "hermes" });
    const row = db
      .prepare("SELECT difficulty FROM session WHERE date = '2025-11-20'")
      .get() as { difficulty: number | null };
    expect(row.difficulty).toBe(6.5);
    expect(count(db, "session")).toBe(7);
  });

  it("marks a planned session done once a session lands on its date (seed rows only)", () => {
    const withSession: CoachHistory = {
      ...HISTORY,
      sessions: [
        ...HISTORY.sessions,
        {
          date: "2026-01-09",
          duration_min: 28,
          difficulty: 5,
          activities: ["vélo 28 min"],
        } satisfies Session,
      ],
    };
    importHistory(db, withSession, { eventKind: "import", source: "hermes" });
    const planned = db
      .prepare("SELECT status FROM planned_session WHERE date = '2026-01-09'")
      .get() as { status: string };
    expect(planned.status).toBe("done");
  });

  it("preserves a coach override on a planned session across imports", () => {
    db.prepare(
      "UPDATE planned_session SET status = 'skipped', note = 'voyage', source = 'coach' WHERE date = '2026-01-12'",
    ).run();
    importHistory(db, HISTORY, { eventKind: "import", source: "hermes" });
    const row = db
      .prepare("SELECT status, note, source FROM planned_session WHERE date = '2026-01-12'")
      .get() as { status: string; note: string; source: string };
    expect(row).toMatchObject({ status: "skipped", note: "voyage", source: "coach" });
  });
});
