import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeCoachDb, getDb } from "@/lib/db";
import { upsertForecast } from "@/lib/queries";
import { buildSystemPrompt, clipMessages, type ChatMessage } from "@/lib/coach";

const TODAY = "2026-01-05";

let tmpDir: string;

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-prompt-test-"));
  process.env.COACH_DB_PATH = path.join(tmpDir, "app.db");
  getDb();
});

afterAll(() => {
  closeCoachDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("buildSystemPrompt", () => {
  const prompt = buildSystemPrompt(TODAY);

  it("anchors the coach in the goal and the weekly norm", () => {
    expect(prompt).toContain("6-week conditioning");
    expect(prompt).toContain("3 séances de 20 min");
    expect(prompt).toContain("régularité");
  });

  it("carries today's date in French and the programme week", () => {
    expect(prompt).toContain("lundi 5 janvier");
    expect(prompt).toContain("Semaine 1/6");
    expect(prompt).toContain("Reprise — remettre les tissus en route");
  });

  it("embeds the three prescriptions of the week plus today's one verbatim", () => {
    expect(prompt).toContain("6 × 20 s corde / 40 s récup");
    expect(prompt).toContain("3 tours");
    expect(prompt).toContain("Vélo 25-30 min en endurance");
    expect(prompt).toContain("Prescription du jour");
  });

  it("embeds the reference warm-up", () => {
    expect(prompt).toContain("Échauffement de référence");
    expect(prompt).toContain("chevilles");
    expect(prompt).toContain("poignets");
  });

  it("embeds the hard coaching rules (never ask, no guilt, rope impact)", () => {
    expect(prompt).toContain("Ne demande");
    expect(prompt).toContain("lombaire");
    expect(prompt).toContain("poids");
    expect(prompt).toContain("culpabilisation");
    expect(prompt).toContain("jamais deux jours de suite");
    expect(prompt).toContain("chaussures amortissantes");
    expect(prompt).toContain("avant du pied");
    expect(prompt).toContain("110-130");
  });

  it("states the load rule and the verdict computed for today", () => {
    expect(prompt).toContain("moins de 5 jours");
    // Day one: the rope session happened the same day and its difficulty
    // was left unrated — the verdict is a normal session, no number.
    expect(prompt).toContain("0 j");
    expect(prompt).toContain("non chiffrée");
    expect(prompt).toContain("séance normale");
  });

  it("carries the last five sessions and the PRs, not the sixth session", () => {
    expect(prompt).toContain("2026-01-05");
    expect(prompt).toContain("2025-12-19");
    expect(prompt).toContain("FC moy 139");
    expect(prompt).not.toContain("2025-11-10");
    expect(prompt).not.toContain("2025-11-03");
    expect(prompt).toContain("Planche");
    expect(prompt).toContain("45 s");
    expect(prompt).toContain("Pompes");
  });

  it("renders the unrated difficulty as a dash, never as null", () => {
    expect(prompt).toContain("2026-01-05, 17 min, —");
    expect(prompt).not.toContain("null");
  });

  it("offers the two short sessions for time-constrained days", () => {
    expect(prompt).toContain("12-15 min");
    expect(prompt).toContain("Circuit poids du corps");
    expect(prompt).toContain("Shadow boxing");
  });

  it("sets the tone and the language", () => {
    expect(prompt).toContain("synthèse");
    expect(prompt).toContain("français");
  });

  it("carries the coach's latest forecast when one is active", () => {
    upsertForecast(
      getDb(),
      {
        horizonStart: "2026-01-14",
        title: "Semaine 2 — on installe le rythme",
        body: "Corde en blocs plus longs, attention aux mollets.",
      },
    );
    const updated = buildSystemPrompt(TODAY);
    expect(updated).toContain("Ce qui arrive");
    expect(updated).toContain("Semaine 2 — on installe le rythme");
    expect(updated).toContain("2026-01-14");
  });

  it("feeds the latest analyzed captures (date + analysis) to the coach", () => {
    const db = getDb();
    db.prepare(
      `INSERT INTO capture
         (file_path, mime, size_bytes, taken_on, label, analysis_text, analysis_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "1.jpg",
      "image/jpeg",
      1024,
      "2026-01-04",
      "Corde",
      "durée 24 min · FC 138 moy / 168 max · 712 sauts — régulier.",
      '{"duree_min":24}',
      "2026-01-04T20:00:00.000Z",
    );
    const updated = buildSystemPrompt(TODAY);
    expect(updated).toContain("Dernières captures analysées");
    expect(updated).toContain("2026-01-04");
    expect(updated).toContain("712 sauts");
  });
});

describe("clipMessages", () => {
  it("keeps only the last 12 messages by default", () => {
    const messages: ChatMessage[] = Array.from({ length: 20 }, (_, i) => ({
      role: i % 2 === 0 ? "user" as const : "assistant" as const,
      content: `message ${i}`,
    }));
    const clipped = clipMessages(messages);
    expect(clipped).toHaveLength(12);
    expect(clipped[0]?.content).toBe("message 8");
    expect(clipped.at(-1)?.content).toBe("message 19");
  });

  it("preserves short threads untouched", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: "salut" },
      { role: "assistant", content: "salut !" },
    ];
    expect(clipMessages(messages)).toEqual(messages);
  });
});
