import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { upsertPlannedOverride } from "@/lib/queries";
import { coachAuth, isIsoDate, readJsonBody, validatePlannedOverride } from "@/lib/sync";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ date: string }>;
}

/**
 * Coach override of a planned session (by date): title, prescription,
 * status and/or note. Creates the slot when the date has none.
 */
export async function PUT(request: Request, context: RouteContext) {
  const auth = coachAuth(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { date } = await context.params;
  if (!isIsoDate(date)) {
    return NextResponse.json({ error: "invalid_date" }, { status: 400 });
  }

  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }

  const validated = validatePlannedOverride(parsed.data);
  if (!validated.ok) {
    return NextResponse.json(
      { error: "invalid_payload", reason: validated.reason },
      { status: 400 },
    );
  }

  try {
    const planned = upsertPlannedOverride(getDb(), date, validated.input, {
      source: "coach",
    });
    return NextResponse.json({ ok: true, planned });
  } catch (error) {
    console.error("coach-planned: write failed", error);
    return NextResponse.json({ error: "write_failed" }, { status: 500 });
  }
}
