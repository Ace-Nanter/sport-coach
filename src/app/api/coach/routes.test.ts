import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { closeCoachDb, getDb } from "@/lib/db";
import { GET as getForecast, PUT as putForecast } from "./forecast/route";
import { PUT as putPlanned } from "./planned/[date]/route";
import { POST as postBackup } from "./backup/route";

const TOKEN = "route-test-token";

let tmpDir: string;
let uploadsDir: string;
let originalToken: string | undefined;
let originalDbPath: string | undefined;
let originalUploadsPath: string | undefined;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-routes-test-"));
  uploadsDir = path.join(tmpDir, "uploads");
  fs.mkdirSync(uploadsDir, { recursive: true });
  originalToken = process.env.COACH_SYNC_TOKEN;
  originalDbPath = process.env.COACH_DB_PATH;
  originalUploadsPath = process.env.COACH_UPLOADS_PATH;
  process.env.COACH_SYNC_TOKEN = TOKEN;
  process.env.COACH_DB_PATH = path.join(tmpDir, "app.db");
  process.env.COACH_UPLOADS_PATH = uploadsDir;
  closeCoachDb();
  // Bootstrap the database once (migrations + seed) for these tests.
  getDb();
});

afterEach(() => {
  if (originalToken === undefined) delete process.env.COACH_SYNC_TOKEN;
  else process.env.COACH_SYNC_TOKEN = originalToken;
  if (originalDbPath === undefined) delete process.env.COACH_DB_PATH;
  else process.env.COACH_DB_PATH = originalDbPath;
  if (originalUploadsPath === undefined) delete process.env.COACH_UPLOADS_PATH;
  else process.env.COACH_UPLOADS_PATH = originalUploadsPath;
  closeCoachDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function request(
  url: string,
  method: string,
  body?: unknown,
  token: string | null = TOKEN,
): Request {
  return new Request(`http://localhost${url}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("PUT /api/coach/forecast", () => {
  it("stores a forecast and GET returns it as the active one", async () => {
    const put = await putForecast(
      request("/api/coach/forecast", "PUT", {
        horizon_start: "2026-12-09",
        title: "Semaine 2 — on installe le rythme",
        body: "Corde en blocs plus longs, retour au calme sérieux.",
        payload: { focus: "rythme" },
      }),
    );
    expect(put.status).toBe(200);
    const putBody = (await put.json()) as { ok: boolean; forecast: { horizonStart: string } };
    expect(putBody.ok).toBe(true);
    expect(putBody.forecast.horizonStart).toBe("2026-12-09");

    const got = await getForecast(request("/api/coach/forecast", "GET", undefined));
    expect(got.status).toBe(200);
    const getBody = (await got.json()) as {
      forecast: { title: string; body: string; payload: unknown } | null;
    };
    expect(getBody.forecast?.title).toBe("Semaine 2 — on installe le rythme");
    expect(getBody.forecast?.payload).toEqual({ focus: "rythme" });
  });

  it("rejects a bad horizon date with 400 and the reason", async () => {
    const response = await putForecast(
      request("/api/coach/forecast", "PUT", {
        horizon_start: "demain",
        title: "x",
        body: "y",
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; reason: string };
    expect(body.error).toBe("invalid_payload");
    expect(body.reason).toContain("horizon_start");
  });

  it("rejects an empty title with 400", async () => {
    const response = await putForecast(
      request("/api/coach/forecast", "PUT", {
        horizon_start: "2026-12-09",
        title: "",
        body: "y",
      }),
    );
    expect(response.status).toBe(400);
    expect(((await response.json()) as { reason: string }).reason).toContain("title");
  });

  it("answers 401 without the token and 503 when unconfigured", async () => {
    const unauthorized = await putForecast(
      request("/api/coach/forecast", "PUT", { horizon_start: "2026-12-09", title: "t", body: "b" }, "bad"),
    );
    expect(unauthorized.status).toBe(401);

    delete process.env.COACH_SYNC_TOKEN;
    const unconfigured = await putForecast(
      request("/api/coach/forecast", "PUT", { horizon_start: "2026-12-09", title: "t", body: "b" }, null),
    );
    expect(unconfigured.status).toBe(503);
  });
});

describe("PUT /api/coach/planned/:date", () => {
  it("overrides a planned session and echoes the resolved row", async () => {
    const response = await putPlanned(
      request("/api/coach/planned/2026-12-07", "PUT", {
        status: "skipped",
        note: "déplacement pro",
      }),
      { params: Promise.resolve({ date: "2026-12-07" }) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      planned: { date: string; status: string; source: string; note: string | null };
    };
    expect(body.ok).toBe(true);
    expect(body.planned).toMatchObject({
      date: "2026-12-07",
      status: "skipped",
      source: "coach",
      note: "déplacement pro",
    });
  });

  it("creates a brand-new planned slot on a rest day", async () => {
    const response = await putPlanned(
      request("/api/coach/planned/2026-12-10", "PUT", {
        title: "Séance bonus",
        prescription: "20 min vélo très facile",
        status: "planned",
      }),
      { params: Promise.resolve({ date: "2026-12-10" }) },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { planned: { title: string; week: number | null } };
    expect(body.planned.title).toBe("Séance bonus");
    expect(body.planned.week).toBeNull();
  });

  it("rejects an invalid date with 400", async () => {
    const response = await putPlanned(
      request("/api/coach/planned/2026-13-99", "PUT", { status: "done" }),
      { params: Promise.resolve({ date: "2026-13-99" }) },
    );
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe("invalid_date");
  });

  it("rejects an invalid status with 400 and the reason", async () => {
    const response = await putPlanned(
      request("/api/coach/planned/2026-12-07", "PUT", { status: "banana" }),
      { params: Promise.resolve({ date: "2026-12-07" }) },
    );
    expect(response.status).toBe(400);
    expect(((await response.json()) as { reason: string }).reason).toContain("status");
  });
});

describe("POST /api/coach/backup", () => {
  it("snapshots the database on demand and returns the file", async () => {
    const response = await postBackup(request("/api/coach/backup", "POST", undefined));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; file: string; sizeBytes: number };
    expect(body.ok).toBe(true);
    expect(fs.existsSync(body.file)).toBe(true);
    expect(body.sizeBytes).toBeGreaterThan(0);

    const snapshot = new Database(body.file, { readonly: true });
    try {
      const sessions = (snapshot.prepare("SELECT COUNT(*) AS c FROM session").get() as { c: number }).c;
      expect(sessions).toBe(7);
    } finally {
      snapshot.close();
    }
  });

  it("answers uploads: null for an empty uploads volume (no archive written)", async () => {
    const response = await postBackup(request("/api/coach/backup", "POST", undefined));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { uploads: { file: string } | null };
    expect(body.uploads).toBeNull();
    const backupDir = path.join(path.dirname(process.env.COACH_DB_PATH as string), "backups");
    expect(fs.readdirSync(backupDir).filter((file) => file.endsWith(".tar"))).toEqual([]);
  });

  it("archives the uploads volume on demand (tar -t lists the files)", async () => {
    fs.writeFileSync(path.join(uploadsDir, "1.png"), "one");
    fs.writeFileSync(path.join(uploadsDir, "2.jpg"), "two");

    const response = await postBackup(request("/api/coach/backup", "POST", undefined));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      uploads: { file: string; sizeBytes: number; files: number } | null;
    };
    expect(body.uploads).not.toBeNull();
    expect(body.uploads!.files).toBe(2);
    expect(body.uploads!.sizeBytes).toBeGreaterThan(0);

    // Restoration contract: the system tar lists the uploaded file names.
    const listed = execFileSync("tar", ["-tf", body.uploads!.file], { encoding: "utf8" })
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .sort();
    expect(listed).toEqual(["1.png", "2.jpg"]);
  });

  it("answers 401 with a wrong token", async () => {
    const response = await postBackup(request("/api/coach/backup", "POST", undefined, "bad"));
    expect(response.status).toBe(401);
  });
});
