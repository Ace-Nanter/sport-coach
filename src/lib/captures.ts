import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { parisYMD } from "@/lib/dates";

/**
 * Watch-screenshot captures: magic-byte type sniffing, disk storage under
 * COACH_UPLOADS_PATH and the `capture` table CRUD. The analysis renderer
 * and per-client rate limiter live here too so the routes stay thin.
 *
 * Security notes:
 * - A file is accepted on its MAGIC BYTES, never on the declared name or
 *   content type (an SVG renamed .jpg stays refused).
 * - The disk name is always `<id>.<whitelisted ext>`; the GET file route
 *   rebuilds it from the row (never trusts a stored path), so a corrupt
 *   row can at worst produce a 404, never a traversal.
 */

export const MAX_FILES_PER_REQUEST = 10;
export const MAX_CAPTURE_BYTES = 10 * 1024 * 1024; // 10 MiB

/** Uploads directory: COACH_UPLOADS_PATH, else /data/uploads (dev: tmp). */
export const DEFAULT_UPLOADS_PATH = "/data/uploads";
const DEV_FALLBACK_DIR = "coach-uploads";

// --- magic bytes --------------------------------------------------------------

export interface SniffedType {
  mime: string;
  ext: "jpg" | "png" | "webp" | "heic";
}

const HEIC_BRANDS = new Set([
  "heic",
  "heix",
  "heim",
  "heis",
  "hevm",
  "hevs",
  "hevc",
  "heif",
  "mif1",
  "msf1",
]);

/** Allowed MIME types, derived from the sniffer (single source of truth). */
export function allowedCaptureMimes(): string[] {
  return ["image/jpeg", "image/png", "image/webp", "image/heic"];
}

/**
 * Identify a capture by its first bytes. Returns null for anything that is
 * not a JPEG, PNG, WebP or HEIC/HEIF container — in particular SVG and
 * HTML payloads, whatever their extension.
 */
export function sniffImageMime(bytes: Uint8Array): SniffedType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }
  // RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  // ISO-BMFF: <size(4)> ftyp <brand(4)>
  if (bytes.length >= 12) {
    const isFtyp =
      bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
    if (isFtyp) {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
      if (HEIC_BRANDS.has(brand)) return { mime: "image/heic", ext: "heic" };
    }
  }
  return null;
}

// --- uploads directory --------------------------------------------------------

/**
 * Uploads directory path from the environment: COACH_UPLOADS_PATH, else
 * /data/uploads. Pure — no mkdir, no dev fallback, never throws — so the
 * backup policy can probe it without side effects.
 */
export function resolveUploadsPath(): string {
  const configured = process.env.COACH_UPLOADS_PATH?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_UPLOADS_PATH;
}

export function resolveUploadsDir(): string {
  const dir = resolveUploadsPath();
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return dir;
  } catch (error) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        `uploads directory ${dir} is not usable — set COACH_UPLOADS_PATH`,
        { cause: error },
      );
    }
    const fallback = path.join(os.tmpdir(), DEV_FALLBACK_DIR);
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

// --- disk path ----------------------------------------------------------------

const DISK_NAME_RE = /^\d+\.(jpg|png|webp|heic)$/;

/**
 * Absolute path of a capture file, rebuilt from the row id and the stored
 * disk name. Returns null when the stored name is not exactly
 * `<id>.<whitelisted ext>` — a corrupt row then yields a 404, never an
 * arbitrary path (no traversal possible by construction).
 */
export function captureDiskPath(uploadsDir: string, row: Pick<CaptureRow, "id" | "file_path">): string | null {
  if (!DISK_NAME_RE.test(row.file_path)) return null;
  const prefix = `${row.id}.`;
  if (!row.file_path.startsWith(prefix)) return null;
  return path.join(uploadsDir, row.file_path);
}

// --- rows ---------------------------------------------------------------------

export interface CaptureRow {
  id: number;
  file_path: string;
  mime: string | null;
  size_bytes: number | null;
  taken_on: string | null;
  label: string | null;
  analysis_text: string | null;
  analysis_json: string | null;
  session_id: number | null;
  created_at: string;
}

/** JSON payload of the list/detail endpoints (snake_case, task vocabulary). */
export interface CaptureSummary {
  id: number;
  taken_on: string | null;
  label: string | null;
  mime: string | null;
  bytes: number | null;
  analyzed: boolean;
  analysis_text: string | null;
  created_at: string;
}

export function toSummary(row: CaptureRow): CaptureSummary {
  return {
    id: row.id,
    taken_on: row.taken_on,
    label: row.label,
    mime: row.mime,
    bytes: row.size_bytes,
    analyzed: row.analysis_text !== null && row.analysis_text.length > 0,
    analysis_text: row.analysis_text,
    created_at: row.created_at,
  };
}

const SELECT_ROW = `SELECT id, file_path, mime, size_bytes, taken_on, label,
    analysis_text, analysis_json, session_id, created_at FROM capture`;

export function getCapture(db: Database.Database, id: number): CaptureRow | undefined {
  return db.prepare(`${SELECT_ROW} WHERE id = ?`).get(id) as CaptureRow | undefined;
}

/** All captures, newest first (taken_on, then insertion order). */
export function listCaptures(db: Database.Database): CaptureRow[] {
  return db
    .prepare(`${SELECT_ROW} ORDER BY COALESCE(taken_on, created_at) DESC, id DESC`)
    .all() as CaptureRow[];
}

export interface NewCapture {
  data: Uint8Array;
  mime: string;
  ext: SniffedType["ext"];
  /** Europe/Paris day (YYYY-MM-DD) when absent. */
  takenOn?: string;
  label?: string | null;
}

/**
 * Insert the row, then write `<id>.<ext>` in the uploads directory and bind
 * the two. A failed write rolls the row back so a restart never leaves a
 * phantom capture.
 */
export function createCapture(
  db: Database.Database,
  uploadsDir: string,
  input: NewCapture,
): CaptureRow {
  const info = db
    .prepare(
      `INSERT INTO capture
         (file_path, mime, size_bytes, taken_on, label, analysis_text, analysis_json, created_at)
       VALUES ('', ?, ?, ?, ?, NULL, NULL, ?)`,
    )
    .run(
      input.mime,
      input.data.byteLength,
      input.takenOn ?? parisYMD(),
      input.label ?? null,
      new Date().toISOString(),
    );
  const id = Number(info.lastInsertRowid);
  const diskName = `${id}.${input.ext}`;
  try {
    // Belt and braces: the uploads dir normally exists (resolveUploadsDir),
    // but a recreated volume must not lose captures.
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.writeFileSync(path.join(uploadsDir, diskName), input.data);
  } catch (error) {
    db.prepare("DELETE FROM capture WHERE id = ?").run(id);
    throw error;
  }
  db.prepare("UPDATE capture SET file_path = ? WHERE id = ?").run(diskName, id);
  return getCapture(db, id)!;
}

export interface CapturePatch {
  takenOn?: string;
  label?: string | null;
  /** Manual note: replaces the machine analysis and clears its JSON. */
  analysis?: string | null;
}

/** Apply a partial patch; returns null when the row does not exist. */
export function updateCapture(
  db: Database.Database,
  id: number,
  patch: CapturePatch,
): CaptureRow | null {
  const row = getCapture(db, id);
  if (!row) return null;

  const sets: string[] = [];
  const values: (string | null)[] = [];
  if (patch.takenOn !== undefined) {
    sets.push("taken_on = ?");
    values.push(patch.takenOn);
  }
  if (patch.label !== undefined) {
    sets.push("label = ?");
    values.push(patch.label);
  }
  if (patch.analysis !== undefined) {
    // A manual note replaces the machine analysis: the JSON twin is cleared.
    sets.push("analysis_text = ?", "analysis_json = ?");
    values.push(patch.analysis, null);
  }
  if (sets.length === 0) return row;
  db.prepare(`UPDATE capture SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
  return getCapture(db, id) ?? null;
}

/** Store a machine analysis (text + raw JSON) from the vision backend. */
export function storeAnalysis(
  db: Database.Database,
  id: number,
  text: string,
  json: string | null,
): CaptureRow | null {
  db.prepare("UPDATE capture SET analysis_text = ?, analysis_json = ? WHERE id = ?").run(
    text,
    json,
    id,
  );
  return getCapture(db, id) ?? null;
}

/** Delete the row and its file; false when the row was already gone. */
export function deleteCapture(db: Database.Database, uploadsDir: string, id: number): boolean {
  const row = getCapture(db, id);
  if (!row) return false;
  db.prepare("DELETE FROM capture WHERE id = ?").run(id);
  const disk = captureDiskPath(uploadsDir, row);
  if (disk) {
    try {
      fs.rmSync(disk, { force: true });
    } catch {
      // An orphan file is harmless; the row is gone and the id is never reused.
    }
  }
  return true;
}

// --- analysis rendering -------------------------------------------------------

export interface CaptureAnalysisZone {
  zone: number;
  minutes: number;
}

/** Structured values extracted by Gemini from a watch screenshot. */
export interface CaptureAnalysis {
  duree_min: number | null;
  fc_moyenne: number | null;
  fc_max: number | null;
  kcal: number | null;
  zones: CaptureAnalysisZone[] | null;
  sauts: number | null;
  resume: string;
}

function formatZone(zone: CaptureAnalysisZone): string {
  return `Z${zone.zone} ${zone.minutes} min`;
}

/** French one-liner kept in analysis_text (chat + gallery badge source). */
export function renderAnalysisText(analysis: CaptureAnalysis): string {
  const bits: string[] = [];
  if (analysis.duree_min !== null) bits.push(`durée ${analysis.duree_min} min`);
  if (analysis.fc_moyenne !== null || analysis.fc_max !== null) {
    bits.push(`FC ${analysis.fc_moyenne ?? "?"} moy / ${analysis.fc_max ?? "?"} max`);
  }
  if (analysis.kcal !== null) bits.push(`${analysis.kcal} kcal`);
  if (analysis.zones && analysis.zones.length > 0) {
    bits.push(`zones ${analysis.zones.map(formatZone).join(", ")}`);
  }
  if (analysis.sauts !== null) bits.push(`${analysis.sauts} sauts`);
  const head = bits.length > 0 ? bits.join(" · ") : "aucun chiffre lisible";
  const resume = analysis.resume.trim();
  return resume.length > 0 ? `${head} — ${resume}` : head;
}

// --- rate limiting ------------------------------------------------------------

const CAPTURE_RATE_WINDOW_MS = 60_000;
const CAPTURE_RATE_MAX = 20;
const captureHits = new Map<string, number[]>();

/** True when the request is allowed (20 req/min per client). */
export function captureRateLimit(key: string, now: number = Date.now()): boolean {
  const recent = (captureHits.get(key) ?? []).filter(
    (t) => now - t < CAPTURE_RATE_WINDOW_MS,
  );
  if (recent.length >= CAPTURE_RATE_MAX) {
    captureHits.set(key, recent);
    return false;
  }
  recent.push(now);
  captureHits.set(key, recent);
  if (captureHits.size > 1_000) {
    for (const [k, list] of captureHits) {
      if (list.every((t) => now - t >= CAPTURE_RATE_WINDOW_MS)) captureHits.delete(k);
    }
  }
  return true;
}

/** Best-effort client identity for the rate limiter. */
export function captureClientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded && forwarded.trim().length > 0) return forwarded.split(",")[0]!.trim();
  return "local";
}
