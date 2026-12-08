import type { TrainingDay } from "@/lib/program";

export type SegmentKind = "effort" | "repos" | "transition";

export interface Segment {
  label: string;
  seconds: number;
  kind: SegmentKind;
  block?: string;
  round?: string;
}

export interface WorkoutStep {
  label: string;
  seconds?: number;
}

export interface Workout {
  title: string;
  focus: string;
  warmup: WorkoutStep[];
  segments: Segment[];
  cooldown: WorkoutStep[];
  notes?: string;
}

/**
 * Static reference data — the seed source for the `workout` tables. The
 * runtime reads workouts (and their segments) from the database; this module
 * only feeds the initial seed and stays free of any db import.
 */

/** Reference warm-up (plan.programme.echauffement), 7 steps, ~3 min. */
export const WARMUP_STEPS: WorkoutStep[] = [
  {
    label: "Marche rapide sur place, bras qui balancent — monter le cœur",
    seconds: 45,
  },
  {
    label: "Cercles de chevilles, 15 s par pied — les chevilles encaissent tout l'impact",
    seconds: 30,
  },
  { label: "Montées de genoux tranquilles", seconds: 30 },
  {
    label: "Cercles de poignets + rotations d'épaules — les poignets font tourner la corde",
    seconds: 30,
  },
  {
    label: "Petits sauts à vide SANS corde — réveiller le schéma moteur avant l'impact",
    seconds: 30,
  },
  { label: "8 à 10 squats au poids du corps", seconds: 30 },
  { label: "Corde très lente — 30 à 60 s avant de lancer les intervalles", seconds: 30 },
];

export const COOLDOWN_STEPS: WorkoutStep[] = [
  { label: "Retour au calme", seconds: 120 },
];

/** n alternating effort/recovery pairs ("n × tEffort / tRest"). */
function intervals(
  count: number,
  effortSeconds: number,
  effortLabel: string,
  restSeconds: number,
  block?: string,
): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i < count; i++) {
    out.push({ label: effortLabel, seconds: effortSeconds, kind: "effort", block });
    out.push({ label: "Récupération", seconds: restSeconds, kind: "repos", block });
  }
  return out;
}

function effort(label: string, seconds: number, round: string): Segment {
  return { label, seconds, kind: "effort", round };
}

function transition(seconds: number, round: string): Segment {
  return { label: "Transition", seconds, kind: "transition", round };
}

/**
 * One circuit round: the given body segments followed by the end-of-round
 * recovery, all tagged "Tour i/n".
 */
function circuitRound(
  index: number,
  total: number,
  body: Segment[],
  restSeconds: number,
): Segment[] {
  const round = `Tour ${index}/${total}`;
  return [
    ...body.map((s) => ({ ...s, round })),
    { label: "Récupération", seconds: restSeconds, kind: "repos", round },
  ];
}

function repeatRounds(
  total: number,
  body: (round: string) => Segment[],
  restSeconds: number,
): Segment[] {
  const out: Segment[] = [];
  for (let i = 1; i <= total; i++) {
    out.push(...circuitRound(i, total, body(`Tour ${i}/${total}`), restSeconds));
  }
  return out;
}

export const WEEK_FOCUS: Record<number, string> = {
  1: "Reprise — remettre les tissus en route",
  2: "On installe le rythme",
  3: "Volume",
  4: "Intensité",
  5: "Appuis latéraux et explosivité",
  6: "Affûtage — arriver frais",
};

export const WORKOUTS: Record<number, Record<TrainingDay, Workout>> = {
  1: {
    lundi: {
      title: "6 × 20 s corde / 40 s récup",
      focus: WEEK_FOCUS[1],
      warmup: WARMUP_STEPS,
      segments: intervals(6, 20, "Corde", 40),
      cooldown: COOLDOWN_STEPS,
      notes: "~12 min au total.",
    },
    mercredi: {
      title: "3 tours : corde / squats / corde / fentes arrière",
      focus: WEEK_FOCUS[1],
      warmup: WARMUP_STEPS,
      segments: repeatRounds(3, (r) => [
        effort("Corde", 40, r),
        transition(20, r),
        effort("Squats", 40, r),
        transition(20, r),
        effort("Corde", 40, r),
        transition(20, r),
        effort("Fentes arrière", 40, r),
      ], 60),
      cooldown: COOLDOWN_STEPS,
      notes: "~15 min au total.",
    },
    vendredi: {
      title: "Vélo 25-30 min en endurance",
      focus: WEEK_FOCUS[1],
      warmup: [],
      segments: [
        {
          label: "Vélo — endurance, FC 120-140, résistance modérée",
          seconds: 1500,
          kind: "effort",
        },
      ],
      cooldown: [],
      notes:
        "Durée libre : 25 à 30 min. La corde a besoin de 48 h entre deux séances d'impact.",
    },
  },
  2: {
    lundi: {
      title: "8 × 30 s corde / 30 s récup",
      focus: WEEK_FOCUS[2],
      warmup: WARMUP_STEPS,
      segments: intervals(8, 30, "Corde", 30),
      cooldown: COOLDOWN_STEPS,
      notes: "~14 min au total.",
    },
    mercredi: {
      title: "3 tours : corde, squats, corde, fentes, gainage",
      focus: WEEK_FOCUS[2],
      warmup: WARMUP_STEPS,
      segments: repeatRounds(3, (r) => [
        effort("Corde", 45, r),
        transition(20, r),
        effort("Squats", 45, r),
        transition(20, r),
        effort("Corde", 45, r),
        transition(20, r),
        effort("Fentes", 45, r),
        transition(20, r),
        effort("Gainage", 45, r),
      ], 75),
      cooldown: COOLDOWN_STEPS,
      notes: "~18 min au total.",
    },
    vendredi: {
      title: "Corde en blocs : 3 × 3 min / 90 s récup",
      focus: WEEK_FOCUS[2],
      warmup: WARMUP_STEPS,
      segments: intervals(3, 180, "Corde", 90),
      cooldown: COOLDOWN_STEPS,
      notes: "~15 min au total.",
    },
  },
  3: {
    lundi: {
      title: "10 × 40 s corde / 20 s récup",
      focus: WEEK_FOCUS[3],
      warmup: WARMUP_STEPS,
      segments: intervals(10, 40, "Corde", 20),
      cooldown: COOLDOWN_STEPS,
      notes: "~16 min au total.",
    },
    mercredi: {
      title: "4 tours : corde, squats, corde, mountain climbers, gainage",
      focus: WEEK_FOCUS[3],
      warmup: WARMUP_STEPS,
      segments: repeatRounds(4, (r) => [
        effort("Corde", 45, r),
        transition(20, r),
        effort("Squats", 45, r),
        transition(20, r),
        effort("Corde", 45, r),
        transition(20, r),
        effort("Mountain climbers", 45, r),
        transition(20, r),
        effort("Gainage", 45, r),
      ], 75),
      cooldown: COOLDOWN_STEPS,
      notes: "~20 min au total.",
    },
    vendredi: {
      title: "2 × 5 min corde en continu",
      focus: WEEK_FOCUS[3],
      warmup: [],
      segments: [
        { label: "Corde — continu modéré", seconds: 300, kind: "effort" },
        { label: "Récupération", seconds: 120, kind: "repos" },
        { label: "Corde — continu modéré", seconds: 300, kind: "effort" },
      ],
      cooldown: [],
      notes: "Ou vélo 30 min si les mollets tirent.",
    },
  },
  4: {
    lundi: {
      title: "12 × 45 s corde / 15 s récup",
      focus: WEEK_FOCUS[4],
      warmup: WARMUP_STEPS,
      segments: intervals(12, 45, "Corde", 15),
      cooldown: COOLDOWN_STEPS,
      notes: "~17 min au total.",
    },
    mercredi: {
      title: "4 tours : corde rapide, skater hops, fentes, corde, gainage",
      focus: WEEK_FOCUS[4],
      warmup: WARMUP_STEPS,
      segments: repeatRounds(4, (r) => [
        effort("Corde rapide", 40, r),
        transition(20, r),
        effort("Skater hops (sauts latéraux)", 40, r),
        transition(20, r),
        effort("Fentes arrière", 40, r),
        transition(20, r),
        effort("Corde", 40, r),
        transition(20, r),
        effort("Gainage", 40, r),
      ], 60),
      cooldown: COOLDOWN_STEPS,
      notes: "~20 min au total.",
    },
    vendredi: {
      title: "3 × 4 min corde / 2 min récup",
      focus: WEEK_FOCUS[4],
      warmup: [],
      segments: intervals(3, 240, "Corde — rythme régulier soutenu", 120),
      cooldown: [],
    },
  },
  5: {
    lundi: {
      title: "15 × 30 s corde / 15 s récup",
      focus: WEEK_FOCUS[5],
      warmup: WARMUP_STEPS,
      segments: intervals(15, 30, "Corde", 15),
      cooldown: COOLDOWN_STEPS,
      notes: "Fractionné court, cœur haut. ~16 min au total.",
    },
    mercredi: {
      title: "4 tours : skater hops, corde boxer step, fentes sautées, corde, gainage latéral",
      focus: WEEK_FOCUS[5],
      warmup: WARMUP_STEPS,
      segments: repeatRounds(4, (r) => [
        effort("Skater hops", 40, r),
        transition(20, r),
        effort("Corde boxer step", 40, r),
        transition(20, r),
        effort("Fentes sautées alternées", 40, r),
        transition(20, r),
        effort("Corde", 40, r),
        transition(20, r),
        effort("Gainage latéral", 45, r),
      ], 75),
      cooldown: COOLDOWN_STEPS,
      notes: "~20 min au total.",
    },
    vendredi: {
      title: "Corde : 20 min en 40 s / 20 s, en continu",
      focus: WEEK_FOCUS[5],
      warmup: [],
      segments: intervals(20, 40, "Corde", 20),
      cooldown: [],
      notes: "Ou vélo si fatigue.",
    },
  },
  6: {
    lundi: {
      title: "10 × 30 s corde / 30 s récup",
      focus: WEEK_FOCUS[6],
      warmup: WARMUP_STEPS,
      segments: intervals(10, 30, "Corde", 30),
      cooldown: COOLDOWN_STEPS,
      notes: "Sans forcer. ~13 min au total.",
    },
    mercredi: {
      title: "2 tours de circuit mixte, intensité modérée",
      focus: WEEK_FOCUS[6],
      warmup: WARMUP_STEPS,
      segments: [
        {
          label: "Circuit mixte — intensité modérée",
          seconds: 270,
          kind: "effort",
          round: "Tour 1/2",
        },
        {
          label: "Circuit mixte — intensité modérée",
          seconds: 270,
          kind: "effort",
          round: "Tour 2/2",
        },
      ],
      cooldown: [],
      notes:
        "Circuit libre : compose-le avec les exercices des semaines précédentes. " +
        "Durée par tour indicative (total ~12 min moins l'échauffement).",
    },
    vendredi: {
      title: "Vélo ou corde 15-20 min très facile",
      focus: WEEK_FOCUS[6],
      warmup: [],
      segments: [
        { label: "Vélo ou corde — très facile", seconds: 900, kind: "effort" },
      ],
      cooldown: [],
      notes:
        "Aucune nouveauté, aucune performance : on arrive frais. Durée libre : 15 à 20 min.",
    },
  },
};

export interface ShortWorkout {
  id: 1 | 2;
  title: string;
  workout: Workout;
}

/** The two "pas le temps ?" options from plan.short_session (12-15 min). */
export const SHORT_WORKOUTS: ShortWorkout[] = [
  {
    id: 1,
    title: "Circuit poids du corps",
    workout: {
      title: "Circuit poids du corps",
      focus: "Séance courte — quand le temps manque",
      warmup: [{ label: "Échauffement général", seconds: 120 }],
      segments: repeatRounds(3, (r) => [
        effort("Squats", 40, r),
        transition(20, r),
        effort("Montées de genoux", 40, r),
        transition(20, r),
        effort("Fentes arrière", 40, r),
        transition(20, r),
        effort("Step-touch rapide", 40, r),
      ], 60),
      cooldown: COOLDOWN_STEPS,
    },
  },
  {
    id: 2,
    title: "Shadow boxing",
    workout: {
      title: "Shadow boxing",
      focus: "Séance courte — quand le temps manque",
      warmup: [{ label: "Échauffement général", seconds: 120 }],
      segments: intervals(6, 60, "Shadow boxing — enchaînements jab-cross-crochet", 30),
      cooldown: COOLDOWN_STEPS,
    },
  },
];
