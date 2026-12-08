import { NextResponse } from "next/server";
import { importHistory } from "@/lib/import";
import { getDb } from "@/lib/db";
import {
  coachAuth,
  rateLimit,
  readJsonBody,
  validateSyncPayload,
} from "@/lib/sync";
import type { CoachHistory } from "@/lib/history";

export const dynamic = "force-dynamic";

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  if (first) return first;
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

/**
 * Push endpoint for the Hermes coach history (coach_log.py): receives the
 * full history.json payload, validates it and upserts sessions, activities,
 * metrics, PRs, missed sessions and the programme into the SQLite
 * database. Captures and forecasts are never touched. Answers
 * { ok, sessions, imported_at }.
 */
export async function POST(request: Request) {
  if (!rateLimit(clientKey(request))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const auth = coachAuth(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }

  const result = validateSyncPayload(parsed.data);
  if (!result.ok) {
    return NextResponse.json(
      { error: "invalid_payload", reason: result.reason },
      { status: 400 },
    );
  }

  try {
    const outcome = importHistory(getDb(), result.data as unknown as CoachHistory, {
      eventKind: "import",
      source: "hermes",
    });
    return NextResponse.json({
      ok: true,
      sessions: outcome.sessions,
      imported_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error("coach-sync: import failed", error);
    return NextResponse.json({ error: "import_failed" }, { status: 500 });
  }
}
