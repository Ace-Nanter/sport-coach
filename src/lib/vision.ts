import { renderAnalysisText, type CaptureAnalysis, type CaptureAnalysisZone } from "@/lib/captures";

/**
 * Opt-in capture analysis through Google Gemini (gemini-2.5-flash,
 * generateContent + inline_data). Enabled only when CAPTURE_VISION_API_KEY
 * is set; the key never leaves the server. The chat LLM only ever sees the
 * resulting text — images are never sent to the chat backend.
 */

export const CAPTURE_VISION_MODEL = "gemini-2.5-flash";
const DEFAULT_VISION_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const TIMEOUT_MS = 60_000;

export type VisionResult =
  | { ok: true; analysis: CaptureAnalysis; text: string; json: string }
  | {
      ok: false;
      code: "not_configured" | "upstream" | "timeout" | "bad_answer";
      status: number;
      detail?: string;
    };

export function visionApiKey(): string | undefined {
  const value = process.env.CAPTURE_VISION_API_KEY?.trim();
  return value && value.length > 0 ? value : undefined;
}

const PROMPT = [
  "Tu regardes une capture d'écran d'application de montre ou de bracelet",
  "connecté (Garmin, Fitbit, Samsung Health…), prise après une séance de",
  "sport. Extrais les chiffres visibles.",
  "",
  "Réponds UNIQUEMENT par un objet JSON valide, sans aucun texte autour,",
  "avec exactement ces clés :",
  '{"duree_min": <nombre entier ou null>, "fc_moyenne": <nombre entier ou null>,',
  '"fc_max": <nombre entier ou null>, "kcal": <nombre entier ou null>,',
  '"zones": [{"zone": <1 à 5>, "minutes": <nombre>}] ou null,',
  '"sauts": <nombre entier ou null>,',
  '"resume": "<une phrase courte en français qui résume la séance>"}.',
  "",
  "Règles : mets null pour toute valeur absente ou illisible sur la capture ;",
  '"zones" est le temps passé dans chaque zone cardio en minutes (zone 1 la',
  "plus légère, zone 5 la plus intense) — null si l'écran n'en montre pas ;",
  '"sauts" compte les sauts (corde à sauter, plank jacks…) si la capture en',
  "montre, sinon null.",
].join("\n");

function finiteInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  return null;
}

function coerceZones(value: unknown): CaptureAnalysisZone[] | null {
  if (!Array.isArray(value)) return null;
  const zones: CaptureAnalysisZone[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object") return null;
    const { zone, minutes } = entry as Record<string, unknown>;
    const z = finiteInt(zone);
    const m = finiteInt(minutes);
    if (z === null || m === null || z < 1 || z > 5) return null;
    zones.push({ zone: z, minutes: m });
  }
  return zones.length > 0 ? zones : null;
}

/** Validate/coerce a Gemini JSON answer into a CaptureAnalysis. */
export function coerceAnalysis(value: unknown): CaptureAnalysis | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const resume = typeof raw.resume === "string" ? raw.resume.trim().slice(0, 400) : "";
  return {
    duree_min: finiteInt(raw.duree_min),
    fc_moyenne: finiteInt(raw.fc_moyenne),
    fc_max: finiteInt(raw.fc_max),
    kcal: finiteInt(raw.kcal),
    zones: coerceZones(raw.zones),
    sauts: finiteInt(raw.sauts),
    resume,
  };
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface VisionInput {
  apiKey: string;
  mime: string;
  /** Raw file bytes; sent base64-encoded as inline_data. */
  data: Uint8Array;
}

/**
 * Send one capture to Gemini and return the structured analysis, the French
 * rendering (analysis_text) and the raw JSON (analysis_json).
 */
export async function analyzeCaptureImage(input: VisionInput): Promise<VisionResult> {
  const base = (process.env.CAPTURE_VISION_BASE_URL?.trim() || DEFAULT_VISION_BASE_URL).replace(
    /\/+$/,
    "",
  );
  const url = `${base}/models/${CAPTURE_VISION_MODEL}:generateContent`;

  let body: string;
  try {
    body = JSON.stringify({
      contents: [
        {
          parts: [
            { text: PROMPT },
            {
              inline_data: {
                mime_type: input.mime,
                data: Buffer.from(input.data).toString("base64"),
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        response_mime_type: "application/json",
      },
    });
  } catch (error) {
    return {
      ok: false,
      code: "upstream",
      status: 500,
      detail: error instanceof Error ? error.message : "encode failed",
    };
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": input.apiKey,
      },
      body,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { ok: false, code: "timeout", status: 504 };
    }
    return {
      ok: false,
      code: "upstream",
      status: 502,
      detail: error instanceof Error ? error.message : "network error",
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      code: "upstream",
      status: 502,
      detail: `Gemini answered ${response.status}`,
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, code: "bad_answer", status: 502, detail: "invalid JSON envelope" };
  }
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { ok: false, code: "bad_answer", status: 502, detail: "no candidate" };
  }
  const parts = (candidates[0] as { content?: { parts?: unknown } }).content?.parts;
  if (!Array.isArray(parts)) {
    return { ok: false, code: "bad_answer", status: 502, detail: "no content parts" };
  }
  const text = parts
    .map((part) => (typeof (part as { text?: unknown }).text === "string"
      ? (part as { text: string }).text
      : ""))
    .join("")
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, code: "bad_answer", status: 502, detail: "model did not answer JSON" };
  }
  const analysis = coerceAnalysis(parsed);
  if (!analysis) {
    return { ok: false, code: "bad_answer", status: 502, detail: "unexpected JSON shape" };
  }
  return {
    ok: true,
    analysis,
    text: renderAnalysisText(analysis),
    json: JSON.stringify(analysis),
  };
}
