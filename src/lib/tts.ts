"use client";

import { useSyncExternalStore } from "react";

/**
 * speechSynthesis wrapper: reads coach replies out loud in French when a
 * fr voice is available. Unlike the microphone, TTS is not gated on a
 * secure context — it keeps working on plain HTTP.
 */

interface SpeakOptions {
  onEnd?: () => void;
}

export function hasSpeechSynthesis(): boolean {
  return (
    typeof window !== "undefined" && "speechSynthesis" in window
  );
}

function pickFrenchVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((v) => v.lang?.toLowerCase().startsWith("fr-fr")) ??
    voices.find((v) => v.lang?.toLowerCase().startsWith("fr")) ??
    null
  );
}

/** Speak text in French; cancels whatever is being read first. */
export function speakFrench(text: string, opts: SpeakOptions = {}): void {
  if (typeof window === "undefined" || !hasSpeechSynthesis()) return;
  const synth = window.speechSynthesis;
  // Reading the same reply twice, or two replies at once, is noise.
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const voice = pickFrenchVoice();
  if (voice) utterance.voice = voice;
  utterance.lang = "fr-FR";
  if (opts.onEnd) {
    utterance.onend = () => opts.onEnd?.();
    utterance.onerror = () => opts.onEnd?.();
  }
  synth.speak(utterance);
}

/** Stop any reading in progress. */
export function stopSpeaking(): void {
  if (typeof window === "undefined" || !hasSpeechSynthesis()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}

const noSubscribe = () => () => {};

/** TTS availability as a store-backed value (server snapshot: false). */
export function useTtsAvailable(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => hasSpeechSynthesis(),
    () => false,
  );
}
