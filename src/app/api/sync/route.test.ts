import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import bundled from "../../../../data/coach-history.example.json";
import { closeCoachDb, getDb } from "@/lib/db";
import { POST } from "./route";

const TOKEN = "route-test-token";

let tmpDir: string;
let originalToken: string | undefined;
let originalDbPath: string | undefined;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-sync-route-"));
  originalToken = process.env.COACH_SYNC_TOKEN;
  originalDbPath = process.env.COACH_DB_PATH;
  process.env.COACH_SYNC_TOKEN = TOKEN;
  process.env.COACH_DB_PATH = path.join(tmpDir, "app.db");
  closeCoachDb();
});

afterEach(() => {
  if (originalToken === undefined) delete process.env.COACH_SYNC_TOKEN;
  else process.env.COACH_SYNC_TOKEN = originalToken;
  if (originalDbPath === undefined) delete process.env.COACH_DB_PATH;
  else process.env.COACH_DB_PATH = originalDbPath;
  closeCoachDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function request(body: unknown, token: string | null = TOKEN): Request {
  return new Request("http://localhost/api/sync", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/sync", () => {
  it("imports the full history payload into the database (coach_log.py contract)", async () => {
    const response = await POST(request(bundled));
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      ok: boolean;
      sessions: number;
      imported_at: string;
    };
    expect(body.ok).toBe(true);
    expect(body.sessions).toBe(7);
    expect(Number.isNaN(Date.parse(body.imported_at))).toBe(false);

    const db = new Database(process.env.COACH_DB_PATH as string, { readonly: true });
    try {
      const sessions = (db.prepare("SELECT COUNT(*) AS c FROM session").get() as { c: number }).c;
      expect(sessions).toBe(7);
      const imports = (
        db.prepare("SELECT COUNT(*) AS c FROM sync_event WHERE kind = 'import'").get() as {
          c: number;
        }
      ).c;
      expect(imports).toBe(1);
    } finally {
      db.close();
    }
  });

  it("never touches forecasts on a push", async () => {
    // Bootstrap the schema first (the route handler would do it on demand).
    getDb();
    const db = new Database(process.env.COACH_DB_PATH as string);
    db.pragma("foreign_keys = ON");
    db.prepare(
      `INSERT INTO forecast (generated_at, horizon_start, title, body, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run("2026-12-06T10:00:00Z", "2026-12-09", "Semaine 2", "On installe le rythme.", "2026-12-06T10:00:00Z");
    db.close();

    await POST(request(bundled));

    const check = new Database(process.env.COACH_DB_PATH as string, { readonly: true });
    try {
      const forecasts = (check.prepare("SELECT COUNT(*) AS c FROM forecast").get() as { c: number }).c;
      expect(forecasts).toBe(1);
    } finally {
      check.close();
    }
  });

  it("rejects a wrong bearer token with 401", async () => {
    const response = await POST(request(bundled, "wrong-token"));
    expect(response.status).toBe(401);
    expect(((await response.json()) as { error: string }).error).toBe("unauthorized");
  });

  it("rejects a malformed payload with 400 and the reason", async () => {
    const payload = {
      ...bundled,
      sessions: [{ date: "5 janv. 2026", duration_min: 17, difficulty: null, activities: [] }],
    };
    const response = await POST(request(payload));
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; reason: string };
    expect(body.error).toBe("invalid_payload");
    expect(body.reason).toContain("sessions[0].date");
  });

  it("rejects invalid JSON with 400", async () => {
    const response = await POST(request("{ not json"));
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe("invalid_json");
  });

  it("answers 503 when no token is configured", async () => {
    delete process.env.COACH_SYNC_TOKEN;
    const response = await POST(request(bundled));
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toBe("not_configured");
  });
});
