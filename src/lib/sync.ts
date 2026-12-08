import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ForecastInput, PlannedOverrideInput, PlannedStatus } from "@/lib/queries";
import { importHistory } from "@/lib/import";
import { getDb } from "@/lib/db";
import type { CoachHistory } from "@/lib/history";

/** Hard cap on the sync/coach payloads (2 MiB). */
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD shape + calendar check, shared by the routes and validators. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const asUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return (
    asUtc.getUTCFullYear() === y &&
    asUtc.getUTCMonth() === m - 1 &&
    asUtc.getUTCDate() === d
  );
}

export type SyncPayloadResult =
  | { ok: true; sessions: number; data: Record<string, unknown> }
  | { ok: false; reason: string };

/**
 * Minimal shape check for a pushed history file: a JSON object with a
 * non-empty `sessions` array; each session carries a YYYY-MM-DD `date`,
 * a finite numeric `duration_min`, an `activities` array and a
 * number-or-null `difficulty`. Everything else is passed through verbatim.
 */
export function validateSyncPayload(body: unknown): SyncPayloadResult {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, reason: "payload must be a JSON object" };
  }
  const obj = body as Record<string, unknown>;
  if (!Array.isArray(obj.sessions) || obj.sessions.length === 0) {
    return { ok: false, reason: "sessions must be a non-empty array" };
  }

  for (let i = 0; i < obj.sessions.length; i++) {
    const session = obj.sessions[i];
    const where = `sessions[${i}]`;
    if (session === null || typeof session !== "object" || Array.isArray(session)) {
      return { ok: false, reason: `${where}: must be an object` };
    }
    const { date, duration_min, activities, difficulty } = session as Record<
      string,
      unknown
    >;
    if (!isIsoDate(date)) {
      return { ok: false, reason: `${where}.date: expected a YYYY-MM-DD string` };
    }
    if (typeof duration_min !== "number" || !Number.isFinite(duration_min)) {
      return { ok: false, reason: `${where}.duration_min: expected a finite number` };
    }
    if (!Array.isArray(activities)) {
      return { ok: false, reason: `${where}.activities: expected an array` };
    }
    for (let j = 0; j < activities.length; j++) {
      if (typeof activities[j] !== "string") {
        return { ok: false, reason: `${where}.activities[${j}]: expected a string` };
      }
    }
    if (
      difficulty !== null &&
      (typeof difficulty !== "number" || !Number.isFinite(difficulty))
    ) {
      return { ok: false, reason: `${where}.difficulty: expected a number or null` };
    }
  }

  // Optional sections, validated strictly when present.
  if (obj.prs !== undefined) {
    if (obj.prs === null || typeof obj.prs !== "object" || Array.isArray(obj.prs)) {
      return { ok: false, reason: "prs: expected an object" };
    }
    for (const [key, value] of Object.entries(obj.prs as Record<string, unknown>)) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return { ok: false, reason: `prs.${key}: expected a finite number` };
      }
    }
  }

  if (obj.manques !== undefined) {
    if (!Array.isArray(obj.manques)) {
      return { ok: false, reason: "manques: expected an array" };
    }
    for (let i = 0; i < obj.manques.length; i++) {
      const missed = obj.manques[i] as Record<string, unknown> | null;
      const where = `manques[${i}]`;
      if (missed === null || typeof missed !== "object" || Array.isArray(missed)) {
        return { ok: false, reason: `${where}: must be an object` };
      }
      if (!isIsoDate(missed.date)) {
        return { ok: false, reason: `${where}.date: expected a YYYY-MM-DD string` };
      }
      if (typeof missed.jour !== "string" || missed.jour.length === 0) {
        return { ok: false, reason: `${where}.jour: expected a non-empty string` };
      }
      if (typeof missed.raison !== "string" || missed.raison.length === 0) {
        return { ok: false, reason: `${where}.raison: expected a non-empty string` };
      }
    }
  }

  const plan = obj.plan;
  if (plan !== undefined) {
    if (plan === null || typeof plan !== "object" || Array.isArray(plan)) {
      return { ok: false, reason: "plan: expected an object" };
    }
    const programme = (plan as Record<string, unknown>).programme;
    if (programme !== undefined) {
      if (programme === null || typeof programme !== "object" || Array.isArray(programme)) {
        return { ok: false, reason: "plan.programme: expected an object" };
      }
      const semaines = (programme as Record<string, unknown>).semaines;
      if (semaines !== undefined) {
        if (!Array.isArray(semaines) || semaines.length === 0) {
          return { ok: false, reason: "plan.programme.semaines: expected a non-empty array" };
        }
        for (let i = 0; i < semaines.length; i++) {
          const week = semaines[i] as Record<string, unknown> | null;
          const where = `plan.programme.semaines[${i}]`;
          if (week === null || typeof week !== "object" || Array.isArray(week)) {
            return { ok: false, reason: `${where}: must be an object` };
          }
          if (!Number.isInteger(week.n) || (week.n as number) < 1) {
            return { ok: false, reason: `${where}.n: expected a positive integer` };
          }
          for (const field of ["titre", "lundi", "mercredi", "vendredi"] as const) {
            const value = week[field];
            if (typeof value !== "string" || value.length === 0) {
              return { ok: false, reason: `${where}.${field}: expected a non-empty string` };
            }
          }
        }
      }
    }
  }

  return { ok: true, sessions: obj.sessions.length, data: obj };
}

// --- coach authentication (shared by /api/sync and /api/coach/*) -----------

export type AuthFailure = { ok: false; status: number; error: string };

/**
 * Bearer-token gate for the coach write API: 503 when COACH_SYNC_TOKEN is
 * not configured, 401 on a bad token, constant-time comparison otherwise.
 */
export function coachAuth(request: Request): { ok: true } | AuthFailure {
  const token = process.env.COACH_SYNC_TOKEN?.trim();
  if (!token) return { ok: false, status: 503, error: "not_configured" };
  const header = request.headers.get("authorization");
  const received = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
  if (!tokenMatches(received, token)) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  return { ok: true };
}

export type JsonBodyResult =
  | { ok: true; data: unknown }
  | { ok: false; status: number; error: string };

/** Read a JSON request body, enforcing the 2 MiB cap. */
export async function readJsonBody(request: Request): Promise<JsonBodyResult> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: "payload_too_large" };
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, status: 400, error: "bad_request" };
  }
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: "payload_too_large" };
  }
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
}

// --- forecast payload validation -------------------------------------------

export type ForecastValidation =
  | { ok: true; input: ForecastInput }
  | { ok: false; reason: string };

/** PUT /api/coach/forecast body: horizon, title, body (+ optional payload). */
export function validateForecastPayload(body: unknown): ForecastValidation {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, reason: "payload must be a JSON object" };
  }
  const obj = body as Record<string, unknown>;

  const horizonStart = obj.horizon_start;
  if (!isIsoDate(horizonStart)) {
    return { ok: false, reason: "horizon_start: expected a YYYY-MM-DD string" };
  }
  const horizonEnd = obj.horizon_end;
  if (horizonEnd !== undefined && horizonEnd !== null) {
    if (!isIsoDate(horizonEnd)) {
      return { ok: false, reason: "horizon_end: expected a YYYY-MM-DD string" };
    }
    if ((horizonEnd as string) < (horizonStart as string)) {
      return { ok: false, reason: "horizon_end: must not precede horizon_start" };
    }
  }
  const title = obj.title;
  if (typeof title !== "string" || title.trim().length === 0) {
    return { ok: false, reason: "title: expected a non-empty string" };
  }
  if (title.length > 200) {
    return { ok: false, reason: "title: longer than 200 characters" };
  }
  const bodyText = obj.body;
  if (typeof bodyText !== "string" || bodyText.trim().length === 0) {
    return { ok: false, reason: "body: expected a non-empty string" };
  }
  if (bodyText.length > 4000) {
    return { ok: false, reason: "body: longer than 4000 characters" };
  }

  return {
    ok: true,
    input: {
      horizonStart: horizonStart as string,
      horizonEnd: (horizonEnd as string | null | undefined) ?? null,
      title,
      body: bodyText,
      payload: "payload" in obj ? obj.payload : undefined,
    },
  };
}

// --- planned-session override validation ------------------------------------

export type PlannedValidation =
  | { ok: true; input: PlannedOverrideInput }
  | { ok: false; reason: string };

/** PUT /api/coach/planned/:date body: at least one override field. */
export function validatePlannedOverride(body: unknown): PlannedValidation {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, reason: "payload must be a JSON object" };
  }
  const obj = body as Record<string, unknown>;
  const input: PlannedOverrideInput = {};
  let provided = 0;

  for (const key of ["title", "prescription", "note"] as const) {
    if (!(key in obj)) continue;
    const value = obj[key];
    if (value === null) {
      input[key] = null;
      provided++;
      continue;
    }
    const limit = key === "note" ? 1000 : 500;
    if (typeof value !== "string" || value.trim().length === 0) {
      return { ok: false, reason: `${key}: expected a non-empty string or null` };
    }
    if (value.length > limit) {
      return { ok: false, reason: `${key}: longer than ${limit} characters` };
    }
    input[key] = value;
    provided++;
  }

  if ("status" in obj) {
    const status = obj.status;
    if (
      status !== "planned" &&
      status !== "done" &&
      status !== "skipped"
    ) {
      return { ok: false, reason: "status: expected one of planned, done, skipped" };
    }
    input.status = status as PlannedStatus;
    provided++;
  }

  if (provided === 0) {
    return {
      ok: false,
      reason: "provide at least one of title, prescription, status, note",
    };
  }
  return { ok: true, input };
}

/**
 * Constant-time bearer-token comparison. Both sides are SHA-256 hashed
 * first so the digest length is fixed and the comparison time does not
 * depend on either token's length.
 */
export function tokenMatches(received: string | undefined, expected: string): boolean {
  const a = createHash("sha256").update(received ?? "").digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Atomically replace a JSON history archive: write to a sibling temp file,
 * then rename over the target.
 *
 * @deprecated The app's storage is the SQLite database (see /api/sync +
 * importHistory). Kept as a compatibility BRIDGE for the in-flight Health
 * Connect ingestion card: the JSON archive is still written (its contract),
 * and the payload is also upserted into the database so the app — which now
 * reads SQLite only — actually sees the ingested sessions. Remove once that
 * card calls importHistory() directly.
 */
export function writeHistoryAtomically(
  targetPath: string,
  data: Record<string, unknown>,
): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const tmp = path.join(
    dir,
    `.${path.basename(targetPath)}.tmp-${process.pid}-${randomUUID()}`,
  );
  try {
    fs.writeFileSync(tmp, text, { mode: 0o644 });
    fs.chmodSync(tmp, 0o644);
    fs.renameSync(tmp, targetPath);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // best-effort cleanup; the original error is the one to report
    }
    throw error;
  }

  // Bridge: mirror the archived payload into the SQLite database so the
  // runtime read model (and the app pages) reflect the ingestion.
  try {
    importHistory(getDb(), data as unknown as CoachHistory, {
      eventKind: "import",
      source: "healthconnect",
    });
  } catch (error) {
    console.error("coach-sync: history archive mirrored to JSON only", error);
  }
}

// --- simple in-memory rate limiter (10 requests / minute / key) ---

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 10;
const rateHits = new Map<string, number[]>();

/** Returns true when the request is allowed. */
export function rateLimit(key: string, now: number = Date.now()): boolean {
  const recent = (rateHits.get(key) ?? []).filter(
    (t) => now - t < RATE_WINDOW_MS,
  );
  if (recent.length >= RATE_MAX_REQUESTS) {
    rateHits.set(key, recent);
    return false;
  }
  recent.push(now);
  rateHits.set(key, recent);
  if (rateHits.size > 1_000) {
    for (const [k, list] of rateHits) {
      if (list.every((t) => now - t >= RATE_WINDOW_MS)) rateHits.delete(k);
    }
  }
  return true;
}
