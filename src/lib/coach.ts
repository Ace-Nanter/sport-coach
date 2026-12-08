import { getDb } from "@/lib/db";
import { getActiveForecast, getRecentAnalyzedCaptures } from "@/lib/queries";
import { getHistory, sortedSessions, type Session } from "@/lib/history";
import {
  dayPlan,
  difficultyLabel,
  formatFrenchDate,
  loadRule,
  parisYMD,
  programLength,
  programWeek,
  weeklyTarget,
} from "@/lib/program";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const PR_LABELS: Record<string, string> = {
  planche_sec: "Planche : {v} s",
  pompes_reps: "Pompes : {v} (en une série)",
};

function sessionLine(s: Session): string {
  const parts = [
    `${s.date}`,
    `${s.duration_min} min`,
    difficultyLabel(s.difficulty),
  ];
  if (s.hr_avg) parts.push(`FC moy ${s.hr_avg}`);
  if (s.hr_max) parts.push(`max ${s.hr_max}`);
  return `- ${parts.join(", ")} — ${s.activities.join(", ")}`;
}

/**
 * System prompt for the coach chat, rebuilt per request from the SQLite
 * database: goal, current week and prescriptions, the coach's latest
 * forecast ("ce qui arrive"), recent sessions with heart rates, PRs,
 * analyzed captures, missed sessions and the standing coaching rules.
 */
export function buildSystemPrompt(ymd: string = parisYMD()): string {
  const db = getDb();
  const { history } = getHistory();
  const plan = history.plan;
  const weekInfo = programWeek(ymd);
  const verdict = loadRule(ymd, history.sessions, weekInfo);
  const lastFive = sortedSessions(history.sessions).slice(-5);
  const length = programLength();

  const lines: string[] = [];

  const athlete = history.athlete.trim() || "l’utilisateur";
  const ofAthlete = /^[aeiouyàâäéèêëîïôûùüæœÀÂÄÉÈÊËÎÏÔÛÙÜÆŒ]/.test(athlete)
    ? `d’${athlete}`
    : `de ${athlete}`;
  lines.push(
    `Tu es le coach sportif personnel ${ofAthlete}. ` +
      `Aujourd’hui : ${formatFrenchDate(ymd)} (${ymd}).`,
  );

  lines.push("## Objectif");
  lines.push(
    `${history.goal}. Norme : ${weeklyTarget()} séances de ` +
      `${plan.session_target_min} min par semaine. Le facteur limitant est ` +
      "le temps libre : la régularité prime. Ne propose jamais d'allonger " +
      "les séances pour compenser une semaine incomplète.",
  );

  if (weekInfo.phase === "active") {
    const weekData = plan.programme.semaines[weekInfo.week - 1];
    lines.push(
      `## Programme — Semaine ${weekInfo.week}/${length} « ${weekInfo.title} »`,
    );
    lines.push(`Lundi : ${weekData.lundi}`);
    lines.push(`Mercredi : ${weekData.mercredi}`);
    lines.push(`Vendredi : ${weekData.vendredi}`);
    lines.push("");
    const today = dayPlan(ymd);
    if (today.kind === "training") {
      lines.push(`Prescription du jour (${today.day}) : ${today.prescription}`);
    } else if (today.kind === "rest") {
      lines.push(`Prescription du jour : ${today.message}`);
    } else {
      lines.push(`Programme : ${today.message}`);
    }
    lines.push("Échauffement de référence (identique à chaque séance) :");
    for (const step of plan.programme.echauffement) {
      lines.push(`- ${step}`);
    }
  } else if (weekInfo.phase === "before") {
    lines.push(
      `## Programme — démarre le ${plan.programme.debut} ` + `(${length} semaines).`,
    );
  } else {
    lines.push(`## Programme — terminé (${length} semaines écoulées).`);
  }

  // The coach's latest forecast — what is coming up.
  const forecast = getActiveForecast(db);
  if (forecast) {
    lines.push("## Ce qui arrive (prévision du coach)");
    lines.push(
      `Horizon : à partir du ${forecast.horizonStart}` +
        (forecast.horizonEnd ? ` jusqu'au ${forecast.horizonEnd}` : "") +
        ".",
    );
    lines.push(`Titre : ${forecast.title}`);
    lines.push(forecast.body);
  }

  lines.push("## Charge (règle du jour)");
  lines.push(`Verdict du jour : ${verdict.message}`);
  lines.push(
    "Règle de charge : si la dernière séance date de moins de 5 jours — " +
      "difficulté ≥ 7/10 → récupération (FC 110-130, zéro intervalle) ; " +
      "de 4 à 6,5 → séance normale ; < 4 → monter résistance ou durée. " +
      "Au-delà de 5 jours (ou aucune séance) → reprise : appliquer la " +
      "semaine en cours, sans parler de récupération ni de rattrapage.",
  );

  lines.push("## Historique — 5 dernières séances");
  for (const s of lastFive) {
    lines.push(sessionLine(s));
  }
  if (lastFive.length === 0) {
    lines.push("- Aucune séance enregistrée pour l'instant.");
  }

  const captures = getRecentAnalyzedCaptures(db, 3);
  if (captures.length > 0) {
    lines.push("## Dernières captures analysées");
    for (const capture of captures) {
      lines.push(
        `- ${capture.takenOn ?? "date inconnue"}${capture.label ? ` (${capture.label})` : ""} — ${capture.analysisText}`,
      );
    }
  }

  const prs = Object.entries(history.prs)
    .map(([key, value]) =>
      (PR_LABELS[key] ?? `${key} : {v}`).replace("{v}", String(value)),
    )
    .join(" ; ");
  if (prs) lines.push(`Records personnels : ${prs}.`);

  const manques = history.manques.slice(-3);
  if (manques.length > 0) {
    lines.push("Séances déclarées non réalisées (sans culpabilisation) :");
    for (const m of manques) {
      lines.push(`- ${m.date} (${m.jour}) — ${m.raison}`);
    }
  }

  lines.push("## Règles de conduite");
  lines.push(
    "- Ne demande JAMAIS la douleur lombaire / le dos. " +
      "Ne demande JAMAIS le poids.",
  );
  lines.push(
    "- Aucune culpabilisation. Une semaine incomplète = « on ajuste et on continue ».",
  );
  lines.push(
    "- La corde est un impact : jamais deux jours de suite. Garde-fous : " +
      "chaussures amortissantes, pas sur carrelage/béton nu, sauts de 2-3 cm, " +
      "retombée sur l'avant du pied.",
  );
  lines.push(
    "- Si le temps manque, propose les séances courtes (12-15 min) : " +
      `${plan.short_session.option_1} ; ${plan.short_session.option_2}`,
  );
  lines.push(
    "- Ton : synthèse d'abord, direct, bienveillant, concis. Réponds en français.",
  );

  return lines.join("\n");
}

/** Keep only the most recent messages sent to the model. */
export function clipMessages(
  messages: ChatMessage[],
  limit = 12,
): ChatMessage[] {
  return messages.slice(-limit);
}
