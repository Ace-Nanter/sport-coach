import fs from "node:fs";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { captureDiskPath, getCapture, resolveUploadsDir } from "@/lib/captures";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/captures/[id]/file — the image bytes, inline with a private
 * cache. The disk path is rebuilt from the row (`<id>.<ext>` with a
 * whitelisted extension), so a corrupt row yields a 404, never a
 * path traversal. Deliberately exempt from the captures rate limit: a
 * gallery page legitimately fetches one file per thumbnail.
 */
export async function GET(_request: Request, context: RouteContext) {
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
  let disk: string | null;
  try {
    // Same resolution as the upload path (dev fallback included).
    disk = captureDiskPath(resolveUploadsDir(), row);
  } catch {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (!disk) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(disk);
  } catch {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": row.mime ?? "application/octet-stream",
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=3600",
      "Content-Length": String(bytes.byteLength),
    },
  });
}
