import Link from "next/link";
import { getDb } from "@/lib/db";
import {
  getActiveForecast,
  getPlannedForDate,
  lastSessions,
  weekProgressFromDb,
} from "@/lib/queries";
import { getHistory } from "@/lib/history";
import {
  dayPlan,
  difficultyLabel,
  formatFrenchDate,
  loadRule,
  parisYMD,
  programLength,
  programWeek,
} from "@/lib/program";
import { SHORT_WORKOUTS } from "@/lib/workouts";

export const dynamic = "force-dynamic";

const VERDICT_BORDER: Record<string, string> = {
  reprise: "border-l-piste-blue",
  recuperation: "border-l-piste-green",
  normale: "border-l-muted",
  progression: "border-l-piste-red",
};

function prLabel(key: string, value: number): string {
  if (key === "planche_sec") return `Planche · ${value} s`;
  if (key === "pompes_reps") return `Pompes · ${value} (une série)`;
  return `${key} · ${value}`;
}

function formatDifficulty(value: number): string {
  return value.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
}

export default function TodayPage() {
  const ymd = parisYMD();
  const db = getDb();
  const { history } = getHistory();
  const weekInfo = programWeek(ymd);
  const planned = getPlannedForDate(db, ymd);
  const fallback = planned ? null : dayPlan(ymd);
  const forecast = getActiveForecast(db);
  const verdict = loadRule(ymd, history.sessions, weekInfo);
  const progress = weekProgressFromDb(db, ymd);
  const lastThree = lastSessions(db, 3);
  const length = programLength();

  // Mobile/tablet-portrait: natural single column, exactly as before.
  // From 900 px: 12-column grid — day card on the left (7/12), review rail
  // on the right (5/12): load rule, week progress, last sessions, PRs,
  // and the coach's forecast when one is active.
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-4 pb-10 pt-[max(1rem,env(safe-area-inset-top))] md:px-6 min-[900px]:grid min-[900px]:grid-cols-12 min-[900px]:items-start min-[900px]:gap-x-6 xl:gap-x-8">
        <header className="min-[900px]:col-span-12">
          <p className="text-sm text-muted">{formatFrenchDate(ymd)}</p>

          {weekInfo.phase === "active" ? (
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <span className="tabular rounded-lg bg-surface-2 px-2.5 py-1 text-sm font-semibold">
                Semaine {weekInfo.week}/{length}
              </span>
              <h1 className="text-xl font-semibold leading-tight md:text-2xl xl:text-[1.75rem]">
                {weekInfo.title}
              </h1>
            </div>
          ) : (
            <h1 className="mt-1 text-xl font-semibold md:text-2xl xl:text-[1.75rem]">Sport Coach</h1>
          )}
        </header>

        <div
          className={`mt-4 rounded-xl border border-l-4 border-white/5 bg-surface px-4 py-3 text-sm leading-relaxed min-[900px]:col-span-5 min-[900px]:col-start-8 min-[900px]:row-start-2 ${VERDICT_BORDER[verdict.kind]}`}
        >
          {verdict.message}
        </div>

        <section className="mt-4 rounded-2xl border border-white/5 bg-surface p-5 md:p-6 min-[900px]:col-span-7 min-[900px]:col-start-1 min-[900px]:row-start-2">
          {planned && planned.status !== "skipped" && (
            <>
              <p className="text-sm text-muted">
                Séance du jour — {planned.day}
              </p>
              {planned.title && (
                <p className="mt-1 text-base font-semibold leading-snug">
                  {planned.title}
                </p>
              )}
              <p className="mt-2 whitespace-pre-line text-base leading-relaxed">
                {planned.prescription}
              </p>
              {planned.status === "done" && (
                <p className="mt-2 text-sm text-muted">Séance déjà enregistrée.</p>
              )}
              <Link
                href="/seance"
                className="mt-5 flex h-14 items-center justify-center rounded-2xl bg-piste-blue text-base font-semibold text-night transition hover:brightness-110"
              >
                Lancer la séance
              </Link>
            </>
          )}
          {planned?.status === "skipped" && (
            <>
              <p className="text-sm text-muted">Aujourd&apos;hui</p>
              <p className="mt-2 text-base leading-relaxed">
                Séance annulée{planned.note ? ` — ${planned.note}` : "."}
              </p>
              <Link
                href="/seance"
                className="mt-5 flex h-14 items-center justify-center rounded-2xl bg-piste-blue text-base font-semibold text-night transition hover:brightness-110"
              >
                Voir la prochaine séance
              </Link>
            </>
          )}
          {!planned && fallback?.kind === "rest" && (
            <>
              <p className="text-sm text-muted">Aujourd&apos;hui</p>
              <p className="mt-2 text-base leading-relaxed">
                {fallback.message}
              </p>
              {fallback.next && (
                <p className="mt-2 text-sm text-muted">
                  Au programme : {fallback.next.day} —{" "}
                  {formatFrenchDate(fallback.next.ymd)}
                </p>
              )}
              <Link
                href="/seance"
                className="mt-5 flex h-14 items-center justify-center rounded-2xl bg-piste-blue text-base font-semibold text-night transition hover:brightness-110"
              >
                Voir la prochaine séance
              </Link>
            </>
          )}
          {!planned && fallback?.kind === "offprogram" && (
            <>
              <p className="text-sm text-muted">Programme</p>
              <p className="mt-2 text-base leading-relaxed">
                {fallback.message}
              </p>
            </>
          )}
        </section>

        <section className="mt-4 rounded-2xl border border-white/5 bg-surface p-4 md:p-5 min-[900px]:col-span-7 min-[900px]:col-start-1 min-[900px]:row-start-3">
          <h2 className="text-lg font-semibold text-muted">Pas le temps ?</h2>
          <p className="mt-0.5 text-xs text-muted">
            {history.plan.short_session.creneau}
          </p>
          <ul className="mt-3 space-y-2 md:grid md:grid-cols-2 md:gap-3 md:space-y-0">
            {SHORT_WORKOUTS.map((short) => (
              <li key={short.id}>
                <Link
                  href={`/seance?short=${short.id}`}
                  className="flex min-h-11 items-center justify-between rounded-xl bg-surface-2 px-4 py-2.5 text-base transition hover:brightness-110"
                >
                  <span>{short.title}</span>
                  <span className="tabular text-sm text-muted">12-15 min</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-4 rounded-2xl border border-white/5 bg-surface p-4 md:p-5 min-[900px]:col-span-5 min-[900px]:col-start-8 min-[900px]:row-start-3">
          <h2 className="text-lg font-semibold text-muted">Cette semaine</h2>
          <div className="mt-3 flex items-center gap-3">
            <div className="flex gap-1.5" aria-hidden="true">
              {Array.from({ length: progress.target }, (_, i) => (
                <span
                  key={i}
                  className={`h-3 w-3 rounded-full ${
                    i < progress.count ? "bg-piste-green" : "bg-surface-2"
                  }`}
                />
              ))}
            </div>
            <p className="tabular text-sm">
              {progress.count}/{progress.target} séances · {progress.totalMin} min
              {progress.avgDifficulty !== null &&
                ` · difficulté moy ${formatDifficulty(progress.avgDifficulty)}`}
            </p>
          </div>

          {lastThree.length > 0 && (
            <>
              <h3 className="mt-4 text-base font-semibold text-muted">
                Dernières séances
              </h3>
              <ul className="mt-2 space-y-1.5">
                {lastThree.map((s) => (
                  <li
                    key={s.date}
                    className="tabular flex min-h-9 items-center justify-between rounded-lg bg-surface-2 px-3 text-sm"
                  >
                    <span>
                      {formatFrenchDate(s.date)} · {s.duration_min} min
                    </span>
                    <span className="text-muted">
                      {difficultyLabel(s.difficulty)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <h3 className="mt-4 text-base font-semibold text-muted">
            Records
          </h3>
          <ul
            aria-label="Records personnels"
            className="mt-2 flex flex-wrap gap-x-3 gap-y-1.5"
          >
            {Object.entries(history.prs).map(([key, value]) => (
              <li key={key} className="text-xs text-gold">
                {prLabel(key, value)}
              </li>
            ))}
          </ul>
        </section>

        {forecast && (
          <section className="mt-4 rounded-2xl border border-white/5 bg-surface p-4 md:p-5 min-[900px]:col-span-5 min-[900px]:col-start-8 min-[900px]:row-start-4">
            <h2 className="text-lg font-semibold text-muted">Ce qui arrive</h2>
            <p className="mt-0.5 text-xs text-muted">
              Prévision du coach — à partir du {formatFrenchDate(forecast.horizonStart)}
              {forecast.horizonEnd ? ` · jusqu'au ${formatFrenchDate(forecast.horizonEnd)}` : ""}
            </p>
            <p className="mt-2 text-base font-semibold leading-snug">
              {forecast.title}
            </p>
            <p className="mt-1 whitespace-pre-line text-sm leading-relaxed">
              {forecast.body}
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
