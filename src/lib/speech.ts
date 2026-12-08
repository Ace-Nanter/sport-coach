"use client";

import { useSyncExternalStore } from "react";

/**
 * Microphone plumbing shared by the chat dictation and the runner's voice
 * commands. Everything degrades silently: no API, insecure context, or a
 * refused permission never crashes the app.
 *
 * Privacy: recognition runs inside the browser/OS engine; this app never
 * sends audio to its own server.
 */

/** Minimal structural type for SpeechRecognition-ish engines. */
export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult:
    | ((event: RecognitionResultEventLike) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export interface RecognitionResultEventLike {
  resultIndex: number;
  results: ArrayLike<
    RecognitionAlternativeLike & { isFinal: boolean }
  >;
}

export interface RecognitionAlternativeLike {
  0: { transcript: string };
  length: number;
}

type RecognitionCtor = new () => RecognitionLike;

type SpeechWindow = Window &
  typeof globalThis & {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };

/** "ok" | "no-api" (browser without the engine) | "insecure" (HTTP page). */
export type MicSupport = "unknown" | "ok" | "no-api" | "insecure";

export function micSupport(): MicSupport {
  if (typeof window === "undefined") return "unknown";
  const w = window as SpeechWindow;
  if (!w.SpeechRecognition && !w.webkitSpeechRecognition) {
    return "no-api";
  }
  // SpeechRecognition requires a secure context; never pretend otherwise.
  if (!w.isSecureContext) return "insecure";
  return "ok";
}

export function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noSubscribe = () => () => {};

/**
 * Mic support as a store-backed value: the server/hydration snapshot is
 * "unknown", the real capability is read right after hydration without
 * an effect-setState cascade (same semantics as the settings store).
 */
export function useMicSupport(): MicSupport {
  return useSyncExternalStore(noSubscribe, () => micSupport(), () => "unknown");
}

export const MIC_INSECURE_NOTE =
  "Micro indisponible en HTTP — nécessite HTTPS.";

export const MIC_NO_API_NOTE =
  "Dictée non supportée par ce navigateur.";

/** Only one microphone session at a time, app-wide. */
let currentMic: { stop(): void } | null = null;

function acquireMic(holder: { stop(): void }): () => void {
  currentMic?.stop();
  currentMic = holder;
  return () => {
    if (currentMic === holder) currentMic = null;
  };
}

export interface MicSession {
  stop(): void;
}

export interface DictationOptions {
  lang?: string;
  /** Full current dictation text: committed finals + live interim. */
  onText(full: string): void;
  onEnd(): void;
  /** Raw engine error names ("not-allowed", "network", "no-speech", …). */
  onError(kind: string): void;
}

/** Single-utterance dictation for the chat input. Returns null if unusable. */
export function createDictation(
  opts: DictationOptions,
): MicSession | null {
  const Ctor = getRecognitionCtor();
  if (!Ctor || micSupport() !== "ok") return null;

  const rec = new Ctor();
  rec.lang = opts.lang ?? "fr-FR";
  rec.continuous = false;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  let committed = "";
  let stopped = false;

  rec.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const transcript = result[0]?.transcript ?? "";
      if (result.isFinal) committed += transcript;
      else interim += transcript;
    }
    const full = `${committed} ${interim}`.replace(/\s+/g, " ").trim();
    if (full) opts.onText(full);
  };
  rec.onerror = (event) => {
    if (!stopped) opts.onError(event.error);
  };
  rec.onend = () => opts.onEnd();

  const session: MicSession = {
    stop() {
      stopped = true;
      try {
        rec.stop();
      } catch {
        // already stopped
      }
    },
  };
  const release = acquireMic(session);
  try {
    rec.start();
  } catch {
    release();
    return null;
  }
  return {
    stop() {
      session.stop();
      release();
    },
  };
}

export interface VoiceCommandSessionOptions {
  lang?: string;
  /** One call per final utterance; decide what to do with the text. */
  onUtterance(text: string): void;
}

/**
 * Continuous recognition for the runner wake words. Restarts itself on
 * `end` while the session is open (engines stop after silence), except
 * after a fatal error (permission refused, no capture device).
 */
export function createVoiceCommandSession(
  opts: VoiceCommandSessionOptions,
): MicSession | null {
  const Ctor = getRecognitionCtor();
  if (!Ctor || micSupport() !== "ok") return null;

  const rec = new Ctor();
  rec.lang = opts.lang ?? "fr-FR";
  rec.continuous = true;
  rec.interimResults = false;
  rec.maxAlternatives = 1;

  let stopped = false;
  let fatal = false;
  let restartTimer: number | null = null;

  rec.onresult = (event) => {
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (!result.isFinal) continue;
      const text = result[0]?.transcript ?? "";
      if (text.trim()) opts.onUtterance(text);
    }
  };
  rec.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      fatal = true; // no point restarting without the permission
    }
    // "no-speech" / "network" / "aborted": benign, restart on end.
  };
  rec.onend = () => {
    if (stopped || fatal) return;
    // Give the engine a beat before restarting; a tight loop would
    // hammer the browser and drain the battery.
    restartTimer = window.setTimeout(() => {
      restartTimer = null;
      if (stopped || fatal) return;
      try {
        rec.start();
      } catch {
        // already running — fine
      }
    }, 300);
  };

  const session: MicSession = {
    stop() {
      stopped = true;
      if (restartTimer != null) window.clearTimeout(restartTimer);
      try {
        rec.stop();
      } catch {
        // already stopped
      }
    },
  };
  const release = acquireMic(session);
  try {
    rec.start();
  } catch {
    release();
    return null;
  }
  return {
    stop() {
      session.stop();
      release();
    },
  };
}
