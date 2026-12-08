import type { ChatMessage } from "@/lib/coach";

export type ChatResult =
  | { ok: true; reply: string }
  | {
      ok: false;
      code: "not_configured" | "timeout" | "upstream";
      status: number;
      detail?: string;
    };

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-4o-mini";
const TIMEOUT_MS = 60_000;

// Some OpenAI-compatible endpoints use a session header for routing;
// standard servers simply ignore the extra header.
const SESSION_ID = `sport-coach-${crypto.randomUUID()}`;

function env(name: string): string | undefined {
  const value = process.env[name];
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pluggable chat backend.
 * 1. Webhook mode when COACH_CHAT_WEBHOOK_URL is set (automation hook).
 * 2. Default: OpenAI-compatible endpoint (COACH_LLM_*).
 * Never returns the API key to the caller.
 */
export async function callChatBackend(
  system: string,
  messages: ChatMessage[],
): Promise<ChatResult> {
  const webhook = env("COACH_CHAT_WEBHOOK_URL");
  if (webhook) return forwardToWebhook(webhook, system, messages);

  const apiKey = env("COACH_LLM_API_KEY");
  if (!apiKey) {
    return { ok: false, code: "not_configured", status: 503 };
  }

  const baseUrl = (env("COACH_LLM_BASE_URL") ?? DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  const model = env("COACH_LLM_MODEL") ?? DEFAULT_MODEL;

  try {
    const response = await fetchWithTimeout(
      `${baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "x-opencode-session": SESSION_ID,
        },
        body: JSON.stringify({
          model,
          stream: false,
          temperature: 0.6,
          max_tokens: 1600,
          messages: [{ role: "system", content: system }, ...messages],
        }),
      },
    );
    if (!response.ok) {
      return {
        ok: false,
        code: "upstream",
        status: 502,
        detail: `LLM endpoint answered ${response.status}`,
      };
    }
    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const reply = data.choices?.[0]?.message?.content?.trim();
    if (!reply) {
      return { ok: false, code: "upstream", status: 502, detail: "Empty LLM answer" };
    }
    return { ok: true, reply };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { ok: false, code: "timeout", status: 504 };
    }
    return {
      ok: false,
      code: "upstream",
      status: 502,
      detail: error instanceof Error ? error.message : "Network error",
    };
  }
}

async function forwardToWebhook(
  webhook: string,
  system: string,
  messages: ChatMessage[],
): Promise<ChatResult> {
  try {
    const response = await fetchWithTimeout(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ system, messages }),
    });
    if (!response.ok) {
      return {
        ok: false,
        code: "upstream",
        status: 502,
        detail: `Webhook answered ${response.status}`,
      };
    }
    const data = (await response.json()) as {
      reply?: unknown;
      content?: unknown;
    };
    const reply =
      (typeof data.reply === "string" && data.reply.trim()) ||
      (typeof data.content === "string" && data.content.trim());
    if (!reply) {
      return {
        ok: false,
        code: "upstream",
        status: 502,
        detail: "Webhook payload must contain reply or content",
      };
    }
    return { ok: true, reply };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { ok: false, code: "timeout", status: 504 };
    }
    return {
      ok: false,
      code: "upstream",
      status: 502,
      detail: error instanceof Error ? error.message : "Network error",
    };
  }
}
