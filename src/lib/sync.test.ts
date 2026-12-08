import { describe, expect, it } from "vitest";
import bundled from "../../data/coach-history.example.json";
import {
  MAX_BODY_BYTES,
  coachAuth,
  rateLimit,
  tokenMatches,
  validateForecastPayload,
  validatePlannedOverride,
  validateSyncPayload,
} from "@/lib/sync";

function session(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    date: "2026-01-05",
    duration_min: 17,
    difficulty: null,
    activities: ["corde à sauter 16:30 (712 sauts)"],
    jumps: 712,
    ...overrides,
  };
}

describe("validateSyncPayload", () => {
  it("accepts the bundled demo history verbatim (unrated difficulty included)", () => {
    const result = validateSyncPayload(bundled);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.sessions).toBe(7);
  });

  it("rejects non-object bodies with the reason", () => {
    for (const body of [null, [], "nope", 42]) {
      const result = validateSyncPayload(body);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain("JSON object");
    }
  });

  it("rejects an empty or missing sessions array", () => {
    for (const body of [{}, { sessions: [] }, { sessions: "nope" }]) {
      const result = validateSyncPayload(body);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain("non-empty array");
    }
  });

  it("rejects a session with an invalid date", () => {
    const result = validateSyncPayload({ sessions: [session({ date: "5 janv. 2026" })] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("sessions[0].date");
  });

  it("rejects a non-numeric duration_min", () => {
    const result = validateSyncPayload({ sessions: [session({ duration_min: "17" })] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("sessions[0].duration_min");
  });

  it("rejects non-array activities", () => {
    const result = validateSyncPayload({ sessions: [session({ activities: "corde" })] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("sessions[0].activities");
  });

  it("rejects a non-numeric, non-null difficulty", () => {
    const result = validateSyncPayload({ sessions: [session({ difficulty: "dur" })] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("sessions[0].difficulty");
  });

  it("accepts a rated difficulty as a plain number", () => {
    const result = validateSyncPayload({ sessions: [session({ difficulty: 7.5 })] });
    expect(result.ok).toBe(true);
  });
});

describe("validateSyncPayload — optional sections", () => {
  it("rejects a non-numeric prs value with the reason", () => {
    const result = validateSyncPayload({ sessions: [session()], prs: { planche_sec: "40" } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("prs.planche_sec");
  });

  it("rejects a malformed manque", () => {
    const result = validateSyncPayload({
      sessions: [session()],
      manques: [{ date: "hier", jour: "lundi", raison: "x" }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("manques[0].date");
  });

  it("rejects a programme week without prescriptions", () => {
    const result = validateSyncPayload({
      sessions: [session()],
      plan: { programme: { semaines: [{ n: 1, titre: "W1" }] } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("semaines[0].lundi");
  });

  it("accepts the bundled demo payload with every optional section", () => {
    const result = validateSyncPayload(bundled);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.sessions).toBe(7);
  });
});

describe("coachAuth", () => {
  const original = process.env.COACH_SYNC_TOKEN;

  function authed(token: string | null): Request {
    return new Request("http://localhost/api/coach/x", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  }

  it("passes with the right token and rejects a wrong one", () => {
    process.env.COACH_SYNC_TOKEN = "secret";
    expect(coachAuth(authed("secret"))).toEqual({ ok: true });
    expect(coachAuth(authed("wrong"))).toMatchObject({ ok: false, status: 401 });
    expect(coachAuth(authed(null))).toMatchObject({ ok: false, status: 401 });
    process.env.COACH_SYNC_TOKEN = original;
  });

  it("answers 503 when no token is configured", () => {
    delete process.env.COACH_SYNC_TOKEN;
    expect(coachAuth(authed("secret"))).toMatchObject({ ok: false, status: 503 });
    process.env.COACH_SYNC_TOKEN = original;
  });
});

describe("validateForecastPayload", () => {
  const valid = {
    horizon_start: "2026-12-09",
    title: "Semaine 2",
    body: "On installe le rythme.",
  };

  it("normalizes a valid payload", () => {
    const result = validateForecastPayload({ ...valid, payload: { focus: 2 } });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.input.horizonStart).toBe("2026-12-09");
      expect(result.input.horizonEnd).toBeNull();
      expect(result.input.payload).toEqual({ focus: 2 });
    }
  });

  it("rejects a horizon_end before horizon_start", () => {
    const result = validateForecastPayload({
      ...valid,
      horizon_end: "2026-12-01",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("horizon_end");
  });

  it("rejects an oversized body", () => {
    const result = validateForecastPayload({ ...valid, body: "x".repeat(4001) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("body");
  });
});

describe("validatePlannedOverride", () => {
  it("accepts a partial override and keeps unknown fields out", () => {
    const result = validatePlannedOverride({ status: "skipped" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input).toEqual({ status: "skipped" });
  });

  it("accepts null to clear a note", () => {
    const result = validatePlannedOverride({ note: null });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input.note).toBeNull();
  });

  it("rejects an unknown status and an empty body", () => {
    const bad = validatePlannedOverride({ status: "banana" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toContain("status");

    const empty = validatePlannedOverride({});
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.reason).toContain("at least one");
  });
});

describe("tokenMatches", () => {
  it("accepts the exact token and rejects everything else", () => {
    expect(tokenMatches("test-token", "test-token")).toBe(true);
    expect(tokenMatches(undefined, "test-token")).toBe(false);
    expect(tokenMatches("", "test-token")).toBe(false);
    expect(tokenMatches("wrong-token", "test-token")).toBe(false);
    // Different lengths never match, whatever the content.
    expect(tokenMatches("t", "test-token")).toBe(false);
    expect(tokenMatches("test-token-with-padding", "test-token")).toBe(false);
  });
});

describe("rateLimit", () => {
  it("allows 10 requests per minute per key and blocks the 11th", () => {
    const key = `sync-test-${Date.now()}-${Math.random()}`;
    const start = 1_000_000;

    let allowed = 0;
    for (let i = 0; i < 10; i++) {
      if (rateLimit(key, start + i)) allowed++;
    }
    expect(allowed).toBe(10);
    expect(rateLimit(key, start + 11)).toBe(false);

    // A different key is not affected.
    expect(rateLimit(`${key}-other`, start + 11)).toBe(true);

    // Once the 60 s window slides past the recorded hits, the key is free again.
    expect(rateLimit(key, start + 60_001)).toBe(true);
  });

  it("caps the sync payload at 2 MiB", () => {
    expect(MAX_BODY_BYTES).toBe(2 * 1024 * 1024);
  });
});
