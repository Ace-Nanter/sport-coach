import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isIsoDate } from "@/lib/sync";
import {
  captureClientKey,
  captureRateLimit,
  deleteCapture,
  resolveUploadsDir,
  toSummary,
  updateCapture,
} from "@/lib/captures";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const MAX_LABEL_CHARS = 200;
const MAX_ANALYSIS_CHARS = 4_000;

function parseId(raw: string): number | null {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
}

function dbUnavailable(error: unknown) {
  console.error("captures: database unavailable", error);
  return NextResponse.json({ error: "db_unavailable" }, { status: 503 });
}

/**
 * PATCH /api/captures/[id] — edit taken_on (YYYY-MM-DD), label and/or the
 * analysis note. A manual note replaces a machine analysis.
 */
export async function PATCH(request: Request, context: RouteContext) {
  if (!captureRateLimit(captureClientKey(request))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const { id: raw } = await context.params;
  const id = parseId(raw);
  if (id === null) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }
  const input = body as Record<string, unknown>;

  const patch: { takenOn?: string; label?: string | null; analysis?: string | null } = {};
  if (input.taken_on !== undefined) {
    if (!isIsoDate(input.taken_on)) {
      return NextResponse.json(
        { error: "invalid_payload", reason: "taken_on: expected a YYYY-MM-DD string" },
        { status: 400 },
      );
    }
    patch.takenOn = input.taken_on;
  }
  if (input.label !== undefined) {
    if (input.label !== null && (typeof input.label !== "string" || input.label.length > MAX_LABEL_CHARS)) {
      return NextResponse.json(
        {
          error: "invalid_payload",
          reason: `label: expected a string of ≤ ${MAX_LABEL_CHARS} chars or null`,
        },
        { status: 400 },
      );
    }
    patch.label = input.label === null ? null : input.label.trim().slice(0, MAX_LABEL_CHARS);
  }
  if (input.analysis !== undefined) {
    if (
      input.analysis !== null &&
      (typeof input.analysis !== "string" || input.analysis.length > MAX_ANALYSIS_CHARS)
    ) {
      return NextResponse.json(
        {
          error: "invalid_payload",
          reason: `analysis: expected a string of ≤ ${MAX_ANALYSIS_CHARS} chars or null`,
        },
        { status: 400 },
      );
    }
    patch.analysis = input.analysis === null ? null : (input.analysis as string).trim() || null;
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json(
      { error: "invalid_payload", reason: "nothing to update (taken_on, label, analysis)" },
      { status: 400 },
    );
  }

  let db;
  try {
    db = getDb();
  } catch (error) {
    return dbUnavailable(error);
  }
  const row = updateCapture(db, id, patch);
  if (!row) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, capture: toSummary(row) });
}

/**
 * DELETE /api/captures/[id] — remove the row and its file. Idempotent:
 * deleting a missing capture answers 200 with deleted: false. A broken
 * uploads directory removes the row anyway (an orphan file is harmless).
 */
export async function DELETE(request: Request, context: RouteContext) {
  if (!captureRateLimit(captureClientKey(request))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const { id: raw } = await context.params;
  const id = parseId(raw);
  if (id === null) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }

  let db;
  try {
    db = getDb();
  } catch (error) {
    return dbUnavailable(error);
  }
  let uploadsDir = "";
  try {
    uploadsDir = resolveUploadsDir();
  } catch {
    // Row removal matters more than the file.
  }
  const deleted = deleteCapture(db, uploadsDir, id);
  return NextResponse.json({ ok: true, deleted });
}
