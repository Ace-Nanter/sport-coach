export interface Session {
  date: string;
  duration_min: number;
  difficulty: number | null;
  activities: string[];
  notes?: string;
  week?: string;
  logged_at?: string;
  hr_avg?: number;
  hr_max?: number;
  kcal_active?: number;
  jumps?: number;
  zones?: Record<string, string>;
  /** Where the record came from; manual logs leave it unset. */
  source?: "healthconnect";
  /** Health Connect record id, used to dedupe repeated webhook batches. */
  external_id?: string;
  /** Session start instant (ISO-8601), used to order sessions of the same day. */
  start_time?: string;
  distance_km?: number;
  steps?: number;
  cadence_spm?: number;
  stride_m?: number;
  /** Activity name as reported by the watch, kept when a manual log is enriched. */
  watch_activity?: string;
}

export interface ProgrammeWeek {
  n: number;
  titre: string;
  lundi: string;
  mercredi: string;
  vendredi: string;
}

export interface Plan {
  norm_min_per_week: number;
  session_target_min: number;
  weekend_optional: boolean;
  cardio_modes: string[];
  rope: { statut: string };
  short_session: { creneau: string; option_1: string; option_2: string };
  programme: {
    debut: string;
    objectif: string;
    semaines: ProgrammeWeek[];
    echauffement: string[];
    regle_jambes?: string;
  };
}

export interface WeeklyStat {
  week: string;
  sessions: number;
  total_min: number;
  avg_difficulty: number | null;
}

export interface Manque {
  date: string;
  jour: string;
  raison: string;
}

export interface CoachHistory {
  athlete: string;
  goal: string;
  never_ask: string[];
  plan: Plan;
  sessions: Session[];
  prs: Record<string, number>;
  weekly: WeeklyStat[];
  manques: Manque[];
  /** Last successful Health Connect webhook ingest (ISO-8601). */
  last_watch_sync?: string;
}

import { getDb } from "@/lib/db";
import { buildHistory } from "@/lib/queries";

export type HistorySource = "db";

export interface HistorySnapshot {
  history: CoachHistory;
  source: HistorySource;
}

/**
 * The coach history, rebuilt per call from the SQLite entity database
 * (sessions, metrics, activities, PRs, missed sessions, programme).
 * The JSON history file is no longer the app's storage.
 */
export function getHistory(): HistorySnapshot {
  return { history: buildHistory(getDb()), source: "db" };
}

/** Sessions sorted chronologically. */
export function sortedSessions(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => a.date.localeCompare(b.date));
}

// --- deprecated compat ------------------------------------------------------
// Kept for the in-flight Health Connect ingestion card, which still writes a
// JSON archive of the history. These go away once it ingests through
// importHistory() into the database.

/** @deprecated Storage moved to SQLite (COACH_DB_PATH). */
export const DEFAULT_DATA_PATH = "/data/coach-history.json";

/** @deprecated Legacy JSON archive path (Health Connect ingestion). */
export function dataPath(): string {
  const configured = process.env.COACH_DATA_PATH?.trim();
  return configured ? configured : DEFAULT_DATA_PATH;
}

/** @deprecated No-op: the runtime reads the database directly. */
export function invalidateHistoryCache(): void {}
