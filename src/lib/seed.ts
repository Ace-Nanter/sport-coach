import type Database from "better-sqlite3";
import { addDays, frenchDay, type TrainingDay } from "@/lib/dates";
import { SHORT_WORKOUTS, WEEK_FOCUS, WORKOUTS } from "@/lib/workout-data";

/**
 * Seeds the workout catalogue (18 program workouts + 2 short sessions with
 * their steps and segments) from the static reference data, and materialises
 * one planned_session row per training day of the programme window.
 * Everything upserts; coach overrides on planned_session are preserved
 * (INSERT .. ON CONFLICT DO NOTHING).
 */

export interface SeedResult {
  workouts: number;
  steps: number;
  segments: number;
  planned: number;
}

const TRAINING_DAYS: readonly TrainingDay[] = ["lundi", "mercredi", "vendredi"];

/** "~17 min au total." → 17. */
function parseEstimatedMin(notes: string | undefined, computedSeconds: number): number {
  if (notes) {
    const match = notes.match(/~\s*(\d+)\s*min/);
    if (match) return Number(match[1]);
  }
  return Math.round(computedSeconds / 60);
}

function workoutSeconds(
  warmup: { seconds?: number }[],
  segments: { seconds: number }[],
  cooldown: { seconds?: number }[],
): number {
  return (
    warmup.reduce((acc, step) => acc + (step.seconds ?? 0), 0) +
    segments.reduce((acc, seg) => acc + seg.seconds, 0) +
    cooldown.reduce((acc, step) => acc + (step.seconds ?? 0), 0)
  );
}

export function seedWorkouts(
  db: Database.Database,
  options: { now?: Date } = {},
): SeedResult {
  const now = (options.now ?? new Date()).toISOString();

  const run = db.transaction(() => {
    const upsertProgramWorkout = db.prepare(
      `INSERT INTO workout (kind, week, day, short_id, title, focus, estimated_min, notes, updated_at)
       VALUES ('program', ?, ?, NULL, ?, ?, ?, ?, ?)
       ON CONFLICT (week, day) DO UPDATE SET
         title = excluded.title, focus = excluded.focus,
         estimated_min = excluded.estimated_min, notes = excluded.notes,
         updated_at = excluded.updated_at`,
    );
    const upsertShortWorkout = db.prepare(
      `INSERT INTO workout (kind, week, day, short_id, title, focus, estimated_min, notes, updated_at)
       VALUES ('short', NULL, NULL, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (short_id) DO UPDATE SET
         title = excluded.title, focus = excluded.focus,
         estimated_min = excluded.estimated_min, notes = excluded.notes,
         updated_at = excluded.updated_at`,
    );
    const workoutId = db.prepare(
      "SELECT id FROM workout WHERE kind = 'program' AND week = ? AND day = ?",
    );
    const shortId = db.prepare("SELECT id FROM workout WHERE kind = 'short' AND short_id = ?");
    const deleteSteps = db.prepare("DELETE FROM workout_step WHERE workout_id = ?");
    const deleteSegments = db.prepare("DELETE FROM workout_segment WHERE workout_id = ?");
    const insertStep = db.prepare(
      `INSERT INTO workout_step (workout_id, phase, position, label, seconds)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const insertSegment = db.prepare(
      `INSERT INTO workout_segment (workout_id, position, label, seconds, kind, block, round)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );

    let workouts = 0;
    let steps = 0;
    let segments = 0;

    const store = (id: number, workout: {
      warmup: { label: string; seconds?: number }[];
      segments: {
        label: string;
        seconds: number;
        kind: string;
        block?: string;
        round?: string;
      }[];
      cooldown: { label: string; seconds?: number }[];
    }): void => {
      deleteSteps.run(id);
      workout.warmup.forEach((step, index) => {
        insertStep.run(id, "warmup", index + 1, step.label, step.seconds ?? null);
        steps++;
      });
      workout.cooldown.forEach((step, index) => {
        insertStep.run(id, "cooldown", index + 1, step.label, step.seconds ?? null);
        steps++;
      });
      deleteSegments.run(id);
      workout.segments.forEach((segment, index) => {
        insertSegment.run(
          id,
          index + 1,
          segment.label,
          segment.seconds,
          segment.kind,
          segment.block ?? null,
          segment.round ?? null,
        );
        segments++;
      });
    };

    for (const week of [1, 2, 3, 4, 5, 6] as const) {
      for (const day of TRAINING_DAYS) {
        const workout = WORKOUTS[week]?.[day];
        if (!workout) continue;
        const total = workoutSeconds(workout.warmup, workout.segments, workout.cooldown);
        upsertProgramWorkout.run(
          week,
          day,
          workout.title,
          workout.focus,
          parseEstimatedMin(workout.notes, total),
          workout.notes ?? null,
          now,
        );
        const id = (workoutId.get(week, day) as { id: number }).id;
        store(id, workout);
        workouts++;
      }
    }

    for (const short of SHORT_WORKOUTS) {
      const workout = short.workout;
      const total = workoutSeconds(workout.warmup, workout.segments, workout.cooldown);
      upsertShortWorkout.run(
        short.id,
        workout.title,
        workout.focus,
        parseEstimatedMin(undefined, total),
        workout.notes ?? null,
        now,
      );
      const id = (shortId.get(short.id) as { id: number }).id;
      store(id, workout);
      workouts++;
    }

    // --- planned sessions: one per training day inside the programme ---
    let planned = 0;
    const program = db
      .prepare("SELECT debut, weeks FROM program WHERE id = 1")
      .get() as { debut: string; weeks: number } | undefined;
    if (program) {
      const insertPlanned = db.prepare(
        `INSERT INTO planned_session (date, workout_id, status, source, updated_at)
         VALUES (?, ?, ?, 'seed', ?)
         ON CONFLICT (date) DO NOTHING`,
      );
      const sessionOn = db.prepare("SELECT 1 FROM session WHERE date = ?");
      for (let offset = 0; offset < program.weeks * 7; offset++) {
        const ymd = addDays(program.debut, offset);
        const day = frenchDay(ymd) as TrainingDay;
        if (!TRAINING_DAYS.includes(day)) continue;
        const week = Math.floor(offset / 7) + 1;
        const found = workoutId.get(week, day) as { id: number } | undefined;
        const status = sessionOn.get(ymd) ? "done" : "planned";
        insertPlanned.run(ymd, found?.id ?? null, status, now);
        planned++;
      }
    }

    return { workouts, steps, segments, planned };
  });

  return run();
}

/** Focus label of a programme week (static reference data). */
export function weekFocus(n: number): string | null {
  return WEEK_FOCUS[n] ?? null;
}
