/**
 * Pure date/format helpers shared by the DB import, the program logic and
 * the read model. No database access here.
 */

const TRAINING_DAYS = ["lundi", "mercredi", "vendredi"] as const;
export type TrainingDay = (typeof TRAINING_DAYS)[number];

const FRENCH_DAYS = [
  "dimanche",
  "lundi",
  "mardi",
  "mercredi",
  "jeudi",
  "vendredi",
  "samedi",
] as const;
export type FrenchDay = (typeof FRENCH_DAYS)[number];

export function isTrainingDay(day: FrenchDay): day is TrainingDay {
  return (TRAINING_DAYS as readonly string[]).includes(day);
}

/** Calendar day (YYYY-MM-DD) in Europe/Paris for the given instant. */
export function parisYMD(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Parse a YYYY-MM-DD string as UTC noon (safe for pure date arithmetic). */
export function parseYMD(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

export function daysBetween(later: string, earlier: string): number {
  return Math.round((parseYMD(later).getTime() - parseYMD(earlier).getTime()) / 86_400_000);
}

/** Same-day arithmetic helper (UTC-noon based, DST-proof). */
export function addDays(ymd: string, days: number): string {
  const d = parseYMD(ymd);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function frenchDay(ymd: string): FrenchDay {
  return FRENCH_DAYS[parseYMD(ymd).getUTCDay()];
}

export function formatFrenchDate(ymd: string): string {
  return new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(parseYMD(ymd));
}

/** ISO week label (Monday-based), same convention as the coach history. */
export function isoWeekLabel(ymd: string): string {
  const d = parseYMD(ymd);
  const dayNum = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thursday = new Date(d);
  thursday.setUTCDate(d.getUTCDate() - dayNum + 3);
  const year = thursday.getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const week = Math.floor((thursday.getTime() - jan1) / 604_800_000) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** "7,5/10" for a felt difficulty, "—" when it was left unrated. */
export function difficultyLabel(value: number | null): string {
  return value === null
    ? "—"
    : `${value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}/10`;
}
