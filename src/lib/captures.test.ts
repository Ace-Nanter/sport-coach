import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyMigrations } from "@/lib/migrate";
import { parisYMD } from "@/lib/dates";
import {
  MAX_CAPTURE_BYTES,
  captureDiskPath,
  captureRateLimit,
  createCapture,
  deleteCapture,
  getCapture,
  listCaptures,
  renderAnalysisText,
  resolveUploadsDir,
  resolveUploadsPath,
  sniffImageMime,
  storeAnalysis,
  toSummary,
  updateCapture,
} from "@/lib/captures";

let tmpDir: string;
let db: Database.Database;
let uploadsDir: string;
let originalUploadsPath: string | undefined;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-captures-test-"));
  db = new Database(path.join(tmpDir, "test.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  applyMigrations(db);
  uploadsDir = path.join(tmpDir, "uploads");
  originalUploadsPath = process.env.COACH_UPLOADS_PATH;
  process.env.COACH_UPLOADS_PATH = uploadsDir;
});

afterEach(() => {
  if (originalUploadsPath === undefined) delete process.env.COACH_UPLOADS_PATH;
  else process.env.COACH_UPLOADS_PATH = originalUploadsPath;
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// Minimal real magic-byte headers.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const HEIC = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
]);
const SVG = new TextEncoder().encode(
  `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);

describe("sniffImageMime (magic bytes, never the extension)", () => {
  it("accepts JPEG, PNG, WebP and HEIC", () => {
    expect(sniffImageMime(JPEG)).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(sniffImageMime(PNG)).toEqual({ mime: "image/png", ext: "png" });
    expect(sniffImageMime(WEBP)).toEqual({ mime: "image/webp", ext: "webp" });
    expect(sniffImageMime(HEIC)).toEqual({ mime: "image/heic", ext: "heic" });
  });

  it("refuses SVG whatever its extension or declared type", () => {
    expect(sniffImageMime(SVG)).toBeNull();
  });

  it("refuses other formats (GIF, BMP, empty, truncated)", () => {
    expect(sniffImageMime(GIF)).toBeNull();
    expect(sniffImageMime(new Uint8Array([0x42, 0x4d]))).toBeNull();
    expect(sniffImageMime(new Uint8Array())).toBeNull();
    expect(sniffImageMime(JPEG.slice(0, 2))).toBeNull();
  });
});

describe("resolveUploadsDir", () => {
  it("honours COACH_UPLOADS_PATH and creates the directory", () => {
    const dir = path.join(tmpDir, "nested", "uploads");
    process.env.COACH_UPLOADS_PATH = dir;
    expect(resolveUploadsDir()).toBe(dir);
    expect(fs.existsSync(dir)).toBe(true);
  });
});

describe("resolveUploadsPath", () => {
  it("reads COACH_UPLOADS_PATH without creating the directory", () => {
    const dir = path.join(tmpDir, "probe");
    process.env.COACH_UPLOADS_PATH = dir;
    expect(resolveUploadsPath()).toBe(dir);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it("falls back to /data/uploads when unset or blank", () => {
    delete process.env.COACH_UPLOADS_PATH;
    expect(resolveUploadsPath()).toBe("/data/uploads");
    process.env.COACH_UPLOADS_PATH = "   ";
    expect(resolveUploadsPath()).toBe("/data/uploads");
  });
});

describe("captureDiskPath (traversal-proof by construction)", () => {
  it("rebuilds <id>.<ext> from a well-formed row", () => {
    expect(captureDiskPath("/data/uploads", { id: 7, file_path: "7.jpg" })).toBe(
      path.join("/data/uploads", "7.jpg"),
    );
  });

  it("refuses a stored path that is not <id>.<whitelisted ext>", () => {
    expect(captureDiskPath("/data/uploads", { id: 7, file_path: "8.jpg" })).toBeNull();
    expect(captureDiskPath("/data/uploads", { id: 7, file_path: "7.svg" })).toBeNull();
    expect(captureDiskPath("/data/uploads", { id: 7, file_path: "../../etc/passwd" })).toBeNull();
    expect(captureDiskPath("/data/uploads", { id: 7, file_path: "" })).toBeNull();
  });
});

describe("capture storage (temporary database)", () => {
  it("inserts, lists newest-first and deletes with its file", () => {
    const first = createCapture(db, uploadsDir, {
      data: PNG,
      mime: "image/png",
      ext: "png",
      takenOn: "2026-12-01",
    });
    const second = createCapture(db, uploadsDir, {
      data: JPEG,
      mime: "image/jpeg",
      ext: "jpg",
      takenOn: "2026-12-05",
    });

    expect(first.id).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(uploadsDir, `${first.id}.png`))).toBe(true);
    expect(fs.existsSync(path.join(uploadsDir, `${second.id}.jpg`))).toBe(true);

    const listed = listCaptures(db);
    expect(listed.map((row) => row.id)).toEqual([second.id, first.id]);
    expect(listed[0].size_bytes).toBe(JPEG.byteLength);

    expect(deleteCapture(db, uploadsDir, second.id)).toBe(true);
    expect(fs.existsSync(path.join(uploadsDir, `${second.id}.jpg`))).toBe(false);
    expect(listCaptures(db).map((row) => row.id)).toEqual([first.id]);
  });

  it("defaults taken_on to the Europe/Paris day", () => {
    const row = createCapture(db, uploadsDir, {
      data: JPEG,
      mime: "image/jpeg",
      ext: "jpg",
    });
    expect(row.taken_on).toBe(parisYMD(new Date()));
  });

  it("DELETE is idempotent (second call answers false, no throw)", () => {
    const row = createCapture(db, uploadsDir, {
      data: JPEG,
      mime: "image/jpeg",
      ext: "jpg",
    });
    expect(deleteCapture(db, uploadsDir, row.id)).toBe(true);
    expect(deleteCapture(db, uploadsDir, row.id)).toBe(false);
    expect(deleteCapture(db, uploadsDir, row.id + 999)).toBe(false);
  });

  it("rolls the row back when the file write fails", () => {
    // A file where the uploads directory should be: mkdir/write will fail.
    fs.rmSync(uploadsDir, { recursive: true, force: true });
    fs.writeFileSync(uploadsDir, "not a directory");
    expect(() =>
      createCapture(db, uploadsDir, {
        data: JPEG,
        mime: "image/jpeg",
        ext: "jpg",
      }),
    ).toThrow();
    expect(listCaptures(db)).toHaveLength(0);
  });
});

describe("updateCapture / storeAnalysis", () => {
  it("patches taken_on and label, and rejects silently on unknown ids", () => {
    const row = createCapture(db, uploadsDir, {
      data: JPEG,
      mime: "image/jpeg",
      ext: "jpg",
    });
    const updated = updateCapture(db, row.id, {
      takenOn: "2026-01-02",
      label: "Corde · blocs longs",
    });
    expect(updated?.taken_on).toBe("2026-01-02");
    expect(updated?.label).toBe("Corde · blocs longs");
    expect(updateCapture(db, row.id + 999, { label: "x" })).toBeNull();
  });

  it("a manual analysis replaces the machine one and clears its JSON", () => {
    const row = createCapture(db, uploadsDir, {
      data: JPEG,
      mime: "image/jpeg",
      ext: "jpg",
    });
    const analyzed = storeAnalysis(db, row.id, "durée 24 min — bonne séance", `{"duree_min":24}`);
    expect(analyzed?.analysis_text).toBe("durée 24 min — bonne séance");
    expect(analyzed?.analysis_json).toBe(`{"duree_min":24}`);

    const manual = updateCapture(db, row.id, { analysis: "séance perçue facile" });
    expect(manual?.analysis_text).toBe("séance perçue facile");
    expect(manual?.analysis_json).toBeNull();

    const cleared = updateCapture(db, row.id, { analysis: null });
    expect(cleared?.analysis_text).toBeNull();
    expect(cleared?.analysis_json).toBeNull();
  });

  it("exposes the analyzed badge through the summary", () => {
    const row = createCapture(db, uploadsDir, {
      data: JPEG,
      mime: "image/jpeg",
      ext: "jpg",
    });
    expect(toSummary(row).analyzed).toBe(false);
    storeAnalysis(db, row.id, "durée 24 min", "{}");
    expect(toSummary(getCapture(db, row.id)!).analyzed).toBe(true);
  });
});

describe("renderAnalysisText", () => {
  it("renders every extracted value in French", () => {
    expect(
      renderAnalysisText({
        duree_min: 24,
        fc_moyenne: 138,
        fc_max: 168,
        kcal: 210,
        zones: [
          { zone: 1, minutes: 5 },
          { zone: 3, minutes: 12 },
        ],
        sauts: 712,
        resume: "Bon travail, régulier.",
      }),
    ).toBe(
      "durée 24 min · FC 138 moy / 168 max · 210 kcal · zones Z1 5 min, Z3 12 min · 712 sauts — Bon travail, régulier.",
    );
  });

  it("falls back to a readable sentence when nothing was read", () => {
    expect(
      renderAnalysisText({
        duree_min: null,
        fc_moyenne: null,
        fc_max: null,
        kcal: null,
        zones: null,
        sauts: null,
        resume: "  ",
      }),
    ).toBe("aucun chiffre lisible");
  });
});

describe("captureRateLimit (20 per minute)", () => {
  it("allows 20 requests then refuses the 21st", () => {
    const now = Date.now();
    for (let i = 0; i < 20; i++) {
      expect(captureRateLimit(`client-${now}`, now)).toBe(true);
    }
    expect(captureRateLimit(`client-${now}`, now)).toBe(false);
    // Another client is unaffected.
    expect(captureRateLimit(`other-${now}`, now)).toBe(true);
    // And the window slides.
    expect(captureRateLimit(`client-${now}`, now + 60_001)).toBe(true);
  });
});

describe("MAX_CAPTURE_BYTES", () => {
  it("is 10 MiB", () => {
    expect(MAX_CAPTURE_BYTES).toBe(10 * 1024 * 1024);
  });
});
