"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ExerciseVisual from "@/components/ExerciseVisual";
import {
  playEndSoft,
  playEndStrong,
  playGoBeep,
  playPrepBeep,
  playTick,
  unlockAudio,
} from "@/lib/audio";
import { useLocalStore } from "@/lib/local-store";
import { releaseWakeLock, requestWakeLock } from "@/lib/wakelock";
import {
  DEFAULT_SETTINGS,
  PREP_SECONDS_OPTIONS,
  settingsStore,
  type Settings,
} from "@/lib/settings-store";
import {
  MIC_INSECURE_NOTE,
  MIC_NO_API_NOTE,
  createVoiceCommandSession,
  useMicSupport,
} from "@/lib/speech";
import { parseVoiceCommand } from "@/lib/voice-commands";
import type { Workout } from "@/lib/workouts";

export interface RunnerContext {
  label: string;
  note?: string;
}

type Phase = "echauffement" | "travail" | "calme";
type StepKind = "warmup" | "effort" | "repos" | "transition" | "cooldown";

interface Step {
  label: string;
  seconds: number | null;
  kind: StepKind;
  phase: Phase;
  round?: string;
}

/** idle = ready; preparing/go = get-ready countdown; then the timer runs. */
type Status =
  | "idle"
  | "preparing"
  | "go"
  | "running"
  | "paused"
  | "step-done"
  | "finished";

/** Go flash duration once the countdown reaches zero. */
const GO_FLASH_MS = 700;

type FsMode = "off" | "native" | "immersive";

type FsElement = HTMLElement & {
  webkitRequestFullscreen?: () => void;
};
type FsDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
};

const PHASE_LABEL: Record<Phase, string> = {
  echauffement: "Échauffement",
  travail: "Travail",
  calme: "Retour au calme",
};

const KIND_BG: Record<StepKind, string> = {
  warmup: "bg-piste-green",
  effort: "bg-piste-red",
  repos: "bg-piste-blue",
  transition: "bg-piste-blue",
  cooldown: "bg-piste-green",
};

const KIND_DOT: Record<StepKind, string> = {
  warmup: "bg-piste-green",
  effort: "bg-piste-red",
  repos: "bg-piste-blue",
  transition: "bg-piste-blue",
  cooldown: "bg-piste-green",
};

const RING_C = 2 * Math.PI * 46;

function buildSteps(workout: Workout): Step[] {
  return [
    ...workout.warmup.map((s) => ({
      label: s.label,
      seconds: s.seconds ?? null,
      kind: "warmup" as const,
      phase: "echauffement" as const,
    })),
    ...workout.segments.map((s) => ({
      label: s.label,
      seconds: s.seconds,
      kind: s.kind as StepKind,
      phase: "travail" as const,
      round: s.round,
    })),
    ...workout.cooldown.map((s) => ({
      label: s.label,
      seconds: s.seconds ?? null,
      kind: "cooldown" as const,
      phase: "calme" as const,
    })),
  ];
}

function effectiveSeconds(
  step: Step,
  settings: Settings,
  adjust: number,
): number {
  if (step.seconds == null) return 0;
  let seconds = step.seconds;
  if (step.phase === "travail") {
    seconds =
      step.kind === "effort"
        ? step.seconds * settings.effortScale
        : step.seconds * settings.restScale;
  }
  return Math.max(1, Math.round(seconds + adjust));
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatDuration(seconds: number): string {
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

function vibrate(pattern: number | number[]): void {
  if (typeof navigator === "undefined") return;
  try {
    (
      navigator as Navigator & {
        vibrate?: (p: number | number[]) => boolean;
      }
    ).vibrate?.(pattern);
  } catch {
    // ignore
  }
}

function GearIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4.5 12.5l5 5L19.5 7"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 9l7 7 7-7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ExpandIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CompressIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 44x44 fullscreen toggle; the icon shows the current state. */
function FullscreenButton({
  mode,
  onToggle,
  variant,
}: {
  mode: FsMode;
  onToggle: () => void;
  variant: "muted" | "on-color";
}) {
  const active = mode !== "off";
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={active ? "Quitter le plein écran" : "Plein écran"}
      aria-pressed={active}
      className={
        variant === "on-color"
          ? "flex h-11 w-11 items-center justify-center rounded-full text-white/80 transition-colors hover:text-white"
          : "flex h-11 w-11 items-center justify-center rounded-xl text-muted transition-colors hover:text-ink"
      }
    >
      {active ? <CompressIcon /> : <ExpandIcon />}
    </button>
  );
}

/** Settings-sheet switch (role=switch, 44 px touch target). */
function Toggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`flex h-11 w-16 items-center rounded-full px-1 transition-colors ${
        checked ? "bg-piste-green" : "bg-surface-2"
      } ${disabled ? "opacity-40" : ""}`}
    >
      <span
        className={`block h-9 w-9 rounded-full bg-white transition-transform ${
          checked ? "translate-x-6" : ""
        }`}
      />
    </button>
  );
}

/** Shared timeline rows: current highlighted, past dimmed, upcoming muted. */
function StepsList({ steps, idx }: { steps: Step[]; idx: number }) {
  return (
    <ol className="space-y-1">
      {steps.map((s, i) => {
        const showRound =
          s.round !== undefined && s.round !== steps[i - 1]?.round;
        const done = i < idx;
        const current = i === idx;
        return (
          <Fragment key={`${i}-${s.label}`}>
            {showRound && (
              <li className="pt-2 text-xs font-medium text-muted">
                {s.round}
              </li>
            )}
            <li
              className={`flex min-h-9 items-center justify-between gap-2 rounded-lg px-2 text-sm ${
                current
                  ? "bg-surface-2 font-semibold"
                  : done
                    ? "text-muted/50"
                    : "text-muted"
              }`}
            >
              <span className="flex min-w-0 items-start gap-2">
                <span
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                    done ? "bg-muted/40" : KIND_DOT[s.kind]
                  }`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-3">{s.label}</span>
                  <span className="tabular block text-xs">
                    {s.seconds != null ? formatDuration(s.seconds) : "—"}
                  </span>
                </span>
              </span>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}

/** Warm-up as a checklist (desktop rail): ticked once the runner passed it. */
function WarmupChecklist({
  steps,
  warmupCount,
  idx,
}: {
  steps: Step[];
  warmupCount: number;
  idx: number;
}) {
  return (
    <section
      aria-label="Échauffement"
      className="rounded-2xl border border-white/5 bg-surface p-4"
    >
      <h2 className="text-lg font-semibold text-muted">Échauffement</h2>
      <ul className="mt-3 space-y-1">
        {steps.slice(0, warmupCount).map((s, i) => {
          const done = i < idx;
          const current = i === idx;
          return (
            <li
              key={`${i}-${s.label}`}
              className={`flex min-h-11 items-center gap-3 rounded-lg px-2 text-sm ${
                current
                  ? "bg-surface-2 font-semibold"
                  : done
                    ? "text-muted/50"
                    : "text-muted"
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                  done
                    ? "border-piste-green bg-piste-green text-night"
                    : current
                      ? "border-piste-blue text-piste-blue"
                      : "border-muted/40"
                }`}
              >
                {done && <CheckIcon />}
              </span>
              <ExerciseVisual label={s.label} size={48} loading="lazy" />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-3 block">{s.label}</span>
                <span className="tabular block text-xs">
                  {s.seconds != null ? formatDuration(s.seconds) : "—"}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function WorkoutRunner({
  workout,
  context,
}: {
  workout: Workout;
  context: RunnerContext;
}) {
  const router = useRouter();
  const steps = useMemo<Step[]>(() => buildSteps(workout), [workout]);
  const settings = useLocalStore(settingsStore, DEFAULT_SETTINGS);
  const setSettings = settingsStore.set;

  const [idx, setIdx] = useState(0);
  const [status, setStatus] = useState<Status>("idle");
  // Authoritative only while a timer runs or is paused; derived otherwise.
  const [remainingMs, setRemainingMs] = useState(0);
  const [runTotalMs, setRunTotalMs] = useState(0);
  const [adjusts, setAdjusts] = useState<Record<number, number>>({});
  const [panelOpen, setPanelOpen] = useState(false);
  // While open below md (768 px) the settings panel is a bottom sheet.
  const [sheetMode, setSheetMode] = useState(false);
  // Get-ready countdown ("preparing" then the "go" flash).
  const [prepLeftMs, setPrepLeftMs] = useState(0);
  // Fullscreen: native API, or the CSS immersive fallback.
  const [fsMode, setFsMode] = useState<FsMode>("off");
  // Mic availability ("unknown" until hydration, then the real capability).
  const micState = useMicSupport();

  const endsAtRef = useRef<number | null>(null);
  const beepedSecondRef = useRef<number | null>(null);
  const prepEndsAtRef = useRef<number | null>(null);
  const prepBeepedRef = useRef<number | null>(null);
  const statusRef = useRef(status);
  const panelRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Voice commands need the latest callbacks without restarting recognition.
  const actionsRef = useRef<{
    start: () => void;
    pause: () => void;
    resume: () => void;
    skip: () => void;
    quit: () => void;
  } | null>(null);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Track the shell mode while the panel is open: sheet (< md) vs popover.
  useEffect(() => {
    if (!panelOpen) return;
    const mq = window.matchMedia("(min-width: 768px)");
    const apply = () => setSheetMode(!mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [panelOpen]);

  // Sheet open: lock the page scroll, focus the first control and keep Tab
  // inside the panel. Escape closes.
  useEffect(() => {
    if (!panelOpen || !sheetMode) return;
    const scroller = scrollRef.current;
    const panel = panelRef.current;
    if (scroller) scroller.style.overflow = "hidden";

    const focusables = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>("button, input, select, a") ?? [],
      ).filter((el) => !el.hasAttribute("disabled"));

    focusables()[0]?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPanelOpen(false);
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = focusables();
      if (items.length === 0) return;
      const head = items[0];
      const tail = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && active === head) {
        event.preventDefault();
        tail.focus();
      } else if (!event.shiftKey && active === tail) {
        event.preventDefault();
        head.focus();
      } else if (!panel.contains(active)) {
        event.preventDefault();
        head.focus();
      }
    };
    panel?.addEventListener("keydown", onKeyDown);
    return () => {
      panel?.removeEventListener("keydown", onKeyDown);
      if (scroller) scroller.style.overflow = "";
    };
  }, [panelOpen, sheetMode]);

  const step = steps[idx];
  const scheduledMs =
    step?.seconds != null
      ? effectiveSeconds(step, settings, adjusts[idx] ?? 0) * 1000
      : 0;
  const timing = status === "running" || status === "paused";
  const clockMs = timing ? remainingMs : scheduledMs;
  const ringTotalMs = timing ? runTotalMs : scheduledMs;
  const fraction =
    ringTotalMs > 0
      ? Math.min(1, Math.max(0, clockMs / ringTotalMs))
      : 0;

  const finishStep = useCallback(() => {
    const current = steps[idx];
    if (settings.sound) {
      if (current?.kind === "effort") playEndStrong();
      else playEndSoft();
    }
    if (settings.vibrate) vibrate(250);
    endsAtRef.current = null;
    setRemainingMs(0);
    setStatus(idx >= steps.length - 1 ? "finished" : "step-done");
  }, [idx, steps, settings]);

  // Wall-clock tick: compute from endsAt, never decrement blindly. The
  // interval callback (asynchronous) also detects completion.
  useEffect(() => {
    if (status !== "running") return;
    const id = window.setInterval(() => {
      if (endsAtRef.current == null) return;
      const left = Math.max(0, endsAtRef.current - Date.now());
      if (left === 0) {
        finishStep();
        return;
      }
      setRemainingMs(left);
      const secLeft = Math.ceil(left / 1000);
      if (secLeft <= 3 && beepedSecondRef.current !== secLeft) {
        beepedSecondRef.current = secLeft;
        if (settings.sound) playTick();
        if (settings.vibrate) vibrate(60);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [status, settings.sound, settings.vibrate, finishStep]);

  // Get-ready countdown: same wall-clock discipline as the timer. One short
  // beep per second, sharper on the last; the live region announces each
  // number, then "PARTEZ".
  useEffect(() => {
    if (status !== "preparing") return;
    const id = window.setInterval(() => {
      if (prepEndsAtRef.current == null) return;
      const left = Math.max(0, prepEndsAtRef.current - Date.now());
      setPrepLeftMs(left);
      if (left === 0) {
        prepEndsAtRef.current = null;
        if (settings.sound) playGoBeep();
        if (settings.vibrate) vibrate(250);
        setStatus("go");
        return;
      }
      const secLeft = Math.ceil(left / 1000);
      if (prepBeepedRef.current !== secLeft) {
        prepBeepedRef.current = secLeft;
        if (settings.sound) playPrepBeep(secLeft === 1);
        if (settings.vibrate) vibrate(60);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [status, settings.sound, settings.vibrate]);

  // Re-ask for the wake lock and resync when returning to the foreground.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (statusRef.current === "running") {
        void requestWakeLock();
        if (endsAtRef.current != null) {
          setRemainingMs(Math.max(0, endsAtRef.current - Date.now()));
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      releaseWakeLock();
    };
  }, []);

  // Full-screen overlays (timer, countdown): the navigation they cover
  // must not be focusable.
  useEffect(() => {
    if (
      status !== "running" &&
      status !== "paused" &&
      status !== "preparing" &&
      status !== "go"
    ) {
      return;
    }
    const navs = Array.from(
      document.querySelectorAll<HTMLElement>("[data-app-nav]"),
    );
    navs.forEach((el) => el.setAttribute("inert", ""));
    return () => {
      navs.forEach((el) => el.removeAttribute("inert"));
    };
  }, [status]);

  // Fullscreen: prefer the native API; when it is missing or refused
  // (iPhone Safari, kiosk browsers) fall back to a CSS immersive mode.
  // Never trap the user: Escape and the always-visible button exit both.
  useEffect(() => {
    const doc = document as FsDocument;
    const onChange = () => {
      const active = document.fullscreenElement ?? doc.webkitFullscreenElement;
      setFsMode((cur) =>
        active ? "native" : cur === "native" ? "off" : cur,
      );
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    onChange();
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      // Leaving /seance must not leave a half-fullscreen shell behind.
      document.documentElement.classList.remove("immersive");
      if (document.fullscreenElement ?? doc.webkitFullscreenElement) {
        const exit =
          document.exitFullscreen?.bind(document) ??
          doc.webkitExitFullscreen?.bind(doc);
        try {
          void exit?.();
        } catch {
          // already exiting
        }
      }
    };
  }, []);

  const enterFullscreen = useCallback(async () => {
    const el = document.documentElement as FsElement;
    const request =
      el.requestFullscreen?.bind(el) ??
      el.webkitRequestFullscreen?.bind(el);
    if (request) {
      try {
        await request();
        setFsMode("native");
        return;
      } catch {
        // refused → immersive fallback below
      }
    }
    document.documentElement.classList.add("immersive");
    setFsMode("immersive");
  }, []);

  const exitFullscreen = useCallback(() => {
    const doc = document as FsDocument;
    if (document.fullscreenElement ?? doc.webkitFullscreenElement) {
      const exit =
        document.exitFullscreen?.bind(document) ??
        doc.webkitExitFullscreen?.bind(doc);
      try {
        void exit?.();
      } catch {
        // already exiting
      }
      setFsMode("off");
      return;
    }
    document.documentElement.classList.remove("immersive");
    setFsMode("off");
  }, []);

  // Escape also leaves the CSS immersive mode (native is handled by the
  // browser itself, then synced via fullscreenchange).
  useEffect(() => {
    if (fsMode !== "immersive") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") exitFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fsMode, exitFullscreen]);

  const toggleFullscreen = useCallback(() => {
    if (fsMode === "off") void enterFullscreen();
    else exitFullscreen();
  }, [fsMode, enterFullscreen, exitFullscreen]);

  const beginRun = useCallback(
    (nextIdx: number) => {
      unlockAudio();
      void requestWakeLock();
      const next = steps[nextIdx];
      if (!next || next.seconds == null) {
        setStatus("finished");
        return;
      }
      const secs = effectiveSeconds(next, settings, adjusts[nextIdx] ?? 0);
      const total = secs * 1000;
      setRunTotalMs(total);
      beepedSecondRef.current = null;
      endsAtRef.current = Date.now() + total;
      setRemainingMs(total);
      setStatus("running");
    },
    [steps, settings, adjusts],
  );

  const beginRunRef = useRef(beginRun);
  useEffect(() => {
    beginRunRef.current = beginRun;
  }, [beginRun]);

  // "PARTEZ" flash, then the segment timer starts on its own. The effect
  // cleanup is the cancel path: Annuler or unmount clears the timeout.
  useEffect(() => {
    if (status !== "go") return;
    const id = window.setTimeout(() => beginRunRef.current(idx), GO_FLASH_MS);
    return () => window.clearTimeout(id);
  }, [status, idx]);

  // Démarrer → get-ready countdown (unless disabled), then the timer.
  // Reachable from idle/step-done only, so pressing twice or a repeated
  // wake word can never double-trigger.
  const start = useCallback(() => {
    if (status !== "idle" && status !== "step-done") return;
    const nextIdx = status === "step-done" ? idx + 1 : idx;
    const next = steps[nextIdx];
    if (!next) {
      setStatus("finished");
      return;
    }
    setIdx(nextIdx);
    if (next.seconds == null) {
      // Untimed step: pressing start just moves on.
      setStatus(nextIdx >= steps.length - 1 ? "finished" : "step-done");
      return;
    }
    if (settings.prepSeconds > 0) {
      unlockAudio();
      prepEndsAtRef.current = Date.now() + settings.prepSeconds * 1000;
      prepBeepedRef.current = null;
      setPrepLeftMs(settings.prepSeconds * 1000);
      setStatus("preparing");
      return;
    }
    beginRun(nextIdx);
  }, [status, idx, steps, settings, beginRun]);

  const cancelPrep = useCallback(() => {
    prepEndsAtRef.current = null;
    setStatus("idle");
  }, []);

  const pause = useCallback(() => {
    if (status !== "running") return;
    const left =
      endsAtRef.current != null
        ? Math.max(0, endsAtRef.current - Date.now())
        : remainingMs;
    setRemainingMs(left);
    endsAtRef.current = null;
    setStatus("paused");
  }, [status, remainingMs]);

  const resume = useCallback(() => {
    if (status !== "paused") return;
    void requestWakeLock();
    endsAtRef.current = Date.now() + remainingMs;
    setStatus("running");
  }, [status, remainingMs]);

  const goTo = useCallback((next: number) => {
    endsAtRef.current = null;
    prepEndsAtRef.current = null;
    setIdx(next);
    setStatus("idle");
  }, []);

  const skip = useCallback(() => {
    if (idx >= steps.length - 1) {
      endsAtRef.current = null;
      prepEndsAtRef.current = null;
      setStatus("finished");
      return;
    }
    goTo(idx + 1);
  }, [idx, steps.length, goTo]);

  const prev = useCallback(() => {
    if (idx === 0) return;
    goTo(idx - 1);
  }, [idx, goTo]);

  const bump = useCallback(
    (delta: number) => {
      const current = steps[idx];
      if (!current || current.seconds == null) return;
      setAdjusts((old) => ({ ...old, [idx]: (old[idx] ?? 0) + delta }));
      if (status === "running") {
        if (endsAtRef.current != null) {
          endsAtRef.current += delta * 1000;
          setRunTotalMs((t) => t + delta * 1000);
          setRemainingMs(Math.max(0, endsAtRef.current - Date.now()));
        }
      } else if (status === "paused") {
        setRunTotalMs((t) => t + delta * 1000);
        setRemainingMs((ms) => Math.max(0, ms + delta * 1000));
      }
    },
    [idx, steps, status],
  );

  const quit = useCallback(() => {
    if (
      statusRef.current === "running" &&
      !window.confirm("Un timer est en cours. Quitter la séance ?")
    ) {
      return;
    }
    releaseWakeLock();
    router.push("/");
  }, [router]);

  // Voice commands run against the latest callbacks; recognition itself
  // only restarts when the setting or the mic state changes.
  useEffect(() => {
    actionsRef.current = { start, pause, resume, skip, quit };
  });

  useEffect(() => {
    if (!settings.voiceCommands || micState !== "ok") return;
    const session = createVoiceCommandSession({
      onUtterance: (text) => {
        const command = parseVoiceCommand(text);
        if (!command) return; // anything else is ignored
        const actions = actionsRef.current;
        if (!actions) return;
        const st = statusRef.current;
        switch (command) {
          case "start":
            if (st === "idle" || st === "step-done") actions.start();
            break;
          case "next":
            actions.skip();
            break;
          case "pause":
            actions.pause();
            break;
          case "resume":
            actions.resume();
            break;
          case "quit":
            actions.quit();
            break;
        }
      },
    });
    return () => session?.stop();
  }, [settings.voiceCommands, micState]);

  const nextStep =
    status === "step-done" || status === "idle"
      ? steps[idx + 1]
      : undefined;
  // Next-step preview for the full-screen runner ("Suivant · nom · m:ss").
  const upcoming = steps[idx + 1];
  const kind = step?.kind ?? "effort";

  if (status === "finished") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-2xl font-semibold">Séance terminée</h1>
        <p className="text-muted">{workout.title}</p>
        <Link
          href="/"
          className="mt-4 flex h-14 w-full max-w-xs items-center justify-center rounded-2xl bg-piste-blue text-base font-semibold text-night"
        >
          Retour à aujourd&apos;hui
        </Link>
      </div>
    );
  }

  // Full-screen timer while a segment runs (or is paused).
  if (status === "running" || status === "paused") {
    return (
      <div
        className={`fixed inset-0 z-50 flex flex-col ${KIND_BG[kind]} pt-[env(safe-area-inset-top)] pb-[max(1.5rem,env(safe-area-inset-bottom))]`}
      >
        <div className="flex items-center justify-between px-3 py-1 md:mx-auto md:w-[28rem]">
          <button
            type="button"
            onClick={quit}
            aria-label="Quitter la séance"
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/80"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
          <p className="text-sm font-medium text-white/80">
            {PHASE_LABEL[step?.phase ?? "travail"]}
            {step?.round ? ` · ${step.round}` : ""}
          </p>
          <FullscreenButton
            mode={fsMode}
            onToggle={toggleFullscreen}
            variant="on-color"
          />
        </div>

        <div className="relative mx-auto my-auto aspect-square w-[min(72vw,26rem)]">
          <svg
            viewBox="0 0 100 100"
            className="h-full w-full -rotate-90"
            aria-hidden="true"
          >
            <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="3.5" />
            <circle
              cx="50" cy="50" r="46" fill="none" stroke="white" strokeWidth="3.5"
              strokeLinecap="round" strokeDasharray={RING_C}
              strokeDashoffset={RING_C * (1 - fraction)}
            />
          </svg>
          <p
            aria-live="polite"
            aria-label={`${formatClock(clockMs)} restantes`}
            className="tabular absolute inset-0 flex items-center justify-center text-[clamp(4rem,20vw,11rem)] font-semibold leading-none text-white md:text-[clamp(4rem,17vw,9.5rem)]"
          >
            {formatClock(clockMs)}
          </p>
        </div>

        <div className="flex items-center justify-center gap-4 px-6 pb-2">
          <ExerciseVisual label={step?.label} size={96} sizeMd={128} />
          <p className="min-w-0 flex-1 text-lg font-medium text-white">
            {step?.label}
          </p>
        </div>
        {status === "paused" && (
          <p className="pb-2 text-center text-sm text-white/80">En pause</p>
        )}

        {upcoming && (
          <p className="pb-3 text-center text-sm text-white/80">
            Suivant · {upcoming.label} ·{" "}
            <span className="tabular">
              {formatClock(
                effectiveSeconds(upcoming, settings, adjusts[idx + 1] ?? 0) *
                  1000,
              )}
            </span>
          </p>
        )}

        <div className="mx-auto flex w-full items-center gap-3 px-4 md:max-w-[28rem]">
          <button
            type="button"
            onClick={prev}
            className="h-14 flex-1 rounded-2xl border border-white/40 text-sm font-medium text-white"
          >
            Précédent
          </button>
          {status === "running" ? (
            <button
              type="button"
              onClick={pause}
              className="h-14 flex-[2] rounded-2xl bg-white text-base font-semibold text-night"
            >
              Pause
            </button>
          ) : (
            <button
              type="button"
              onClick={resume}
              className="h-14 flex-[2] rounded-2xl bg-white text-base font-semibold text-night"
            >
              Reprendre
            </button>
          )}
          <button
            type="button"
            onClick={skip}
            className="h-14 flex-1 rounded-2xl border border-white/40 text-sm font-medium text-white"
          >
            Passer
          </button>
        </div>
      </div>
    );
  }

  // Full-screen get-ready countdown, then the "PARTEZ" flash.
  if (status === "preparing" || status === "go") {
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-night pt-[env(safe-area-inset-top)] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between px-3 py-1 md:mx-auto md:w-[28rem]">
          <button
            type="button"
            onClick={quit}
            aria-label="Quitter la séance"
            className="flex h-11 w-11 items-center justify-center rounded-full text-muted"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
          <p className="text-sm font-medium text-muted">
            {PHASE_LABEL[step?.phase ?? "travail"]}
            {step?.round ? ` · ${step.round}` : ""}
          </p>
          <FullscreenButton
            mode={fsMode}
            onToggle={toggleFullscreen}
            variant="on-color"
          />
        </div>

        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          {status === "go" ? (
            <p
              aria-live="assertive"
              className="text-[clamp(3.5rem,18vw,10rem)] font-semibold leading-none text-piste-green"
            >
              PARTEZ
            </p>
          ) : (
            <>
              <p className="text-2xl font-semibold text-muted md:text-3xl">
                PRÊT&nbsp;?
              </p>
              <p
                role="status"
                aria-live="polite"
                className="tabular text-[clamp(5rem,24vw,12rem)] font-semibold leading-none"
              >
                {Math.max(1, Math.ceil(prepLeftMs / 1000))}
              </p>
            </>
          )}
          <div className="flex items-center gap-4">
            <ExerciseVisual label={step?.label} size={96} sizeMd={128} />
            <p className="max-w-[16rem] text-lg font-medium">{step?.label}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={cancelPrep}
          className="mx-auto h-14 w-full max-w-[28rem] rounded-2xl border border-white/40 text-base font-medium text-white"
        >
          Annuler
        </button>
      </div>
    );
  }

  // Idle / between-segments view.
  return (
    <div ref={scrollRef} className="relative h-full overflow-y-auto">
      <div className="px-4 pb-10 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6">
        <header className="flex items-center justify-between">
          <button
            type="button"
            onClick={quit}
            className="flex h-11 items-center gap-1.5 rounded-xl px-2 text-muted transition-colors hover:text-ink md:hidden"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-sm">Aujourd&apos;hui</span>
          </button>
          <div className="flex items-center gap-1">
            <FullscreenButton
              mode={fsMode}
              onToggle={toggleFullscreen}
              variant="muted"
            />
            <button
              type="button"
              onClick={() => setPanelOpen((v) => !v)}
              aria-label="Réglages"
              aria-expanded={panelOpen}
              className="flex h-11 w-11 items-center justify-center rounded-xl text-muted transition-colors hover:text-ink"
            >
              <GearIcon />
            </button>
          </div>
        </header>

        <p className="mt-3 text-sm text-muted">{context.label}</p>
        <h1 className="mt-0.5 text-xl font-semibold leading-tight md:text-2xl xl:text-[1.75rem]">
          {workout.title}
        </h1>
        <p className="mt-1 text-sm text-muted">{workout.focus}</p>
        {workout.notes && (
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {workout.notes}
          </p>
        )}
        {context.note && (
          <p className="mt-2 text-sm text-piste-blue">{context.note}</p>
        )}

        {/* Sheet backdrop — mobile only; tapping outside closes. */}
        {panelOpen && (
          <div
            aria-hidden="true"
            onClick={() => setPanelOpen(false)}
            className="fixed inset-0 z-40 bg-night/70 md:hidden"
          />
        )}

        {panelOpen && (
          <section
            ref={panelRef}
            aria-label="Réglages"
            role={sheetMode ? "dialog" : undefined}
            aria-modal={sheetMode || undefined}
            className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] space-y-4 overflow-y-auto rounded-t-3xl border-t border-white/10 bg-surface p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:absolute md:inset-x-auto md:bottom-auto md:right-6 md:top-[3.5rem] md:z-20 md:max-h-none md:mt-0 md:w-[22rem] md:rounded-2xl md:border md:border-white/10 md:p-5 md:pb-5 md:shadow-2xl md:shadow-black/50"
          >
            <div className="flex items-start justify-between">
              <p className="text-sm font-semibold md:text-base">Réglages</p>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                aria-label="Fermer les réglages"
                className="-mr-1 -mt-1 flex h-11 w-11 items-center justify-center rounded-xl text-muted transition-colors hover:text-ink"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Son</span>
              <Toggle
                label="Son"
                checked={settings.sound}
                onChange={() =>
                  setSettings({ ...settings, sound: !settings.sound })
                }
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Vibration</span>
              <Toggle
                label="Vibration"
                checked={settings.vibrate}
                onChange={() =>
                  setSettings({ ...settings, vibrate: !settings.vibrate })
                }
              />
            </div>

            <div>
              <p className="text-sm">Préparation avant chaque exercice</p>
              <div className="mt-2 flex gap-2">
                {PREP_SECONDS_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={settings.prepSeconds === opt}
                    onClick={() =>
                      setSettings({ ...settings, prepSeconds: opt })
                    }
                    className={`h-11 flex-1 rounded-xl text-sm font-medium ${
                      settings.prepSeconds === opt
                        ? "bg-piste-blue text-night"
                        : "bg-surface-2"
                    }`}
                  >
                    {opt === 0 ? "Aucun" : `${opt}\u00A0s`}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-muted">
                Décompte plein écran avec bips avant chaque segment, puis
                PARTEZ&nbsp;— le temps de se mettre en position.
              </p>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-sm">Lire les réponses à voix haute</span>
              <Toggle
                label="Lire les réponses à voix haute"
                checked={settings.readReplies}
                onChange={() =>
                  setSettings({ ...settings, readReplies: !settings.readReplies })
                }
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <span className="text-sm">Commandes vocales</span>
                <Toggle
                  label="Commandes vocales"
                  checked={settings.voiceCommands}
                  disabled={micState !== "ok"}
                  onChange={() =>
                    setSettings({
                      ...settings,
                      voiceCommands: !settings.voiceCommands,
                    })
                  }
                />
              </div>
              {micState === "insecure" && (
                <p className="mt-2 text-xs text-muted">{MIC_INSECURE_NOTE}</p>
              )}
              {micState === "no-api" && (
                <p className="mt-2 text-xs text-muted">{MIC_NO_API_NOTE}</p>
              )}
              {micState === "ok" && (
                <p className="mt-2 text-xs text-muted">
                  «&nbsp;vas-y&nbsp;» / «&nbsp;go&nbsp;» : pré-décompte + départ
                  · «&nbsp;suivant&nbsp;» / «&nbsp;passe&nbsp;» : segment
                  suivant · «&nbsp;pause&nbsp;» /
                  «&nbsp;arrête-toi&nbsp;» : pause · «&nbsp;reprends&nbsp;» :
                  reprise · «&nbsp;stop&nbsp;» / «&nbsp;termine&nbsp;» :
                  quitter le runner.
                </p>
              )}
              <p className="mt-2 text-xs text-muted">
                La reconnaissance vocale est faite par le navigateur / OS&nbsp;:
                aucun audio n&apos;est envoyé à notre serveur.
              </p>
            </div>

            <div>
              <p className="text-sm">Je suis fatigué</p>
              <div className="mt-2 flex gap-2">
                {[
                  { label: "Efforts −10 %", value: 0.9 },
                  { label: "Efforts −20 %", value: 0.8 },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={settings.effortScale === opt.value}
                    onClick={() =>
                      setSettings({
                        ...settings,
                        effortScale:
                          settings.effortScale === opt.value ? 1 : opt.value,
                      })
                    }
                    className={`h-11 flex-1 rounded-xl text-sm font-medium ${
                      settings.effortScale === opt.value
                        ? "bg-piste-red text-white"
                        : "bg-surface-2"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-sm">Plus de récup</p>
              <div className="mt-2 flex gap-2">
                {[
                  { label: "Récup +25 %", value: 1.25 },
                  { label: "Récup +50 %", value: 1.5 },
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={settings.restScale === opt.value}
                    onClick={() =>
                      setSettings({
                        ...settings,
                        restScale:
                          settings.restScale === opt.value ? 1 : opt.value,
                      })
                    }
                    className={`h-11 flex-1 rounded-xl text-sm font-medium ${
                      settings.restScale === opt.value
                        ? "bg-piste-blue text-night"
                        : "bg-surface-2"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-sm">
                Segment courant{" "}
                {(adjusts[idx] ?? 0) !== 0 && (
                  <span className="tabular text-muted">
                    ({adjusts[idx] > 0 ? "+" : ""}
                    {adjusts[idx]} s)
                  </span>
                )}
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => bump(-5)}
                  className="h-11 flex-1 rounded-xl bg-surface-2 text-sm font-medium"
                >
                  −5 s
                </button>
                <button
                  type="button"
                  onClick={() => bump(5)}
                  className="h-11 flex-1 rounded-xl bg-surface-2 text-sm font-medium"
                >
                  +5 s
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setSettings(DEFAULT_SETTINGS);
                setAdjusts({});
              }}
              className="h-11 w-full rounded-xl bg-surface-2 text-sm font-medium transition hover:brightness-110"
            >
              Réinitialiser les réglages
            </button>
            <p className="text-xs text-muted">
              Les presets s&apos;appliquent aux prochains segments.
            </p>
          </section>
        )}

        {/* Two columns only when both can breathe: the right rail keeps a
            280-352 px floor (no clipped consignes), so the grid starts at
            xl (1200 px) and the page stacks below — including at 1024. */}
        <div className="mt-4 xl:grid xl:grid-cols-[3fr_minmax(280px,22rem)] xl:items-start xl:gap-8">
          <section className="rounded-2xl border border-white/5 bg-surface p-5 md:p-6">
            {status === "step-done" ? (
              <div className="flex items-start gap-4">
                <ExerciseVisual label={nextStep?.label} size={96} sizeMd={128} />
                <div className="min-w-0">
                  <p className="text-sm text-muted">Segment terminé</p>
                  <p className="mt-1 text-lg font-semibold">
                    {nextStep ? `Suivant : ${nextStep.label}` : "Fin de la séance"}
                  </p>
                  {nextStep && (
                    <p className="tabular mt-1 text-sm text-muted">
                      {formatDuration(
                        effectiveSeconds(
                          nextStep,
                          settings,
                          adjusts[idx + 1] ?? 0,
                        ),
                      )}
                      {nextStep.round ? ` · ${nextStep.round}` : ""}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-4">
                <ExerciseVisual label={step?.label} size={96} sizeMd={128} />
                <div className="min-w-0">
                  <p className="text-sm text-muted">
                    {PHASE_LABEL[step?.phase ?? "travail"]}
                    {step?.round ? ` · ${step.round}` : ""}
                  </p>
                  <p className="mt-1 text-lg font-semibold">{step?.label}</p>
                  <p className="tabular mt-1 text-sm text-muted md:hidden">
                    {formatClock(clockMs)}
                  </p>
                </div>
              </div>
            )}

            {/* Hero countdown — tablet and desktop; the timer stays the
                dominant element, nothing competes with it. */}
            <div className="hidden items-center justify-center py-6 md:flex lg:py-10">
              <p className="tabular text-[clamp(4rem,18vw,13rem)] font-semibold leading-none">
                {formatClock(clockMs)}
              </p>
            </div>

            {status !== "step-done" && nextStep && (
              <p className="mt-3 text-sm text-muted">
                Suivant · {nextStep.label} ·{" "}
                <span className="tabular">
                  {formatClock(
                    effectiveSeconds(nextStep, settings, adjusts[idx + 1] ?? 0) *
                      1000,
                  )}
                </span>
              </p>
            )}

            <button
              type="button"
              onClick={start}
              className="mt-4 flex h-16 w-full items-center justify-center rounded-2xl bg-piste-blue text-lg font-semibold text-night transition hover:brightness-110"
            >
              Démarrer
            </button>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={prev}
                disabled={idx === 0}
                className="h-12 rounded-2xl bg-surface-2 text-sm font-medium transition hover:brightness-110 disabled:opacity-40 disabled:hover:brightness-100"
              >
                Segment précédent
              </button>
              <button
                type="button"
                onClick={skip}
                className="h-12 rounded-2xl bg-surface-2 text-sm font-medium transition hover:brightness-110"
              >
                Passer ce segment
              </button>
            </div>
          </section>

          {/* Right rail — desktop (≥ 1200 px): warm-up checklist, then the
              timeline. Below xl the same wrapper stacks in the page flow,
              so there is exactly ONE timeline in the DOM at every width
              (35 segment <li>), and the grid always has two direct
              children. Named breakpoints only — no arbitrary media query,
              so cascade order cannot betray the layout again. */}
          <div>
            {workout.warmup.length > 0 && (
              <div className="hidden xl:block">
                <WarmupChecklist
                  steps={steps}
                  warmupCount={workout.warmup.length}
                  idx={idx}
                />
              </div>
            )}
            <details className="group mt-4 rounded-2xl border border-white/5 bg-surface">
              <summary className="flex min-h-11 cursor-pointer select-none list-none items-center justify-between rounded-2xl px-4 py-3 text-sm font-semibold text-muted [&::-webkit-details-marker]:hidden">
                Déroulé — {steps.length} segments
                <span className="flex h-5 w-5 items-center justify-center transition-transform group-open:rotate-180">
                  <ChevronDown />
                </span>
              </summary>
              <div className="px-4 pb-4">
                <StepsList steps={steps} idx={idx} />
              </div>
            </details>
            <p className="mt-3 px-1 text-xs text-muted/70">
              <Link
                href="/credits"
                className="underline underline-offset-2 transition-colors hover:text-ink"
              >
                Crédits des illustrations
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
