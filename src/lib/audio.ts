"use client";

let ctx: AudioContext | null = null;

type AudioWindow = Window &
  typeof globalThis & { webkitAudioContext?: typeof AudioContext };

/** Create/resume the AudioContext on a user gesture (the Start button). */
export function unlockAudio(): void {
  if (typeof window === "undefined") return;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
  }
  if (ctx.state === "suspended") void ctx.resume();
}

function tone(freq: number, durationMs: number, gain: number): void {
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    const now = ctx.currentTime;
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(gain, now + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);
    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationMs / 1000 + 0.05);
  } catch {
    // Audio is a bonus, never a blocker.
  }
}

/** Short blip during the last three seconds. */
export function playTick(): void {
  tone(880, 90, 0.12);
}

/** Long confident beep at the end of an effort segment. */
export function playEndStrong(): void {
  tone(520, 650, 0.22);
}

/** Softer beep at the end of a rest/transition. */
export function playEndSoft(): void {
  tone(392, 450, 0.1);
}

/** One short beep per pre-workout countdown second; sharper on the last. */
export function playPrepBeep(isLast: boolean): void {
  tone(isLast ? 1175 : 784, 90, 0.14);
}

/** Two quick rising notes on the "PARTEZ" flash. */
export function playGoBeep(): void {
  tone(880, 110, 0.16);
  if (typeof window === "undefined") return;
  window.setTimeout(() => tone(1318, 180, 0.18), 120);
}
