import { NextResponse } from "next/server";
import { buildSystemPrompt, clipMessages, type ChatMessage } from "@/lib/coach";
import { callChatBackend } from "@/lib/llm";

export const dynamic = "force-dynamic";

const MAX_MESSAGE_CHARS = 4_000;

function parseMessages(input: unknown): ChatMessage[] | null {
  if (!Array.isArray(input)) return null;
  const out: ChatMessage[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return null;
    const { role, content } = raw as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant") return null;
    if (typeof content !== "string" || content.trim().length === 0) return null;
    out.push({ role, content: content.slice(0, MAX_MESSAGE_CHARS) });
  }
  return out.length > 0 ? out : null;
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const raw = body as { messages?: unknown };
  const messages = parseMessages(raw.messages);
  if (!messages) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const system = buildSystemPrompt();
  const result = await callChatBackend(system, clipMessages(messages));

  if (!result.ok) {
    return NextResponse.json(
      { error: result.code, detail: result.detail ?? null },
      { status: result.status },
    );
  }
  return NextResponse.json({ reply: result.reply });
}
