import { NextResponse } from "next/server";
import { getDb, resolveDbPath } from "@/lib/db";
import {
  backupDirFor,
  createBackup,
  createUploadsArchive,
  pruneBackups,
  pruneUploadsArchives,
} from "@/lib/backup";
import { resolveUploadsPath } from "@/lib/captures";
import { coachAuth } from "@/lib/sync";

export const dynamic = "force-dynamic";

/**
 * On-demand backup (VACUUM INTO snapshot + uploads tar archive), retention
 * applied to both kinds. An absent or empty uploads volume simply answers
 * `uploads: null` — it is not an error.
 */
export async function POST(request: Request) {
  const auth = coachAuth(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const dbPath = resolveDbPath();
    const dir = backupDirFor(dbPath);
    const result = createBackup(getDb(), dbPath);
    pruneBackups(dir);
    const uploads = createUploadsArchive(resolveUploadsPath(), dbPath);
    if (uploads) pruneUploadsArchives(dir);
    return NextResponse.json({
      ok: true,
      file: result.file,
      sizeBytes: result.sizeBytes,
      uploads: uploads
        ? { file: uploads.file, sizeBytes: uploads.sizeBytes, files: uploads.files }
        : null,
    });
  } catch (error) {
    console.error("coach-backup: snapshot failed", error);
    return NextResponse.json({ error: "backup_failed" }, { status: 500 });
  }
}
