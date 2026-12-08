/**
 * Programme logic: week arithmetic anchored on the programme start, the
 * day plan (training / rest) and the load rule. All data now comes from the
 * SQLite database via the query layer; the date helpers are pure and live
 * in dates.ts.
 */

export {
  addDays,
  daysBetween,
  difficultyLabel,
  formatFrenchDate,
  frenchDay,
  isoWeekLabel,
  parisYMD,
  parseYMD,
} from "@/lib/dates";
export type { FrenchDay, TrainingDay } from "@/lib/dates";

import {
  addDays,
  daysBetween,
  formatFrenchDate,
  frenchDay,
  isTrainingDay,
  type TrainingDay,
} from "@/lib/dates";
import { getDb } from "@/lib/db";
import { getProgramInfo, weekProgressFor } from "@/lib/queries";
import { sortedSessions, type Session } from "@/lib/history";

export type WeekProgress = {
  count: number;
  target: number;
  totalMin: number;
  avgDifficulty: number | null;
};

/** Programme start (YYYY-MM-DD), from the database. */
export function programStart(): string {
  return getProgramInfo(getDb())?.debut ?? "";
}

/** Number of weeks in the programme, from the database. */
export function programLength(): number {
  return getProgramInfo(getDb())?.weeks ?? 0;
}

/** Weekly session norm, from the database. */
export function weeklyTarget(): number {
  return getProgramInfo(getDb())?.normMinPerWeek ?? 3;
}

export type ProgramWeekInfo =
  | { phase: "before" }
  | { phase: "active"; week: number; title: string }
  | { phase: "done" };

/**
 * Programme week for a date. The programme starts on its `debut` and each
 * week runs 7 calendar days (week 1 = debut .. debut + 6 days).
 */
export function programWeek(ymd: string): ProgramWeekInfo {
  const info = getProgramInfo(getDb());
  if (!info) return { phase: "before" };
  const elapsed = daysBetween(ymd, info.debut);
  if (elapsed < 0) return { phase: "before" };
  const week = Math.floor(elapsed / 7) + 1;
  if (week > info.weeks) return { phase: "done" };
  const data = info.weekRows[week - 1];
  return { phase: "active", week, title: data?.titre ?? "" };
}

export type NextTraining = { ymd: string; day: TrainingDay; week: number };

function nextTraining(fromYmd: string): NextTraining | null {
  const info = getProgramInfo(getDb());
  if (!info) return null;
  const start = info.debut;
  for (let i = 1; i <= info.weeks * 7 + 7; i++) {
    const elapsed = daysBetween(fromYmd, start) + i;
    if (elapsed < 0 || elapsed >= info.weeks * 7) continue;
    const week = Math.floor(elapsed / 7) + 1;
    const candidate = addDays(start, elapsed);
    const day = frenchDay(candidate);
    if (isTrainingDay(day)) {
      return { ymd: candidate, day, week };
    }
  }
  return null;
}

function relativeLabel(days: number, targetYmd: string): string {
  if (days === 1) return "demain";
  if (days === 2) return "après-demain";
  return frenchDay(targetYmd);
}

export type DayPlan =
  | {
      kind: "training";
      ymd: string;
      day: TrainingDay;
      week: number;
      weekTitle: string;
      prescription: string;
    }
  | {
      kind: "rest";
      ymd: string;
      next: NextTraining | null;
      message: string;
    }
  | { kind: "offprogram"; ymd: string; message: string };

export function dayPlan(ymd: string): DayPlan {
  const info = getProgramInfo(getDb());
  if (!info) {
    return { kind: "offprogram", ymd, message: "Aucun programme chargé." };
  }
  const elapsed = daysBetween(ymd, info.debut);
  if (elapsed < 0) {
    return {
      kind: "offprogram",
      ymd,
      message: `Le programme démarre le ${formatFrenchDate(info.debut)}.`,
    };
  }
  const week = Math.floor(elapsed / 7) + 1;
  if (week > info.weeks) {
    return {
      kind: "offprogram",
      ymd,
      message: `Programme terminé — ${info.weeks} semaines bouclées.`,
    };
  }

  const day = frenchDay(ymd);
  if (isTrainingDay(day)) {
    const weekData = info.weekRows[week - 1];
    return {
      kind: "training",
      ymd,
      day,
      week,
      weekTitle: weekData?.titre ?? "",
      prescription: weekData ? weekData[day] : "",
    };
  }

  const next = nextTraining(ymd);
  const when = next
    ? `prochaine séance ${relativeLabel(daysBetween(next.ymd, ymd), next.ymd)}`
    : "programme bientôt terminé";
  return {
    kind: "rest",
    ymd,
    next,
    message:
      `Repos — ${when}. La régularité suffit : ${info.normMinPerWeek} × ` +
      `${info.sessionTargetMin} min par semaine.`,
  };
}

export type LoadVerdict = {
  kind: "reprise" | "recuperation" | "normale" | "progression";
  headline: string;
  message: string;
};

function repriseMessage(days: number | null, info: ProgramWeekInfo): string {
  const since =
    days === null ? "Aucune séance enregistrée" : `Dernière séance il y a ${days} j`;
  const apply =
    info.phase === "active"
      ? `on applique la semaine ${info.week}, sans rattrapage`
      : info.phase === "before"
        ? "on reprend doucement au démarrage du programme"
        : "séances libres, au feeling";
  return `${since} → reprise : ${apply}.`;
}

/**
 * Load rule. The difficulty-based adjustment applies ONLY when the last
 * session is less than 5 days old; beyond that (or with no session at all)
 * it is a fresh start: apply the current week, no recovery or catch-up talk.
 */
export function loadRule(
  today: string,
  sessions: Session[],
  info: ProgramWeekInfo,
): LoadVerdict {
  const sorted = sortedSessions(sessions);
  const last = sorted.at(-1) ?? null;

  if (!last) {
    return {
      kind: "reprise",
      headline: "Reprise",
      message: repriseMessage(null, info),
    };
  }

  const days = Math.max(0, daysBetween(today, last.date));

  if (days < 5) {
    const difficulty = last.difficulty;
    if (difficulty === null) {
      return {
        kind: "normale",
        headline: "Séance normale",
        message: `Dernière séance il y a ${days} j, difficulté non chiffrée → séance normale.`,
      };
    }
    const felt = difficulty.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
    if (difficulty >= 7) {
      return {
        kind: "recuperation",
        headline: "Récupération",
        message: `Dernière séance il y a ${days} j, difficulté ${felt}/10 → récupération : FC 110-130, zéro intervalle aujourd'hui.`,
      };
    }
    if (difficulty >= 4) {
      return {
        kind: "normale",
        headline: "Séance normale",
        message: `Dernière séance il y a ${days} j, difficulté ${felt}/10 → séance normale.`,
      };
    }
    return {
      kind: "progression",
      headline: "Monter d'un cran",
      message: `Dernière séance il y a ${days} j, difficulté ${felt}/10 → c'était facile : monte la résistance ou la durée.`,
    };
  }

  return {
    kind: "reprise",
    headline: "Reprise",
    message: repriseMessage(days, info),
  };
}

/**
 * Programme-week progress: sessions inside the 7-day window anchored on the
 * programme start, against the weekly norm. Outside the programme window
 * this falls back to the ISO week. Data comes from the database.
 */
export function weekProgress(today: string, sessions: Session[]): WeekProgress {
  const info = getProgramInfo(getDb());
  if (!info) return { count: 0, target: 3, totalMin: 0, avgDifficulty: null };
  return weekProgressFor(info, today, sessions);
}
