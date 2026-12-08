import { notFound } from "next/navigation";
import WorkoutRunner, {
  type RunnerContext,
} from "@/components/WorkoutRunner";
import {
  dayPlan,
  formatFrenchDate,
  parisYMD,
  programLength,
  type TrainingDay,
} from "@/lib/program";
import { getShortWorkout, getWorkout, type Workout } from "@/lib/workouts";

export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const TRAINING_DAYS: readonly string[] = ["lundi", "mercredi", "vendredi"];

export default async function SeancePage({ searchParams }: PageProps) {
  const params = await searchParams;
  const ymd = parisYMD();
  const length = programLength();

  let workout: Workout | null = null;
  let context: RunnerContext = { label: "" };

  // 1. Short sessions — /seance?short=1|2
  const shortId = Number(single(params.short));
  if (Number.isInteger(shortId) && shortId >= 1 && shortId <= 2) {
    workout = getShortWorkout(shortId);
    context = {
      label: `Séance courte — ${workout?.title ?? ""}`,
      note: "Quand le temps manque : 12-15 min, ça compte.",
    };
  }

  // 2. Explicit selection — /seance?week=2&day=mercredi
  if (!workout) {
    const weekNum = Number(single(params.week));
    const day = single(params.day);
    if (
      Number.isInteger(weekNum) &&
      weekNum >= 1 &&
      weekNum <= length &&
      day !== undefined &&
      TRAINING_DAYS.includes(day)
    ) {
      workout = getWorkout(weekNum, day as TrainingDay);
      context = {
        label: `Semaine ${weekNum}/${length} — ${day}`,
      };
    }
  }

  // 3. Default: today's prescription, or the next one on rest days.
  if (!workout) {
    const plan = dayPlan(ymd);
    if (plan.kind === "training") {
      workout = getWorkout(plan.week, plan.day);
      context = {
        label: `Aujourd'hui — ${plan.day} · Semaine ${plan.week}/${length}`,
      };
    } else if (plan.kind === "rest" && plan.next) {
      workout = getWorkout(plan.next.week, plan.next.day);
      context = {
        label: `Prochaine séance — ${plan.next.day} · Semaine ${plan.next.week}/${length}`,
        note: `Repos aujourd'hui. Séance prévue le ${formatFrenchDate(plan.next.ymd)}.`,
      };
    } else {
      workout = getWorkout(1, "lundi");
      context = {
        label: `Semaine 1/${length} — lundi`,
        note: plan.kind === "offprogram" ? plan.message : undefined,
      };
    }
  }

  if (!workout) notFound();

  return <WorkoutRunner workout={workout} context={context} />;
}
