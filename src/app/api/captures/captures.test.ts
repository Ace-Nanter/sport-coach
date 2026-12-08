import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { closeCoachDb } from "@/lib/db";
import { parisYMD } from "@/lib/dates";
import { MAX_CAPTURE_BYTES } from "@/lib/captures";
import { GET as listCaptures, POST as postCaptures } from "./route";
import { DELETE as deleteCapture, PATCH as patchCapture } from "./[id]/route";
import { GET as getCaptureFile } from "./[id]/file/route";
import { POST as analyzeCapture } from "./[id]/analyze/route";

let tmpDir: string;
let uploadsDir: string;
let originalDbPath: string | undefined;
let originalUploadsPath: string | undefined;
let originalVisionKey: string | undefined;
let originalVisionBase: string | undefined;
let clientSeq = 0;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-captures-api-"));
  uploadsDir = path.join(tmpDir, "uploads");
  originalDbPath = process.env.COACH_DB_PATH;
  originalUploadsPath = process.env.COACH_UPLOADS_PATH;
  originalVisionKey = process.env.CAPTURE_VISION_API_KEY;
  originalVisionBase = process.env.CAPTURE_VISION_BASE_URL;
  process.env.COACH_DB_PATH = path.join(tmpDir, "app.db");
  process.env.COACH_UPLOADS_PATH = uploadsDir;
  delete process.env.CAPTURE_VISION_API_KEY;
  closeCoachDb();
});

afterEach(() => {
  if (originalDbPath === undefined) delete process.env.COACH_DB_PATH;
  else process.env.COACH_DB_PATH = originalDbPath;
  if (originalUploadsPath === undefined) delete process.env.COACH_UPLOADS_PATH;
  else process.env.COACH_UPLOADS_PATH = originalUploadsPath;
  if (originalVisionKey === undefined) delete process.env.CAPTURE_VISION_API_KEY;
  else process.env.CAPTURE_VISION_API_KEY = originalVisionKey;
  if (originalVisionBase === undefined) delete process.env.CAPTURE_VISION_BASE_URL;
  else process.env.CAPTURE_VISION_BASE_URL = originalVisionBase;
  vi.unstubAllGlobals();
  closeCoachDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// --- helpers ----------------------------------------------------------------

function nextClient(): string {
  clientSeq += 1;
  return `test-client-${clientSeq}`;
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const SVG = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"/>`);

function file(bytes: Uint8Array, name: string, type = "image/jpeg"): File {
  // Copy into an ArrayBuffer-backed view: BlobPart rejects ArrayBufferLike.
  const copy = new Uint8Array(bytes);
  return new File([copy], name, { type });
}

function postForm(files: File[], client = nextClient()): Promise<Response> {
  const form = new FormData();
  for (const f of files) form.append("files", f);
  return postCaptures(
    new Request("http://localhost/api/captures", {
      method: "POST",
      headers: { "x-forwarded-for": client },
      body: form,
    }),
  );
}

function list(client = nextClient()): Promise<Response> {
  return listCaptures(
    new Request("http://localhost/api/captures", {
      headers: { "x-forwarded-for": client },
    }),
  );
}

function ctx(id: number): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id: String(id) }) };
}

interface Summary {
  id: number;
  taken_on: string | null;
  label: string | null;
  mime: string | null;
  bytes: number | null;
  analyzed: boolean;
  analysis_text: string | null;
  created_at: string;
}

async function uploadOne(bytes: Uint8Array, name = "watch.jpg", client = nextClient()): Promise<Summary> {
  const response = await postForm([file(bytes, name)], client);
  expect(response.status).toBe(201);
  const body = (await response.json()) as { captures: Summary[]; errors: unknown[] };
  expect(body.errors).toHaveLength(0);
  return body.captures[0]!;
}

// --- POST / GET --------------------------------------------------------------

describe("POST /api/captures", () => {
  it("accepts a multipart batch, stores the files and answers 201", async () => {
    const response = await postForm([file(JPEG, "watch.jpg"), file(PNG, "watch.png", "image/png")]);
    expect(response.status).toBe(201);
    const body = (await response.json()) as { ok: boolean; captures: Summary[]; errors: [] };
    expect(body.ok).toBe(true);
    expect(body.captures).toHaveLength(2);

    const ids = body.captures.map((c) => c.id).sort((a, b) => a - b);
    expect(fs.existsSync(path.join(uploadsDir, `${ids[0]}.jpg`))).toBe(true);
    expect(fs.existsSync(path.join(uploadsDir, `${ids[1]}.png`))).toBe(true);

    // Default taken_on is the Europe/Paris day.
    for (const capture of body.captures) {
      expect(capture.taken_on).toBe(parisYMD(new Date()));
    }
  });

  it("lists the captures newest-first", async () => {
    const a = await uploadOne(JPEG, "a.jpg");
    const b = await uploadOne(PNG, "b.png");
    const response = await list();
    expect(response.status).toBe(200);
    const body = (await response.json()) as { captures: Summary[] };
    expect(body.captures.map((c) => c.id)).toEqual([b.id, a.id]);
  });

  it("refuses an SVG payload with 415 (magic bytes, not the extension)", async () => {
    const response = await postForm([file(SVG, "trap.jpg", "image/jpeg")]);
    expect(response.status).toBe(415);
    const body = (await response.json()) as { ok: boolean; errors: { error: string }[] };
    expect(body.ok).toBe(false);
    expect(body.errors[0]!.error).toBe("unsupported_type");
  });

  it("refuses a file over 10 MiB with 413", async () => {
    const huge = new Uint8Array(MAX_CAPTURE_BYTES + 1);
    huge.set(JPEG, 0);
    const response = await postForm([file(huge, "huge.jpg")]);
    expect(response.status).toBe(413);
  });

  it("refuses an empty upload with 400", async () => {
    const response = await postForm([]);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe("no_files");
  });

  it("refuses more than 10 files with 400", async () => {
    const files = Array.from({ length: 11 }, (_, i) => file(JPEG, `w${i}.jpg`));
    const response = await postForm(files);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe("too_many_files");
  });

  it("answers 503 when the database is unavailable", async () => {
    // A file where the database parent directory should be: mkdir fails.
    const blocker = path.join(tmpDir, "blocker");
    fs.writeFileSync(blocker, "not a dir");
    process.env.COACH_DB_PATH = path.join(blocker, "sub", "app.db");
    closeCoachDb();
    const response = await postForm([file(JPEG, "watch.jpg")]);
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toBe("db_unavailable");
  });

  it("rate limits to 20 requests per minute per client", async () => {
    const client = "rate-client";
    for (let i = 0; i < 20; i++) {
      const response = await postForm([file(JPEG, `w${i}.jpg`)], client);
      expect(response.status).toBe(201);
    }
    const blocked = await postForm([file(JPEG, "w21.jpg")], client);
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { error: string }).error).toBe("rate_limited");
    // Another client is unaffected.
    const other = await postForm([file(JPEG, "w22.jpg")], "rate-client-2");
    expect(other.status).toBe(201);
  });
});

// --- PATCH / DELETE ----------------------------------------------------------

describe("PATCH /api/captures/[id]", () => {
  it("edits taken_on and label", async () => {
    const capture = await uploadOne(JPEG);
    const response = await patchCapture(
      new Request(`http://localhost/api/captures/${capture.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-forwarded-for": nextClient() },
        body: JSON.stringify({ taken_on: "2026-12-05", label: "Corde · blocs longs" }),
      }),
      ctx(capture.id),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { capture: Summary };
    expect(body.capture.taken_on).toBe("2026-12-05");
    expect(body.capture.label).toBe("Corde · blocs longs");
  });

  it("accepts a manual analysis and 404s an unknown id", async () => {
    const capture = await uploadOne(JPEG);
    const ok = await patchCapture(
      new Request(`http://localhost/api/captures/${capture.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-forwarded-for": nextClient() },
        body: JSON.stringify({ analysis: "séance perçue facile" }),
      }),
      ctx(capture.id),
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { capture: Summary }).capture.analysis_text).toBe(
      "séance perçue facile",
    );

    const missing = await patchCapture(
      new Request("http://localhost/api/captures/99999", {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-forwarded-for": nextClient() },
        body: JSON.stringify({ label: "x" }),
      }),
      ctx(99999),
    );
    expect(missing.status).toBe(404);
  });

  it("rejects an invalid date with 400", async () => {
    const capture = await uploadOne(JPEG);
    const response = await patchCapture(
      new Request(`http://localhost/api/captures/${capture.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-forwarded-for": nextClient() },
        body: JSON.stringify({ taken_on: "5 décembre" }),
      }),
      ctx(capture.id),
    );
    expect(response.status).toBe(400);
  });
});

describe("DELETE /api/captures/[id]", () => {
  it("removes the row and the file, and is idempotent", async () => {
    const capture = await uploadOne(JPEG);
    const disk = path.join(uploadsDir, `${capture.id}.jpg`);
    expect(fs.existsSync(disk)).toBe(true);

    const first = await deleteCapture(
      new Request(`http://localhost/api/captures/${capture.id}`, {
        method: "DELETE",
        headers: { "x-forwarded-for": nextClient() },
      }),
      ctx(capture.id),
    );
    expect(first.status).toBe(200);
    expect(((await first.json()) as { deleted: boolean }).deleted).toBe(true);
    expect(fs.existsSync(disk)).toBe(false);

    const second = await deleteCapture(
      new Request(`http://localhost/api/captures/${capture.id}`, {
        method: "DELETE",
        headers: { "x-forwarded-for": nextClient() },
      }),
      ctx(capture.id),
    );
    expect(second.status).toBe(200);
    expect(((await second.json()) as { deleted: boolean }).deleted).toBe(false);

    const remaining = (await (await list()).json()) as { captures: Summary[] };
    expect(remaining.captures).toHaveLength(0);
  });
});

// --- GET file ---------------------------------------------------------------

describe("GET /api/captures/[id]/file", () => {
  it("serves the bytes inline with a private cache and the stored mime", async () => {
    const capture = await uploadOne(JPEG);
    const response = await getCaptureFile(
      new Request(`http://localhost/api/captures/${capture.id}/file`),
      ctx(capture.id),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("content-disposition")).toBe("inline");
    expect(response.headers.get("cache-control")).toContain("private");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
  });

  it("404s an unknown id and a corrupt row (no path traversal)", async () => {
    const missing = await getCaptureFile(
      new Request("http://localhost/api/captures/99999/file"),
      ctx(99999),
    );
    expect(missing.status).toBe(404);

    // A corrupt row whose stored path would escape the uploads directory.
    const capture = await uploadOne(JPEG);
    const db = new Database(process.env.COACH_DB_PATH as string);
    db.prepare("UPDATE capture SET file_path = ? WHERE id = ?").run(
      "../../etc/passwd",
      capture.id,
    );
    db.close();
    const trapped = await getCaptureFile(
      new Request(`http://localhost/api/captures/${capture.id}/file`),
      ctx(capture.id),
    );
    expect(trapped.status).toBe(404);
  });
});

// --- analyze (opt-in Gemini) --------------------------------------------------

describe("POST /api/captures/[id]/analyze", () => {
  const GEMINI_OK = JSON.stringify({
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                duree_min: 24,
                fc_moyenne: 138,
                fc_max: 168,
                kcal: 210,
                zones: [{ zone: 3, minutes: 12 }],
                sauts: 712,
                resume: "Séance régulière, bonne base.",
              }),
            },
          ],
        },
      },
    ],
  });

  it("answers 503 not_configured without CAPTURE_VISION_API_KEY", async () => {
    const capture = await uploadOne(JPEG);
    const response = await analyzeCapture(
      new Request(`http://localhost/api/captures/${capture.id}/analyze`, {
        method: "POST",
        headers: { "x-forwarded-for": nextClient() },
      }),
      ctx(capture.id),
    );
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toBe("not_configured");
  });

  it("stores the Gemini text and JSON when the backend answers", async () => {
    process.env.CAPTURE_VISION_API_KEY = "test-vision-key";
    const seen: { url?: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        seen.push({ url: String(url), init });
        return new Response(GEMINI_OK, { status: 200 });
      }),
    );

    const capture = await uploadOne(JPEG);
    const response = await analyzeCapture(
      new Request(`http://localhost/api/captures/${capture.id}/analyze`, {
        method: "POST",
        headers: { "x-forwarded-for": nextClient() },
      }),
      ctx(capture.id),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; capture: Summary };
    expect(body.ok).toBe(true);
    expect(body.capture.analyzed).toBe(true);
    expect(body.capture.analysis_text).toContain("durée 24 min");
    expect(body.capture.analysis_text).toContain("712 sauts");
    expect(body.capture.analysis_text).toContain("Séance régulière");

    // The request targets Gemini with inline_data and carries the key.
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toContain("gemini-2.5-flash:generateContent");
    const payload = JSON.parse(String(seen[0]!.init!.body)) as {
      contents: { parts: { inline_data?: { mime_type: string } }[] }[];
    };
    expect(payload.contents[0]!.parts[1]!.inline_data!.mime_type).toBe("image/jpeg");
    expect((seen[0]!.init!.headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "test-vision-key",
    );

    // analysis_json is stored alongside the French rendering.
    const db = new Database(process.env.COACH_DB_PATH as string, { readonly: true });
    const row = db.prepare("SELECT analysis_json FROM capture WHERE id = ?").get(
      capture.id,
    ) as { analysis_json: string };
    db.close();
    const analysis = JSON.parse(row.analysis_json) as { sauts: number };
    expect(analysis.sauts).toBe(712);
  });

  it("surfaces an upstream failure as 502 without touching the row", async () => {
    process.env.CAPTURE_VISION_API_KEY = "test-vision-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 400 })),
    );
    const capture = await uploadOne(JPEG);
    const response = await analyzeCapture(
      new Request(`http://localhost/api/captures/${capture.id}/analyze`, {
        method: "POST",
        headers: { "x-forwarded-for": nextClient() },
      }),
      ctx(capture.id),
    );
    expect(response.status).toBe(502);
    expect(((await response.json()) as { error: string }).error).toBe("upstream");

    const db = new Database(process.env.COACH_DB_PATH as string, { readonly: true });
    const row = db.prepare("SELECT analysis_text FROM capture WHERE id = ?").get(
      capture.id,
    ) as { analysis_text: string | null };
    db.close();
    expect(row.analysis_text).toBeNull();
  });
});
