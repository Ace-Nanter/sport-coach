/**
 * Runtime workout access. The static reference data lives in workout-data.ts
 * (it feeds the seed); these getters read the seeded SQLite database — the
 * runner reads its segments from there.
 */
import type { TrainingDay } from "@/lib/program";
import { getDb } from "@/lib/db";
import { getShortWorkoutFromDb, getWorkoutFromDb } from "@/lib/queries";
import type { Workout } from "@/lib/workout-data";

export type { SegmentKind, Segment, WorkoutStep, Workout, ShortWorkout } from "@/lib/workout-data";
export {
  COOLDOWN_STEPS,
  SHORT_WORKOUTS,
  WARMUP_STEPS,
  WEEK_FOCUS,
  WORKOUTS,
} from "@/lib/workout-data";

export function getWorkout(week: number, day: TrainingDay): Workout | null {
  return getWorkoutFromDb(getDb(), week, day);
}

export function getShortWorkout(id: number): Workout | null {
  return getShortWorkoutFromDb(getDb(), id);
}
