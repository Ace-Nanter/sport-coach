import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeCoachDb, getDb } from "@/lib/db";
import { getHistory, type Session } from "@/lib/history";
import {
  dayPlan,
  difficultyLabel,
  formatFrenchDate,
  frenchDay,
  isoWeekLabel,
  loadRule,
  parisYMD,
  programLength,
  programStart,
  programWeek,
  weekProgress,
} from "@/lib/program";

// Programme data now lives in SQLite: bootstrap a seeded database once.
let tmpDir: string;

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-program-test-"));
  process.env.COACH_DB_PATH = path.join(tmpDir, "app.db");
  getDb();
});

afterAll(() => {
  closeCoachDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function mkSession(date: string, difficulty: number | null, durationMin = 20): Session {
  return { date, duration_min: durationMin, difficulty, activities: [] };
}

const history = getHistory().history;
const week1 = programWeek("2026-01-05");
const week6 = programWeek("2026-02-10");

describe("parisYMD", () => {
  it("computes the calendar day in Europe/Paris", () => {
    // 2026-01-05T23:30Z is already 2026-01-06 in Paris (CET, UTC+1).
    expect(parisYMD(new Date(Date.UTC(2026, 0, 5, 23, 30)))).toBe("2026-01-06");
  });
});

describe("programWeek", () => {
  it("starts on 2026-01-05 (programStart)", () => {
    expect(programStart()).toBe("2026-01-05");
    expect(programLength()).toBe(6);
  });

  it("is week 1 on 2026-01-05", () => {
    expect(week1).toMatchObject({
      phase: "active",
      week: 1,
      title: "Reprise — remettre les tissus en route",
    });
  });

  it("is still week 1 on the Sunday that closes the first programme week", () => {
    expect(programWeek("2026-01-11")).toMatchObject({ phase: "active", week: 1 });
    expect(programWeek("2026-01-12")).toMatchObject({ phase: "active", week: 2 });
  });

  it("is week 6 on 2026-02-10", () => {
    expect(week6).toMatchObject({ phase: "active", week: 6, title: "Affûtage — arriver frais" });
  });

  it("is done after the programme and not started before it", () => {
    expect(programWeek("2026-01-04").phase).toBe("before");
    expect(programWeek("2026-02-15").phase).toBe("active");
    expect(programWeek("2026-02-16").phase).toBe("done");
  });
});

describe("frenchDay / formatFrenchDate", () => {
  it("maps dates to French weekday names", () => {
    expect(frenchDay("2026-01-07")).toBe("mercredi");
    expect(frenchDay("2026-01-05")).toBe("lundi");
    expect(frenchDay("2026-01-10")).toBe("samedi");
  });

  it("formats a long French date without a year", () => {
    expect(formatFrenchDate("2026-01-05")).toBe("lundi 5 janvier");
  });
});

describe("isoWeekLabel", () => {
  it("labels ISO weeks (Monday-based) like the coach history", () => {
    expect(isoWeekLabel("2026-01-05")).toBe("2026-W02");
    // Monday 2026-01-05 opens the same ISO week as Wednesday 2026-01-07.
    expect(isoWeekLabel("2026-01-07")).toBe("2026-W02");
    expect(isoWeekLabel("2026-01-04")).toBe("2026-W01");
    expect(isoWeekLabel("2026-01-11")).toBe("2026-W02");
    expect(isoWeekLabel("2026-01-12")).toBe("2026-W03");
  });
});

describe("dayPlan", () => {
  it("returns the Monday prescription verbatim on day one", () => {
    const plan = dayPlan("2026-01-05");
    expect(plan).toMatchObject({ kind: "training", week: 1, day: "lundi" });
    if (plan.kind === "training") {
      expect(plan.prescription).toContain("6 × 20 s corde / 40 s récup");
    }
  });

  it("maps the Monday of week 2 to its own prescription", () => {
    const plan = dayPlan("2026-01-12");
    expect(plan).toMatchObject({ kind: "training", week: 2, day: "lundi" });
    if (plan.kind === "training") {
      expect(plan.prescription).toContain("8 × 30 s corde / 30 s récup");
    }
  });

  it("says rest on Thursday and points to tomorrow's session", () => {
    const plan = dayPlan("2026-01-08");
    expect(plan.kind).toBe("rest");
    if (plan.kind === "rest") {
      expect(plan.next).toMatchObject({ ymd: "2026-01-09", day: "vendredi", week: 1 });
      expect(plan.message).toContain("Repos");
      expect(plan.message).toContain("demain");
      expect(plan.message).toContain("3 × 20 min");
    }
  });

  it("crosses the week boundary when the next session is next week", () => {
    const plan = dayPlan("2026-01-10");
    expect(plan.kind).toBe("rest");
    if (plan.kind === "rest") {
      expect(plan.next).toMatchObject({ ymd: "2026-01-12", day: "lundi", week: 2 });
    }
  });

  it("knows the programme is off outside its window", () => {
    expect(dayPlan("2025-12-28").kind).toBe("offprogram");
    expect(dayPlan("2026-02-20").kind).toBe("offprogram");
  });
});

describe("loadRule", () => {
  it("prescribes recovery when the last session is <5 days old and felt >=7", () => {
    const v = loadRule("2026-01-05", [mkSession("2026-01-01", 7.5)], week1);
    expect(v.kind).toBe("recuperation");
    expect(v.message).toContain("110-130");
    expect(v.message).toContain("7,5");
  });

  it("prescribes a normal session for difficulty 4 to 6.5", () => {
    expect(loadRule("2026-01-05", [mkSession("2026-01-01", 5)], week1).kind).toBe("normale");
    expect(loadRule("2026-01-05", [mkSession("2026-01-01", 6.5)], week1).kind).toBe("normale");
  });

  it("suggests adding load when the last session felt <4", () => {
    const v = loadRule("2026-01-05", [mkSession("2026-01-01", 3.5)], week1);
    expect(v.kind).toBe("progression");
    expect(v.message).toContain("résistance");
  });

  it("switches to reprise as soon as the 5-day window closes", () => {
    const v = loadRule("2026-01-05", [mkSession("2025-12-31", 7.5)], week1);
    expect(v.kind).toBe("reprise");
    expect(v.message).toContain("semaine 1");
  });

  it("is reprise (no catch-up talk) beyond 5 days, whatever the difficulty", () => {
    const v = loadRule("2026-01-05", [mkSession("2025-12-29", 7.5)], week1);
    expect(v.kind).toBe("reprise");
    expect(v.message).toContain("7 j");
    expect(v.message).toContain("semaine 1");
    expect(v.message).not.toContain("110-130");
  });

  it("shows reprise when the last session is 10 days old", () => {
    const v = loadRule("2026-01-05", [mkSession("2025-12-26", 7.5)], week1);
    expect(v.kind).toBe("reprise");
    expect(v.message).toContain("10 j");
  });

  it("is reprise when there is no session at all", () => {
    const v = loadRule("2026-01-05", [], week1);
    expect(v.kind).toBe("reprise");
    expect(v.message).toContain("Aucune séance");
  });

  it("treats an unrated (<5 days) session as a normal one, never as easy", () => {
    const v = loadRule("2026-01-05", [mkSession("2026-01-01", null)], week1);
    expect(v.kind).toBe("normale");
    expect(v.message).toContain("non chiffrée");
    expect(v.message).not.toContain("résistance");
  });

  it("on the demo history, day one is a normal session (same-day rope session, unrated)", () => {
    const v = loadRule("2026-01-05", history.sessions, week1);
    expect(v.kind).toBe("normale");
    expect(v.message).toContain("0 j");
    expect(v.message).toContain("non chiffrée");
  });
});

describe("weekProgress", () => {
  it("counts sessions against the weekly norm of 3", () => {
    const p = weekProgress("2026-01-05", []);
    expect(p).toMatchObject({ count: 0, target: 3, totalMin: 0, avgDifficulty: null });
  });

  it("only counts sessions of the current programme week (7-day window)", () => {
    const sessions = [
      mkSession("2025-12-31", 5, 30), // before the programme window
      mkSession("2026-01-05", 5, 20),
      mkSession("2026-01-08", 6, 25),
    ];
    const p = weekProgress("2026-01-05", sessions);
    expect(p).toMatchObject({ count: 2, target: 3, totalMin: 45, avgDifficulty: 5.5 });
  });

  it("averages only the sessions with a rated difficulty", () => {
    const sessions = [
      mkSession("2026-01-05", null, 17),
      mkSession("2026-01-07", 6, 30),
    ];
    const p = weekProgress("2026-01-05", sessions);
    expect(p).toMatchObject({ count: 2, totalMin: 47, avgDifficulty: 6 });
  });

  it("counts the day-one rope session from the demo history: 1 session, 17 min, no average", () => {
    const p = weekProgress("2026-01-05", history.sessions);
    expect(p.count).toBe(1);
    expect(p.totalMin).toBe(17);
    expect(p.avgDifficulty).toBeNull();
  });

  it("still shows 1/3 · 17 min later in the opening programme week", () => {
    // 2026-01-09 is inside programme week 1 (2026-01-05 .. 2026-01-11),
    // the week that contains the 2026-01-05 session.
    const p = weekProgress("2026-01-09", history.sessions);
    expect(p).toEqual({ count: 1, target: 3, totalMin: 17, avgDifficulty: null });
  });
});

describe("difficultyLabel", () => {
  it("formats a felt difficulty and renders an unrated one as a dash", () => {
    expect(difficultyLabel(7.5)).toBe("7,5/10");
    expect(difficultyLabel(4)).toBe("4/10");
    expect(difficultyLabel(null)).toBe("—");
  });
});
