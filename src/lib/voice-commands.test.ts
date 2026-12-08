import { describe, expect, it } from "vitest";
import {
  normalizeUtterance,
  parseVoiceCommand,
  type VoiceCommand,
} from "@/lib/voice-commands";

describe("normalizeUtterance", () => {
  it("lowercases, strips accents and punctuation", () => {
    expect(normalizeUtterance("Vas-y !")).toBe("vas y");
    expect(normalizeUtterance("C'est parti !!")).toBe("c est parti");
    expect(normalizeUtterance("Arrête-toi")).toBe("arrete toi");
  });

  it("collapses repeated separators", () => {
    expect(normalizeUtterance("  vas   —y ")).toBe("vas y");
  });
});

describe("parseVoiceCommand — start", () => {
  it.each([
    ["vas-y"],
    ["vas y"],
    ["Vas-y !"],
    ["VAS-Y"],
    ["go"],
    ["Go !"],
    ["c'est parti"],
    ["C'est parti !"],
    ["cest parti"],
  ] as const)("matches %s", (utterance) => {
    expect(parseVoiceCommand(utterance)).toBe<VoiceCommand>("start");
  });
});

describe("parseVoiceCommand — next / pause / resume / quit", () => {
  it("recognises the next-segment keywords", () => {
    expect(parseVoiceCommand("suivant")).toBe<VoiceCommand>("next");
    expect(parseVoiceCommand("Suivant !")).toBe<VoiceCommand>("next");
    expect(parseVoiceCommand("passe")).toBe<VoiceCommand>("next");
    expect(parseVoiceCommand("Passe au suivant")).toBe<VoiceCommand>("next");
  });

  it("recognises the pause keywords, accents included", () => {
    expect(parseVoiceCommand("pause")).toBe<VoiceCommand>("pause");
    expect(parseVoiceCommand("Pause.")).toBe<VoiceCommand>("pause");
    expect(parseVoiceCommand("arrête-toi")).toBe<VoiceCommand>("pause");
    expect(parseVoiceCommand("arrête toi")).toBe<VoiceCommand>("pause");
    expect(parseVoiceCommand("Arrête-toi !")).toBe<VoiceCommand>("pause");
    expect(parseVoiceCommand("arrête")).toBe<VoiceCommand>("pause");
  });

  it("recognises resume", () => {
    expect(parseVoiceCommand("reprends")).toBe<VoiceCommand>("resume");
    expect(parseVoiceCommand("Reprends.")).toBe<VoiceCommand>("resume");
    expect(parseVoiceCommand("reprend")).toBe<VoiceCommand>("resume");
  });

  it("recognises quit", () => {
    expect(parseVoiceCommand("stop")).toBe<VoiceCommand>("quit");
    expect(parseVoiceCommand("Stop !")).toBe<VoiceCommand>("quit");
    expect(parseVoiceCommand("termine")).toBe<VoiceCommand>("quit");
    expect(parseVoiceCommand("Termine la séance")).toBe<VoiceCommand>("quit");
  });
});

describe("parseVoiceCommand — everything else is ignored", () => {
  it.each([
    ["bonjour coach"],
    ["quelle séance aujourd'hui"],
    [""],
    ["   "],
    ["gorgée"], // "go" as a substring must not match
    ["gorge"],
    ["on y va"],
    ["pardon"],
    ["reprendre le vélo"], // infinitive: not the resume keyword
  ] as const)("returns null for %s", (utterance) => {
    expect(parseVoiceCommand(utterance)).toBeNull();
  });
});
