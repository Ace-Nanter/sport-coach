import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  PREP_SECONDS_OPTIONS,
  coercePrepSeconds,
  parseSettings,
} from "@/lib/settings-store";

describe("coercePrepSeconds", () => {
  it("accepts exactly the four allowed values", () => {
    for (const value of PREP_SECONDS_OPTIONS) {
      expect(coercePrepSeconds(value)).toBe(value);
    }
  });

  it("falls back to 5 for anything else", () => {
    expect(coercePrepSeconds(undefined)).toBe(5);
    expect(coercePrepSeconds(4)).toBe(5);
    expect(coercePrepSeconds(-1)).toBe(5);
    expect(coercePrepSeconds("5")).toBe(5);
    expect(coercePrepSeconds(null)).toBe(5);
  });
});

describe("parseSettings", () => {
  it("keeps the legacy defaults for a payload written before this feature", () => {
    const settings = parseSettings({
      sound: false,
      vibrate: true,
      effortScale: 0.9,
      restScale: 1.25,
    });
    expect(settings).toEqual({
      ...DEFAULT_SETTINGS,
      sound: false,
      effortScale: 0.9,
      restScale: 1.25,
    });
    expect(settings.prepSeconds).toBe(5);
    expect(settings.readReplies).toBe(false);
    expect(settings.voiceCommands).toBe(false);
  });

  it("reads the new fields and coerces garbage", () => {
    const settings = parseSettings({
      prepSeconds: 10,
      readReplies: true,
      voiceCommands: true,
    });
    expect(settings.prepSeconds).toBe(10);
    expect(settings.readReplies).toBe(true);
    expect(settings.voiceCommands).toBe(true);

    const broken = parseSettings({ prepSeconds: 7, readReplies: 1 });
    expect(broken.prepSeconds).toBe(5);
    expect(broken.readReplies).toBe(false);
  });

  it("survives non-object payloads", () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings("nope")).toEqual(DEFAULT_SETTINGS);
  });
});
