"use client";

import { createLocalStore, type LocalStore } from "@/lib/local-store";

export interface StoredMessage {
  role: "user" | "assistant";
  content: string;
}

const MAX_STORED = 40;

function parseMessages(raw: unknown): StoredMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (m): m is StoredMessage =>
        !!m &&
        typeof m === "object" &&
        ((m as { role?: unknown }).role === "user" ||
          (m as { role?: unknown }).role === "assistant") &&
        typeof (m as { content?: unknown }).content === "string",
    )
    .slice(-MAX_STORED);
}

export const chatStore: LocalStore<StoredMessage[]> = createLocalStore<
  StoredMessage[]
>("sport-coach:chat", [], parseMessages);

export function saveMessages(messages: StoredMessage[]): void {
  chatStore.set(messages.slice(-MAX_STORED));
}
