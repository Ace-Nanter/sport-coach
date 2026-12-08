import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isIsoDate } from "@/lib/sync";
import {
  MAX_CAPTURE_BYTES,
  MAX_FILES_PER_REQUEST,
  captureClientKey,
  captureRateLimit,
  createCapture,
  listCaptures,
  resolveUploadsDir,
  sniffImageMime,
  toSummary,
} from "@/lib/captures";

export const dynamic = "force-dynamic";

/** Per-file outcome of an upload, returned so the UI can show each error. */
export interface CaptureUploadError {
  filename: string;
  error: "unsupported_type" | "too_large" | "write_failed" | "bad_request";
  status: 415 | 413 | 500 | 400;
}

function isFile(value: FormDataEntryValue): value is File {
  return typeof File !== "undefined" && value instanceof File;
}

function dbUnavailable(error: unknown) {
  console.error("captures: database unavailable", error);
  return NextResponse.json({ error: "db_unavailable" }, { status: 503 });
}

/**
 * GET /api/captures — every capture, newest first (taken_on desc).
 */
export async function GET(request: Request) {
  if (!captureRateLimit(captureClientKey(request))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  let db;
  try {
    db = getDb();
  } catch (error) {
    return dbUnavailable(error);
  }
  return NextResponse.json({ captures: listCaptures(db).map(toSummary) });
}

/**
 * POST /api/captures — multipart upload of 1 to 10 images
 * (jpeg/png/webp/heic, magic bytes checked, 10 MiB max each). Files are
 * stored under COACH_UPLOADS_PATH as `<id>.<ext>` and referenced by the
 * `capture` table.
 */
export async function POST(request: Request) {
  if (!captureRateLimit(captureClientKey(request))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "invalid_form", reason: "multipart/form-data expected" },
      { status: 400 },
    );
  }

  const files = [...form.values()].filter(isFile);
  if (files.length === 0) {
    return NextResponse.json({ error: "no_files" }, { status: 400 });
  }
  if (files.length > MAX_FILES_PER_REQUEST) {
    return NextResponse.json(
      { error: "too_many_files", reason: `${MAX_FILES_PER_REQUEST} files max per request` },
      { status: 400 },
    );
  }

  let db;
  try {
    db = getDb();
  } catch (error) {
    return dbUnavailable(error);
  }
  const uploadsDir = resolveUploadsDir();

  const created: ReturnType<typeof toSummary>[] = [];
  const errors: CaptureUploadError[] = [];
  for (const file of files) {
    if (file.size > MAX_CAPTURE_BYTES) {
      errors.push({ filename: file.name, error: "too_large", status: 413 });
      continue;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffImageMime(bytes);
    if (!sniffed) {
      errors.push({ filename: file.name, error: "unsupported_type", status: 415 });
      continue;
    }
    const takenOnField = form.get("taken_on");
    const takenOn =
      typeof takenOnField === "string" && isIsoDate(takenOnField) ? takenOnField : undefined;
    const labelField = form.get("label");
    const label =
      typeof labelField === "string" && labelField.trim().length > 0
        ? labelField.trim().slice(0, 200)
        : null;
    try {
      const row = createCapture(db, uploadsDir, {
        data: bytes,
        mime: sniffed.mime,
        ext: sniffed.ext,
        takenOn,
        label,
      });
      created.push(toSummary(row));
    } catch (error) {
      console.error("captures: write failed", error);
      errors.push({ filename: file.name, error: "write_failed", status: 500 });
    }
  }

  if (created.length === 0) {
    const status = errors[0]?.status ?? 400;
    return NextResponse.json({ ok: false, errors }, { status });
  }
  return NextResponse.json({ ok: true, captures: created, errors }, { status: 201 });
}
