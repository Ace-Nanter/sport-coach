"use client";

import { createLocalStore, type LocalStore } from "@/lib/local-store";

export interface Settings {
  sound: boolean;
  vibrate: boolean;
  effortScale: number;
  restScale: number;
  /** Seconds of get-ready countdown before each timed segment. */
  prepSeconds: number;
  /** Speak each new coach reply out loud (chat). */
  readReplies: boolean;
  /** Listen for wake words while the runner is open. Off by default. */
  voiceCommands: boolean;
}

export const PREP_SECONDS_OPTIONS = [0, 3, 5, 10] as const;
export const DEFAULT_PREP_SECONDS = 5;

/** Accept only the four allowed values; anything else falls back to 5. */
export function coercePrepSeconds(value: unknown): number {
  return typeof value === "number" &&
    (PREP_SECONDS_OPTIONS as readonly number[]).includes(value)
    ? value
    : DEFAULT_PREP_SECONDS;
}

export const DEFAULT_SETTINGS: Settings = {
  sound: true,
  vibrate: true,
  effortScale: 1,
  restScale: 1,
  prepSeconds: DEFAULT_PREP_SECONDS,
  readReplies: false,
  voiceCommands: false,
};

export const SETTINGS_KEY = "sport-coach:settings";

/** Exported for unit tests; keeps stored payloads forward-compatible. */
export function parseSettings(raw: unknown): Settings {
  const obj =
    typeof raw === "object" && raw !== null
      ? (raw as Partial<Settings>)
      : {};
  return {
    sound: obj.sound !== false,
    vibrate: obj.vibrate !== false,
    effortScale: typeof obj.effortScale === "number" ? obj.effortScale : 1,
    restScale: typeof obj.restScale === "number" ? obj.restScale : 1,
    prepSeconds: coercePrepSeconds(obj.prepSeconds),
    readReplies: obj.readReplies === true,
    voiceCommands: obj.voiceCommands === true,
  };
}

export const settingsStore: LocalStore<Settings> = createLocalStore<Settings>(
  SETTINGS_KEY,
  DEFAULT_SETTINGS,
  parseSettings,
);
