import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeCoachDb, getDb } from "@/lib/db";
import {
  SHORT_WORKOUTS,
  WORKOUTS,
  getShortWorkout,
  getWorkout,
  type Segment,
  type Workout,
} from "@/lib/workouts";

// Workouts live in SQLite now: bootstrap a seeded database once, then check
// both the static reference data (seed source) and the DB-backed getters.

let tmpDir: string;

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-workouts-test-"));
  process.env.COACH_DB_PATH = path.join(tmpDir, "app.db");
  getDb();
});

afterAll(() => {
  closeCoachDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const DAYS = ["lundi", "mercredi", "vendredi"] as const;

function allWorkouts(): { week: number; day: string; workout: Workout }[] {
  const out: { week: number; day: string; workout: Workout }[] = [];
  for (let week = 1; week <= 6; week++) {
    for (const day of DAYS) {
      out.push({ week, day, workout: WORKOUTS[week][day] });
    }
  }
  return out;
}

describe("WORKOUTS coverage", () => {
  it("encodes all 6 weeks x 3 days, and the DB returns the same 18", () => {
    for (let week = 1; week <= 6; week++) {
      expect(WORKOUTS[week]).toBeDefined();
      for (const day of DAYS) {
        expect(WORKOUTS[week][day]).toBeDefined();
      }
    }
    expect(allWorkouts()).toHaveLength(18);

    // Every program workout round-trips through the database.
    for (let week = 1; week <= 6; week++) {
      for (const day of DAYS) {
        expect(getWorkout(week, day)).toEqual(WORKOUTS[week][day]);
      }
    }
    expect(getWorkout(7, "lundi")).toBeNull();
  });

  it("gives every workout a title and a focus", () => {
    for (const { workout } of allWorkouts()) {
      expect(workout.title.trim().length).toBeGreaterThan(3);
      expect(workout.focus.trim().length).toBeGreaterThan(3);
    }
  });

  it("keeps every segment strictly positive and labelled", () => {
    for (const { week, day, workout } of allWorkouts()) {
      expect(workout.segments.length, `W${week} ${day} segments`).toBeGreaterThan(0);
      for (const seg of workout.segments) {
        expect(seg.seconds, `W${week} ${day} "${seg.label}"`).toBeGreaterThan(0);
        expect(seg.label.trim().length).toBeGreaterThan(0);
        expect(["effort", "repos", "transition"]).toContain(seg.kind);
      }
      for (const step of [...workout.warmup, ...workout.cooldown]) {
        expect(step.seconds ?? 0).toBeGreaterThan(0);
        expect(step.label.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("uses the 7-step reference warm-up on rope days that prescribe one", () => {
    expect(WORKOUTS[1]["lundi"].warmup).toHaveLength(7);
    expect(WORKOUTS[2]["vendredi"].warmup).toHaveLength(7);
    // Vélo days have no prescribed warm-up in the programme text.
    expect(WORKOUTS[1]["vendredi"].warmup).toHaveLength(0);
  });
});

describe("week 1 lundi (mission fidelity example)", () => {
  const w = WORKOUTS[1]["lundi"];

  it("is 6 x 20 s rope efforts with 40 s recoveries", () => {
    expect(w.segments).toHaveLength(12);
    const efforts = w.segments.filter((s) => s.kind === "effort");
    const rests = w.segments.filter((s) => s.kind === "repos");
    expect(efforts).toHaveLength(6);
    expect(rests).toHaveLength(6);
    expect(efforts.every((s: Segment) => s.seconds === 20 && /corde/i.test(s.label))).toBe(true);
    expect(rests.every((s: Segment) => s.seconds === 40)).toBe(true);
    expect(w.segments[0].kind).toBe("effort");
    expect(w.segments[1].kind).toBe("repos");
  });

  it("ends with a 2-minute cool-down", () => {
    expect(w.cooldown).toHaveLength(1);
    expect(w.cooldown[0].seconds).toBe(120);
  });
});

describe("circuits and continuous blocks", () => {
  it("expands week 1 mercredi into 3 labelled rounds of 8 segments", () => {
    const w = WORKOUTS[1]["mercredi"];
    expect(w.segments).toHaveLength(24);
    for (let r = 1; r <= 3; r++) {
      const round = w.segments.filter((s) => s.round === `Tour ${r}/3`);
      expect(round).toHaveLength(8);
      expect(round.filter((s) => s.kind === "effort").every((s) => s.seconds === 40)).toBe(true);
      expect(round.at(-1)).toMatchObject({ kind: "repos", seconds: 60 });
    }
  });

  it("expands week 2 vendredi into 3 rope blocks of 3 min with 90 s recovery", () => {
    const w = WORKOUTS[2]["vendredi"];
    expect(w.segments).toHaveLength(6);
    expect(w.segments.filter((s) => s.kind === "effort").every((s) => s.seconds === 180)).toBe(true);
    expect(w.segments.filter((s) => s.kind === "repos").every((s) => s.seconds === 90)).toBe(true);
  });

  it("keeps exactly one recovery between the two 5-minute blocks of week 3 vendredi", () => {
    const w = WORKOUTS[3]["vendredi"];
    expect(w.segments).toHaveLength(3);
    expect(w.segments.map((s) => s.kind)).toEqual(["effort", "repos", "effort"]);
    expect(w.segments[0]).toMatchObject({ seconds: 300 });
    expect(w.segments[1]).toMatchObject({ seconds: 120 });
  });

  it("runs week 5 vendredi as 20 continuous 40/20 cycles", () => {
    const w = WORKOUTS[5]["vendredi"];
    expect(w.segments).toHaveLength(40);
    expect(w.segments.filter((s) => s.kind === "effort").every((s) => s.seconds === 40)).toBe(true);
    expect(w.segments.filter((s) => s.kind === "repos").every((s) => s.seconds === 20)).toBe(true);
  });
});

describe("short sessions", () => {
  it("offers exactly the 2 short-session options, readable from the DB", () => {
    expect(SHORT_WORKOUTS).toHaveLength(2);
    expect(getShortWorkout(1)).toEqual(SHORT_WORKOUTS[0].workout);
    expect(getShortWorkout(2)).toEqual(SHORT_WORKOUTS[1].workout);
    expect(getShortWorkout(3)).toBeNull();
  });

  it("structures the bodyweight circuit as 3 rounds with 1 min between rounds", () => {
    const w = getShortWorkout(1)!;
    expect(w.warmup).toHaveLength(1);
    expect(w.warmup[0]).toMatchObject({ seconds: 120 });
    expect(w.segments.filter((s) => s.kind === "effort").every((s) => s.seconds === 40)).toBe(true);
    for (let r = 1; r <= 3; r++) {
      const round = w.segments.filter((s) => s.round === `Tour ${r}/3`);
      expect(round.length).toBeGreaterThan(4);
    }
    expect(w.cooldown[0]).toMatchObject({ seconds: 120 });
  });

  it("structures shadow boxing as 6 x 60 s / 30 s", () => {
    const w = getShortWorkout(2)!;
    expect(w.segments).toHaveLength(12);
    expect(w.segments.filter((s) => s.kind === "effort")).toHaveLength(6);
    expect(w.segments.filter((s) => s.kind === "repos").every((s) => s.seconds === 30)).toBe(true);
    expect(w.segments.some((s) => /jab/i.test(s.label))).toBe(true);
  });
});
