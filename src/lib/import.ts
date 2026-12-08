import type Database from "better-sqlite3";
import { isoWeekLabel } from "@/lib/dates";
import { WEEK_FOCUS } from "@/lib/workout-data";
import type { CoachHistory } from "@/lib/history";

/**
 * Import of a full coach history payload (the external history.json
 * shape) into the entity database. Everything is upserted by natural keys
 * (session date, planned date, exercise, activity slug…) so re-imports are
 * idempotent, and rows owned by the app (captures, forecasts, coach-planned
 * overrides) are never touched nor deleted.
 */

export interface ImportOptions {
  now?: Date;
  /** Who sent this payload (audit trail). */
  source?: string;
  /** 'seed' for the bundled bootstrap copy, 'import' for a /api/sync push. */
  eventKind?: "seed" | "import";
}

export interface ImportResult {
  sessions: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Keys of a source session that live as real columns, not metrics. */
const SESSION_COLUMN_KEYS = new Set([
  "date",
  "duration_min",
  "difficulty",
  "activities",
  "notes",
  "week",
  "logged_at",
]);

function isoNow(now?: Date): string {
  return (now ?? new Date()).toISOString();
}

/** Lowercase + accent-free version of a French activity line. */
function normalizeFr(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Activity catalogue matching, most specific patterns first. */
const ACTIVITY_RULES: { slug: string; label: string; pattern: RegExp }[] = [
  { slug: "circuit", label: "Circuit", pattern: /circuit/ },
  { slug: "shadow-boxing", label: "Shadow boxing", pattern: /shadow/ },
  { slug: "mountain-climbers", label: "Mountain climbers", pattern: /mountain climber/ },
  { slug: "skater-hops", label: "Skater hops", pattern: /skater/ },
  { slug: "sit-to-stand", label: "Sit-to-stand", pattern: /sit-to-stand/ },
  { slug: "step-touch", label: "Step-touch", pattern: /step-touch/ },
  { slug: "montees-de-genoux", label: "Montées de genoux", pattern: /montees de genoux/ },
  { slug: "corde", label: "Corde à sauter", pattern: /corde/ },
  { slug: "velo", label: "Vélo", pattern: /velo/ },
  { slug: "pompes", label: "Pompes", pattern: /pompes/ },
  { slug: "planche", label: "Planche", pattern: /planche/ },
  { slug: "etirements", label: "Étirements", pattern: /etirements/ },
  { slug: "abdos", label: "Abdos", pattern: /abdos/ },
  { slug: "squats", label: "Squats", pattern: /squats/ },
  { slug: "fentes", label: "Fentes", pattern: /fentes/ },
  { slug: "gainage", label: "Gainage", pattern: /gainage/ },
];

function slugify(text: string): string {
  return normalizeFr(text)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "activite";
}

function matchActivity(detail: string): { slug: string; label: string } {
  const normalized = normalizeFr(detail);
  for (const rule of ACTIVITY_RULES) {
    if (rule.pattern.test(normalized)) {
      return { slug: rule.slug, label: rule.label };
    }
  }
  const words = detail.trim().split(/\s+/).slice(0, 3).join(" ");
  return { slug: slugify(words), label: words };
}

/** "2 séries" → 2. */
function parseSets(detail: string): number | null {
  const match = normalizeFr(detail).match(/(\d+)\s*series/);
  return match ? Number(match[1]) : null;
}

/** "16:30" → 990 s, "30 min" → 1800 s. */
function parseSeconds(detail: string): number | null {
  const clock = detail.match(/(\d{1,3}):(\d{2})/);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const minutes = normalizeFr(detail).match(/(\d+)\s*min\b/);
  if (minutes) return Number(minutes[1]) * 60;
  return null;
}

/** "15 pompes" → 15, "pompes 20 + 10" → 20, "30 abdos" → 30. */
function parseReps(detail: string): number | null {
  const normalized = normalizeFr(detail);
  const before = normalized.match(/(\d+)\s+(?:pompes|abdos|squats)\b/);
  if (before) return Number(before[1]);
  const after = normalized.match(/(?:pompes|abdos|squats)\s+(\d+)\b/);
  if (after) return Number(after[1]);
  return null;
}

interface MetricEntry {
  key: string;
  valueNum: number | null;
  valueText: string | null;
}

/** Every non-column field of a source session becomes a metric row. */
function collectMetrics(raw: Record<string, unknown>): MetricEntry[] {
  const out: MetricEntry[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (SESSION_COLUMN_KEYS.has(key)) continue;
    if (typeof value === "number" && Number.isFinite(value)) {
      out.push({ key, valueNum: value, valueText: null });
    } else if (typeof value === "string" && value.length > 0) {
      out.push({ key, valueNum: null, valueText: value });
    } else if (value !== null && typeof value === "object") {
      out.push({ key, valueNum: null, valueText: JSON.stringify(value) });
    }
  }
  return out;
}

/**
 * Upsert a full history payload. Returns the number of sessions carried by
 * the payload. Never deletes captures, forecasts or coach-planned rows.
 */
export function importHistory(
  db: Database.Database,
  payload: CoachHistory,
  options: ImportOptions = {},
): ImportResult {
  const now = isoNow(options.now);
  const kind = options.eventKind ?? "import";
  const source = options.source ?? (kind === "seed" ? "bundled" : "hermes");

  const run = db.transaction(() => {
    // --- athlete (singleton) ---
    db.prepare(
      `INSERT INTO athlete (id, name, goal, timezone, updated_at)
       VALUES (1, ?, ?, 'Europe/Paris', ?)
       ON CONFLICT (id) DO UPDATE SET
         name = excluded.name, goal = excluded.goal, updated_at = excluded.updated_at`,
    ).run(payload.athlete, payload.goal, now);

    // --- program (singleton) + weeks + reference steps ---
    const plan = payload.plan;
    const programme = plan.programme;
    db.prepare(
      `INSERT INTO program (
         id, debut, weeks, objectif, statut, norm_min_per_week, session_target_min,
         weekend_optional, cardio_modes, rope_status, short_creneau, short_option_1,
         short_option_2, leg_rule, updated_at
       ) VALUES (1, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         debut = excluded.debut, weeks = excluded.weeks, objectif = excluded.objectif,
         statut = excluded.statut, norm_min_per_week = excluded.norm_min_per_week,
         session_target_min = excluded.session_target_min,
         weekend_optional = excluded.weekend_optional,
         cardio_modes = excluded.cardio_modes, rope_status = excluded.rope_status,
         short_creneau = excluded.short_creneau, short_option_1 = excluded.short_option_1,
         short_option_2 = excluded.short_option_2, leg_rule = excluded.leg_rule,
         updated_at = excluded.updated_at`,
    ).run(
      programme.debut,
      programme.semaines.length,
      programme.objectif ?? "",
      plan.norm_min_per_week,
      plan.session_target_min,
      plan.weekend_optional ? 1 : 0,
      (plan.cardio_modes ?? []).join(", "),
      plan.rope?.statut ?? "",
      plan.short_session?.creneau ?? "",
      plan.short_session?.option_1 ?? "",
      plan.short_session?.option_2 ?? "",
      programme.regle_jambes ?? "",
      now,
    );

    const upsertWeek = db.prepare(
      `INSERT INTO program_week (program_id, n, titre, focus, lundi, mercredi, vendredi)
       VALUES (1, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (program_id, n) DO UPDATE SET
         titre = excluded.titre, focus = excluded.focus,
         lundi = excluded.lundi, mercredi = excluded.mercredi, vendredi = excluded.vendredi`,
    );
    for (const week of programme.semaines) {
      upsertWeek.run(
        week.n,
        week.titre,
        WEEK_FOCUS[week.n] ?? null,
        week.lundi,
        week.mercredi,
        week.vendredi,
      );
    }

    const upsertStep = db.prepare(
      `INSERT INTO program_step (program_id, phase, position, label)
       VALUES (1, 'echauffement', ?, ?)
       ON CONFLICT (program_id, phase, position) DO UPDATE SET label = excluded.label`,
    );
    (programme.echauffement ?? []).forEach((label, index) => {
      upsertStep.run(index + 1, label);
    });

    // --- activity catalogue ---
    const upsertActivity = db.prepare(
      `INSERT INTO activity (slug, label) VALUES (?, ?)
       ON CONFLICT (slug) DO UPDATE SET label = excluded.label`,
    );
    const activityId = db.prepare("SELECT id FROM activity WHERE slug = ?");

    // --- sessions + their activities + metrics ---
    const upsertSession = db.prepare(
      `INSERT INTO session (date, duration_min, difficulty, notes, week, source, logged_at, external_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (date) DO UPDATE SET
         duration_min = excluded.duration_min, difficulty = excluded.difficulty,
         notes = excluded.notes, week = excluded.week, source = excluded.source,
         logged_at = excluded.logged_at`,
    );
    const sessionByDate = db.prepare("SELECT id FROM session WHERE date = ?");
    const deleteActivities = db.prepare("DELETE FROM session_activity WHERE session_id = ?");
    const deleteMetrics = db.prepare("DELETE FROM metric WHERE session_id = ?");
    const insertActivityRow = db.prepare(
      `INSERT INTO session_activity
         (session_id, activity_id, position, detail, sets, reps, seconds, distance_m)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertMetric = db.prepare(
      `INSERT INTO metric (session_id, key, value_num, value_text) VALUES (?, ?, ?, ?)`,
    );

    let imported = 0;
    for (const session of payload.sessions) {
      if (!ISO_DATE_RE.test(session.date)) continue;
      const raw = session as unknown as Record<string, unknown>;
      upsertSession.run(
        session.date,
        session.duration_min,
        session.difficulty ?? null,
        session.notes ?? "",
        session.week ?? isoWeekLabel(session.date),
        "import",
        session.logged_at ?? null,
        `hermes:${session.date}`,
      );
      const id = (sessionByDate.get(session.date) as { id: number }).id;

      // The import owns these child rows; replace them wholesale so a
      // shrinking activities list does not leave stale positions behind.
      deleteActivities.run(id);
      (session.activities ?? []).forEach((detail, position) => {
        const { slug, label } = matchActivity(detail);
        upsertActivity.run(slug, label);
        const activity = activityId.get(slug) as { id: number } | undefined;
        insertActivityRow.run(
          id,
          activity?.id ?? null,
          position,
          detail,
          parseSets(detail),
          parseReps(detail),
          parseSeconds(detail),
          null,
        );
      });

      deleteMetrics.run(id);
      for (const metric of collectMetrics(raw)) {
        insertMetric.run(id, metric.key, metric.valueNum, metric.valueText);
      }
      imported++;
    }

    // --- personal records (one row per exercise, upserted) ---
    const upsertRecord = db.prepare(
      `INSERT INTO personal_record (exercise, value, unit, date, source)
       VALUES (?, ?, ?, ?, 'import')
       ON CONFLICT (exercise) DO UPDATE SET
         value = excluded.value, unit = excluded.unit,
         date = excluded.date, source = excluded.source`,
    );
    for (const [key, value] of Object.entries(payload.prs ?? {})) {
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      const suffix = key.endsWith("_sec")
        ? "sec"
        : key.endsWith("_reps")
          ? "reps"
          : "";
      const exercise = suffix ? key.slice(0, -(suffix.length + 1)) : key;
      upsertRecord.run(exercise, value, suffix, null);
    }

    // --- declared missed sessions ---
    const upsertMissed = db.prepare(
      `INSERT INTO missed_session (date, day, reason) VALUES (?, ?, ?)
       ON CONFLICT (date) DO UPDATE SET day = excluded.day, reason = excluded.reason`,
    );
    for (const missed of payload.manques ?? []) {
      if (!ISO_DATE_RE.test(missed.date)) continue;
      upsertMissed.run(missed.date, missed.jour, missed.raison);
    }

    // --- derived: a logged session completes its planned slot ---
    // Only rows the seed owns; a coach override (source 'coach') is never
    // clobbered by an import.
    db.prepare(
      `UPDATE planned_session
       SET status = 'done', updated_at = ?
       WHERE status <> 'done' AND source = 'seed'
         AND date IN (SELECT date FROM session)`,
    ).run(now);

    // --- audit ---
    db.prepare(
      `INSERT INTO sync_event (kind, source, detail, sessions_touched, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(kind, source, `imported ${imported} sessions`, imported, now);

    return imported;
  });

  const sessions = run();
  return { sessions };
}
