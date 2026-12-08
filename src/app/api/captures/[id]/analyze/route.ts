import fs from "node:fs";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { allowedCaptureMimes, captureClientKey, captureDiskPath, captureRateLimit, getCapture, resolveUploadsDir, sniffImageMime, storeAnalysis, toSummary } from "@/lib/captures";
import { analyzeCaptureImage, visionApiKey } from "@/lib/vision";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/captures/[id]/analyze — opt-in: send the stored image to
 * Google Gemini (gemini-2.5-flash, inline_data) with a French extraction
 * prompt, then keep both the structured JSON and its French rendering in
 * the capture row. Answers 503 not_configured without
 * CAPTURE_VISION_API_KEY; the Analyser button is hidden client-side too.
 */
export async function POST(request: Request, context: RouteContext) {
  if (!captureRateLimit(captureClientKey(request))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const apiKey = visionApiKey();
  if (!apiKey) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const { id: raw } = await context.params;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400 });
  }

  let db;
  try {
    db = getDb();
  } catch (error) {
    console.error("captures: database unavailable", error);
    return NextResponse.json({ error: "db_unavailable" }, { status: 503 });
  }
  const row = getCapture(db, id);
  if (!row) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let bytes: Uint8Array;
  let mime = row.mime;
  try {
    const disk = captureDiskPath(resolveUploadsDir(), row);
    if (!disk) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    bytes = new Uint8Array(fs.readFileSync(disk));
  } catch {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  // Old rows (or a HEIC mislabelled by the sender) get their type from the
  // bytes themselves; the declared MIME is only trusted when whitelisted.
  const sniffed = sniffImageMime(bytes);
  if (sniffed) {
    mime = sniffed.mime;
  } else if (!mime || !allowedCaptureMimes().includes(mime)) {
    return NextResponse.json({ error: "unsupported_type" }, { status: 415 });
  }

  const result = await analyzeCaptureImage({ apiKey, mime, data: bytes });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.code, detail: result.detail ?? null },
      { status: result.status },
    );
  }
  const updated = storeAnalysis(db, id, result.text, result.json);
  if (!updated) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, capture: toSummary(updated) });
}
