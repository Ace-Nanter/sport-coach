import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getActiveForecast, upsertForecast } from "@/lib/queries";
import { coachAuth, readJsonBody, validateForecastPayload } from "@/lib/sync";

export const dynamic = "force-dynamic";

/**
 * Coach forecast API — how the coach deposits "ce qui arrive" in advance.
 * PUT upserts (by horizon_start) and supersedes other active forecasts;
 * GET returns the latest active one (null when none exists).
 */
export async function PUT(request: Request) {
  const auth = coachAuth(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }

  const validated = validateForecastPayload(parsed.data);
  if (!validated.ok) {
    return NextResponse.json(
      { error: "invalid_payload", reason: validated.reason },
      { status: 400 },
    );
  }

  try {
    const forecast = upsertForecast(getDb(), validated.input, { source: "coach" });
    return NextResponse.json({ ok: true, forecast });
  } catch (error) {
    console.error("coach-forecast: write failed", error);
    return NextResponse.json({ error: "write_failed" }, { status: 500 });
  }
}

export async function GET(request: Request) {
  const auth = coachAuth(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  return NextResponse.json({ forecast: getActiveForecast(getDb()) });
}
