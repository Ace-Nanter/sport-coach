import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { lastImportAt, schemaVersion, sessionsCount } from "@/lib/queries";
import { parisYMD } from "@/lib/program";

export const dynamic = "force-dynamic";

/**
 * Liveness + storage check: the SQLite database must be open, migrated and
 * seeded for the app to be considered healthy.
 */
export function GET() {
  try {
    const db = getDb();
    return NextResponse.json({
      ok: true,
      service: "sport-coach",
      date: parisYMD(),
      db: "ok",
      sessions_count: sessionsCount(db),
      schema_version: schemaVersion(db),
      last_import_at: lastImportAt(db),
      data_source: "sqlite",
    });
  } catch (error) {
    console.error("health: database unavailable", error);
    return NextResponse.json(
      { ok: false, db: "error" },
      { status: 503 },
    );
  }
}
