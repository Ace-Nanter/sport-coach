import type Database from "better-sqlite3";
import {
  addDays,
  daysBetween,
  isoWeekLabel,
  type TrainingDay,
} from "@/lib/dates";
import type { CoachHistory, Plan, ProgrammeWeek, Session, WeeklyStat, Manque } from "@/lib/history";
import type { Workout, WorkoutStep, Segment } from "@/lib/workout-data";

/**
 * Typed SQL query layer over the entity database. Every function takes the
 * database handle as its first argument so callers (pages, routes, tests)
 * stay in control of the connection.
 */

// --- programme ------------------------------------------------------------

export interface ProgramWeekRow {
  n: number;
  titre: string;
  focus: string | null;
  lundi: string;
  mercredi: string;
  vendredi: string;
}

export interface ProgramInfo {
  debut: string;
  weeks: number;
  statut: string;
  objectif: string;
  normMinPerWeek: number;
  sessionTargetMin: number;
  weekendOptional: boolean;
  shortCreneau: string;
  shortOption1: string;
  shortOption2: string;
  ropeStatus: string;
  cardioModes: string[];
  legRule: string;
  weekRows: ProgramWeekRow[];
}

export function getProgramInfo(db: Database.Database): ProgramInfo | null {
  const row = db
    .prepare("SELECT * FROM program WHERE id = 1")
    .get() as
    | {
        debut: string;
        weeks: number;
        statut: string;
        objectif: string;
        norm_min_per_week: number;
        session_target_min: number;
        weekend_optional: number;
        short_creneau: string;
        short_option_1: string;
        short_option_2: string;
        rope_status: string;
        cardio_modes: string;
        leg_rule: string;
      }
    | undefined;
  if (!row) return null;
  const weekRows = db
    .prepare("SELECT * FROM program_week WHERE program_id = 1 ORDER BY n")
    .all() as ProgramWeekRow[];
  return {
    debut: row.debut,
    weeks: row.weeks,
    statut: row.statut,
    objectif: row.objectif,
    normMinPerWeek: row.norm_min_per_week,
    sessionTargetMin: row.session_target_min,
    weekendOptional: row.weekend_optional === 1,
    shortCreneau: row.short_creneau,
    shortOption1: row.short_option_1,
    shortOption2: row.short_option_2,
    ropeStatus: row.rope_status,
    cardioModes: row.cardio_modes ? row.cardio_modes.split(", ") : [],
    legRule: row.leg_rule,
    weekRows,
  };
}

// --- history read model ----------------------------------------------------

interface SessionRow {
  id: number;
  date: string;
  duration_min: number;
  difficulty: number | null;
  notes: string | null;
  week: string | null;
  source: string;
  logged_at: string | null;
}

function sessionFromRow(db: Database.Database, row: SessionRow): Session {
  const metrics = db
    .prepare("SELECT key, value_num, value_text FROM metric WHERE session_id = ?")
    .all(row.id) as { key: string; value_num: number | null; value_text: string | null }[];

  const session: Session = {
    date: row.date,
    duration_min: row.duration_min,
    difficulty: row.difficulty,
    activities: (
      db
        .prepare("SELECT detail FROM session_activity WHERE session_id = ? ORDER BY position")
        .all(row.id) as { detail: string }[]
    ).map((a) => a.detail),
  };
  if (row.notes) session.notes = row.notes;
  if (row.week) session.week = row.week;
  if (row.logged_at) session.logged_at = row.logged_at;

  for (const metric of metrics) {
    if (metric.key === "zones" && metric.value_text) {
      try {
        session.zones = JSON.parse(metric.value_text) as Record<string, string>;
      } catch {
        // a malformed zones payload is skipped, never fatal
      }
      continue;
    }
    if (metric.value_num !== null) {
      if (metric.key === "hr_avg") session.hr_avg = metric.value_num;
      else if (metric.key === "hr_max") session.hr_max = metric.value_num;
      else if (metric.key === "kcal_active") session.kcal_active = metric.value_num;
      else if (metric.key === "jumps") session.jumps = metric.value_num;
    }
  }
  return session;
}

/** Standing conduct rules, carried over from the source history payload. */
const NEVER_ASK: string[] = ["douleur lombaire / dos", "poids"];

function weeklyStats(sessions: Session[]): WeeklyStat[] {
  const buckets = new Map<string, { totalMin: number; difficulties: number[] }>();
  for (const session of sessions) {
    const label = session.week ?? isoWeekLabel(session.date);
    const bucket = buckets.get(label) ?? { totalMin: 0, difficulties: [] };
    bucket.totalMin += session.duration_min ?? 0;
    if (typeof session.difficulty === "number") bucket.difficulties.push(session.difficulty);
    buckets.set(label, bucket);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, bucket]) => ({
      week,
      sessions: sessions.filter((s) => (s.week ?? isoWeekLabel(s.date)) === week).length,
      total_min: bucket.totalMin,
      avg_difficulty:
        bucket.difficulties.length > 0
          ? Math.round(
              (bucket.difficulties.reduce((acc, d) => acc + d, 0) / bucket.difficulties.length) *
                10,
            ) / 10
          : null,
    }));
}

/** Rebuild the full coach history shape from the entity tables. */
export function buildHistory(db: Database.Database): CoachHistory {
  const athlete = db
    .prepare("SELECT name, goal FROM athlete WHERE id = 1")
    .get() as { name: string; goal: string } | undefined;
  const info = getProgramInfo(db);

  const sessions = (
    db.prepare("SELECT * FROM session ORDER BY date").all() as SessionRow[]
  ).map((row) => sessionFromRow(db, row));

  const weeks: ProgrammeWeek[] = (info?.weekRows ?? []).map((row) => ({
    n: row.n,
    titre: row.titre,
    lundi: row.lundi,
    mercredi: row.mercredi,
    vendredi: row.vendredi,
  }));

  const plan: Plan = {
    norm_min_per_week: info?.normMinPerWeek ?? 3,
    session_target_min: info?.sessionTargetMin ?? 20,
    weekend_optional: info?.weekendOptional ?? true,
    cardio_modes: info?.cardioModes ?? [],
    rope: { statut: info?.ropeStatus ?? "" },
    short_session: {
      creneau: info?.shortCreneau ?? "",
      option_1: info?.shortOption1 ?? "",
      option_2: info?.shortOption2 ?? "",
    },
    programme: {
      debut: info?.debut ?? "",
      objectif: info?.objectif ?? "",
      semaines: weeks,
      echauffement: (
        db
          .prepare(
            "SELECT label FROM program_step WHERE program_id = 1 AND phase = 'echauffement' ORDER BY position",
          )
          .all() as { label: string }[]
      ).map((step) => step.label),
      regle_jambes: info?.legRule || undefined,
    },
  };

  const prs: Record<string, number> = {};
  for (const record of db
    .prepare("SELECT exercise, value, unit FROM personal_record")
    .all() as { exercise: string; value: number; unit: string }[]) {
    prs[record.unit ? `${record.exercise}_${record.unit}` : record.exercise] = record.value;
  }

  const manques: Manque[] = (
    db.prepare("SELECT date, day AS jour, reason AS raison FROM missed_session ORDER BY date").all() as {
      date: string;
      jour: string;
      raison: string;
    }[]
  ).map((row) => ({ date: row.date, jour: row.jour, raison: row.raison }));

  return {
    athlete: athlete?.name ?? "",
    goal: athlete?.goal ?? "",
    never_ask: NEVER_ASK,
    plan,
    sessions,
    prs,
    weekly: weeklyStats(sessions),
    manques,
  };
}

// --- workouts --------------------------------------------------------------

interface WorkoutRow {
  id: number;
  title: string;
  focus: string;
  estimated_min: number | null;
  notes: string | null;
}

function assembleWorkout(db: Database.Database, row: WorkoutRow): Workout {
  const steps = db
    .prepare(
      "SELECT phase, label, seconds FROM workout_step WHERE workout_id = ? ORDER BY position",
    )
    .all(row.id) as { phase: string; label: string; seconds: number | null }[];
  const segments = db
    .prepare(
      "SELECT label, seconds, kind, block, round FROM workout_segment WHERE workout_id = ? ORDER BY position",
    )
    .all(row.id) as {
    label: string;
    seconds: number;
    kind: string;
    block: string | null;
    round: string | null;
  }[];

  const mapStep = (step: { label: string; seconds: number | null }): WorkoutStep => ({
    label: step.label,
    seconds: step.seconds ?? undefined,
  });

  return {
    title: row.title,
    focus: row.focus,
    warmup: steps.filter((s) => s.phase === "warmup").map(mapStep),
    segments: segments.map((segment): Segment => {
      const out: Segment = {
        label: segment.label,
        seconds: segment.seconds,
        kind: segment.kind as Segment["kind"],
      };
      if (segment.block !== null) out.block = segment.block;
      if (segment.round !== null) out.round = segment.round;
      return out;
    }),
    cooldown: steps.filter((s) => s.phase === "cooldown").map(mapStep),
    notes: row.notes ?? undefined,
  };
}

export function getWorkoutFromDb(
  db: Database.Database,
  week: number,
  day: TrainingDay,
): Workout | null {
  const row = db
    .prepare("SELECT * FROM workout WHERE kind = 'program' AND week = ? AND day = ?")
    .get(week, day) as WorkoutRow | undefined;
  return row ? assembleWorkout(db, row) : null;
}

export function getShortWorkoutFromDb(db: Database.Database, id: number): Workout | null {
  const row = db
    .prepare("SELECT * FROM workout WHERE kind = 'short' AND short_id = ?")
    .get(id) as WorkoutRow | undefined;
  return row ? assembleWorkout(db, row) : null;
}

// --- week progress ----------------------------------------------------------

export interface WeekProgress {
  count: number;
  target: number;
  totalMin: number;
  avgDifficulty: number | null;
}

/**
 * Programme-week progress: sessions of the 7-day window anchored on the
 * programme start, against the weekly norm. Outside the programme window
 * (before the start, once it is over) this falls back to the ISO week.
 */
export function weekProgressFor(
  info: ProgramInfo,
  ymd: string,
  sessions: Session[],
): WeekProgress {
  const elapsed = daysBetween(ymd, info.debut);
  let inWeek: Session[];
  if (elapsed >= 0) {
    const week = Math.floor(elapsed / 7) + 1;
    if (week <= info.weeks) {
      const from = addDays(info.debut, (week - 1) * 7);
      const to = addDays(from, 7);
      inWeek = sessions.filter((s) => s.date >= from && s.date < to);
      return finishProgress(inWeek, info.normMinPerWeek);
    }
  }
  const label = isoWeekLabel(ymd);
  inWeek = sessions.filter((s) => (s.week ?? isoWeekLabel(s.date)) === label);
  return finishProgress(inWeek, info.normMinPerWeek);
}

function finishProgress(inWeek: Session[], target: number): WeekProgress {
  const rated = inWeek.filter((s) => typeof s.difficulty === "number");
  return {
    count: inWeek.length,
    target,
    totalMin: inWeek.reduce((acc, s) => acc + (s.duration_min ?? 0), 0),
    avgDifficulty:
      rated.length > 0
        ? Math.round(
            (rated.reduce((acc, s) => acc + (s.difficulty as number), 0) / rated.length) * 10,
          ) / 10
        : null,
  };
}

export function weekProgressFromDb(db: Database.Database, ymd: string): WeekProgress {
  const info = getProgramInfo(db);
  const sessions = (
    db.prepare("SELECT * FROM session ORDER BY date").all() as SessionRow[]
  ).map((row) => sessionFromRow(db, row));
  if (!info) return { count: 0, target: 3, totalMin: 0, avgDifficulty: null };
  return weekProgressFor(info, ymd, sessions);
}

// --- recent sessions --------------------------------------------------------

/** The n most recent sessions, newest first. */
export function lastSessions(db: Database.Database, n: number): Session[] {
  const rows = db
    .prepare("SELECT * FROM session ORDER BY date DESC LIMIT ?")
    .all(n) as SessionRow[];
  return rows.map((row) => sessionFromRow(db, row));
}

// --- forecast ---------------------------------------------------------------

export interface ForecastInput {
  horizonStart: string;
  horizonEnd?: string | null;
  title: string;
  body: string;
  payload?: unknown;
}

export interface ForecastRecord {
  id: number;
  generatedAt: string;
  horizonStart: string;
  horizonEnd: string | null;
  title: string;
  body: string;
  payload: unknown;
  status: string;
}

function forecastFromRow(row: {
  id: number;
  generated_at: string;
  horizon_start: string;
  horizon_end: string | null;
  title: string;
  body: string;
  payload_json: string | null;
  status: string;
}): ForecastRecord {
  let payload: unknown = null;
  if (row.payload_json) {
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      payload = null;
    }
  }
  return {
    id: row.id,
    generatedAt: row.generated_at,
    horizonStart: row.horizon_start,
    horizonEnd: row.horizon_end,
    title: row.title,
    body: row.body,
    payload,
    status: row.status,
  };
}

/**
 * Upsert by horizon_start and supersede every other active forecast: the
 * newest push is THE active one ("ce qui arrive").
 */
export function upsertForecast(
  db: Database.Database,
  input: ForecastInput,
  options: { now?: Date; source?: string } = {},
): ForecastRecord {
  const now = (options.now ?? new Date()).toISOString();
  const payloadJson = input.payload !== undefined ? JSON.stringify(input.payload) : null;

  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO forecast
         (generated_at, horizon_start, horizon_end, title, body, payload_json, status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
       ON CONFLICT (horizon_start) DO UPDATE SET
         generated_at = excluded.generated_at,
         horizon_end = excluded.horizon_end,
         title = excluded.title,
         body = excluded.body,
         payload_json = excluded.payload_json,
         status = 'active',
         updated_at = excluded.updated_at`,
    ).run(now, input.horizonStart, input.horizonEnd ?? null, input.title, input.body, payloadJson, now);

    db.prepare(
      `UPDATE forecast SET status = 'superseded', updated_at = ?
       WHERE status = 'active' AND horizon_start <> ?`,
    ).run(now, input.horizonStart);

    db.prepare(
      `INSERT INTO sync_event (kind, source, detail, sessions_touched, created_at)
       VALUES ('forecast', ?, ?, NULL, ?)`,
    ).run(options.source ?? "coach", `forecast ${input.horizonStart}: ${input.title}`, now);
  });
  run();

  const row = db
    .prepare("SELECT * FROM forecast WHERE horizon_start = ?")
    .get(input.horizonStart) as Parameters<typeof forecastFromRow>[0];
  return forecastFromRow(row);
}

export function getActiveForecast(db: Database.Database): ForecastRecord | null {
  const row = db
    .prepare(
      "SELECT * FROM forecast WHERE status = 'active' ORDER BY generated_at DESC, id DESC LIMIT 1",
    )
    .get() as Parameters<typeof forecastFromRow>[0] | undefined;
  return row ? forecastFromRow(row) : null;
}

// --- planned sessions --------------------------------------------------------

export type PlannedStatus = "planned" | "done" | "skipped";

export interface PlannedOverrideInput {
  title?: string | null;
  prescription?: string | null;
  status?: PlannedStatus;
  note?: string | null;
}

export interface PlannedResolved {
  date: string;
  status: PlannedStatus;
  source: string;
  title: string | null;
  prescription: string | null;
  note: string | null;
  workoutId: number | null;
  week: number | null;
  day: string | null;
  estimatedMin: number | null;
}

interface PlannedRow {
  date: string;
  workout_id: number | null;
  status: string;
  source: string;
  title: string | null;
  prescription: string | null;
  note: string | null;
}

function resolvePlanned(db: Database.Database, row: PlannedRow): PlannedResolved {
  const workout = row.workout_id
    ? (db
        .prepare("SELECT week, day, title, estimated_min FROM workout WHERE id = ?")
        .get(row.workout_id) as {
        week: number;
        day: string;
        title: string;
        estimated_min: number | null;
      } | undefined)
    : undefined;
  const weekRow =
    workout && workout.week
      ? (db
          .prepare("SELECT * FROM program_week WHERE program_id = 1 AND n = ?")
          .get(workout.week) as ProgramWeekRow | undefined)
      : undefined;

  const fallback =
    workout && weekRow
      ? (weekRow[workout.day as "lundi" | "mercredi" | "vendredi"] ?? null)
      : null;

  return {
    date: row.date,
    status: row.status as PlannedStatus,
    source: row.source,
    title: row.title ?? workout?.title ?? null,
    prescription: row.prescription ?? fallback,
    note: row.note,
    workoutId: row.workout_id,
    week: workout?.week ?? null,
    day: workout?.day ?? null,
    estimatedMin: workout?.estimated_min ?? null,
  };
}

export function getPlannedForDate(db: Database.Database, ymd: string): PlannedResolved | null {
  const row = db
    .prepare("SELECT * FROM planned_session WHERE date = ?")
    .get(ymd) as PlannedRow | undefined;
  return row ? resolvePlanned(db, row) : null;
}

export function getNextPlanned(db: Database.Database, ymd: string): PlannedResolved | null {
  const row = db
    .prepare("SELECT * FROM planned_session WHERE date > ? ORDER BY date LIMIT 1")
    .get(ymd) as PlannedRow | undefined;
  return row ? resolvePlanned(db, row) : null;
}

/** Coach override of a planned slot (upsert by date; source becomes 'coach'). */
export function upsertPlannedOverride(
  db: Database.Database,
  date: string,
  input: PlannedOverrideInput,
  options: { now?: Date; source?: string } = {},
): PlannedResolved {
  const now = (options.now ?? new Date()).toISOString();
  const run = db.transaction(() => {
    const existing = db
      .prepare("SELECT * FROM planned_session WHERE date = ?")
      .get(date) as PlannedRow | undefined;
    if (existing) {
      db.prepare(
        `UPDATE planned_session
         SET title = ?, prescription = ?, status = ?, note = ?, source = 'coach', updated_at = ?
         WHERE date = ?`,
      ).run(
        input.title !== undefined ? input.title : existing.title,
        input.prescription !== undefined ? input.prescription : existing.prescription,
        input.status ?? existing.status,
        input.note !== undefined ? input.note : existing.note,
        now,
        date,
      );
    } else {
      db.prepare(
        `INSERT INTO planned_session
           (date, workout_id, status, source, title, prescription, note, updated_at)
         VALUES (?, NULL, ?, 'coach', ?, ?, ?, ?)`,
      ).run(
        date,
        input.status ?? "planned",
        input.title ?? null,
        input.prescription ?? null,
        input.note ?? null,
        now,
      );
    }
    db.prepare(
      `INSERT INTO sync_event (kind, source, detail, sessions_touched, created_at)
       VALUES ('planned', ?, ?, NULL, ?)`,
    ).run(options.source ?? "coach", `override ${date}`, now);
  });
  run();
  return getPlannedForDate(db, date)!;
}

// --- captures ----------------------------------------------------------------

export interface AnalyzedCapture {
  id: number;
  filePath: string;
  takenOn: string | null;
  label: string | null;
  analysisText: string;
}

/** Latest captures carrying a text analysis, newest first. */
export function getRecentAnalyzedCaptures(
  db: Database.Database,
  limit: number,
): AnalyzedCapture[] {
  const rows = db
    .prepare(
      `SELECT id, file_path, taken_on, label, analysis_text FROM capture
       WHERE analysis_text IS NOT NULL AND analysis_text <> ''
       ORDER BY COALESCE(taken_on, created_at) DESC, id DESC
       LIMIT ?`,
    )
    .all(limit) as {
    id: number;
    file_path: string;
    taken_on: string | null;
    label: string | null;
    analysis_text: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    filePath: row.file_path,
    takenOn: row.taken_on,
    label: row.label,
    analysisText: row.analysis_text,
  }));
}

// --- health / audit ----------------------------------------------------------

export function schemaVersion(db: Database.Database): number {
  return db.pragma("user_version", { simple: true }) as number;
}

export function sessionsCount(db: Database.Database): number {
  return (db.prepare("SELECT COUNT(*) AS c FROM session").get() as { c: number }).c;
}

export function lastImportAt(db: Database.Database): string | null {
  const row = db
    .prepare(
      "SELECT created_at FROM sync_event WHERE kind IN ('seed', 'import') ORDER BY id DESC LIMIT 1",
    )
    .get() as { created_at: string } | undefined;
  return row?.created_at ?? null;
}
