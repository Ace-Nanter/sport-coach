import { getDb } from "@/lib/db";
import { listCaptures, toSummary } from "@/lib/captures";
import { visionApiKey } from "@/lib/vision";
import CapturesView from "@/components/CapturesView";

export const dynamic = "force-dynamic";

/**
 * Watch screenshots gallery. The Gemini analysis is strictly opt-in: the
 * Analyser button only renders when the server holds a
 * CAPTURE_VISION_API_KEY, and the key never reaches the browser.
 */
export default function CapturesPage() {
  const db = getDb();
  const captures = listCaptures(db).map(toSummary);
  const visionEnabled = visionApiKey() !== undefined;
  return <CapturesView initialCaptures={captures} visionEnabled={visionEnabled} />;
}
