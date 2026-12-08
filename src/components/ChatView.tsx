"use client";

import { useEffect, useRef, useState } from "react";
import { chatStore, saveMessages, type StoredMessage } from "@/lib/chat-store";
import { useLocalStore } from "@/lib/local-store";
import {
  DEFAULT_SETTINGS,
  settingsStore,
} from "@/lib/settings-store";
import {
  MIC_INSECURE_NOTE,
  MIC_NO_API_NOTE,
  createDictation,
  useMicSupport,
  type MicSession,
} from "@/lib/speech";
import { speakFrench, stopSpeaking, useTtsAvailable } from "@/lib/tts";

const EMPTY_MESSAGES: StoredMessage[] = [];

const SUGGESTIONS = [
  "Je suis fatigué aujourd'hui",
  "J'ai 12 minutes",
  "Comment j'adapte la séance ?",
];

function MicIcon({ active }: { active: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" strokeWidth="1.8" fill={active ? "currentColor" : "none"} />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M12 17.5V21M9 21h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function SpeakerIcon({ active }: { active: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 9.5v5h3.2L12 19V5L7.2 9.5H4Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        fill={active ? "currentColor" : "none"}
      />
      {active ? (
        <path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      ) : (
        <path d="M15.5 9.5a4 4 0 0 1 0 5M18 7.5a7.5 7.5 0 0 1 0 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      )}
    </svg>
  );
}

export default function ChatView() {
  const messages = useLocalStore(chatStore, EMPTY_MESSAGES);
  const settings = useLocalStore(settingsStore, DEFAULT_SETTINGS);
  const setSettings = settingsStore.set;
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  // Dictation + reading capabilities ("unknown"/false until hydration,
  // then the real value — same store semantics as the settings).
  const micState = useMicSupport();
  const ttsAvailable = useTtsAvailable();
  // Dictation state (mic button in the input bar).
  const [dictating, setDictating] = useState(false);
  // Reading state (speaker button per reply + auto-read setting).
  const [speakingIdx, setSpeakingIdx] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dictationRef = useRef<MicSession | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, pending, error]);

  // Stop any reading when leaving the chat.
  useEffect(() => () => stopSpeaking(), []);

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || pending) return;

    // Sending what was dictated ends the capture; the field is about to
    // clear and a late interim result must not repopulate it.
    stopDictation();
    // Sending supersedes whatever is being read.
    stopSpeaking();
    setSpeakingIdx(null);
    setError(null);
    setInput("");
    const thread: StoredMessage[] = [
      ...messages,
      { role: "user", content },
    ];
    saveMessages(thread);
    setPending(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: thread }),
      });
      const data = (await response.json()) as {
        reply?: string;
        error?: string;
      };
      if (response.ok && typeof data.reply === "string") {
        saveMessages([...thread, { role: "assistant", content: data.reply }]);
      } else if (data.error === "not_configured") {
        setNotConfigured(true);
        setError(
          "Chat non configuré — il manque une clé COACH_LLM_API_KEY (ou un webhook) côté serveur.",
        );
      } else if (data.error === "timeout") {
        setError("Le coach met trop de temps à répondre. Réessaie.");
      } else {
        setError("Le coach est indisponible pour le moment. Réessaie.");
      }
    } catch {
      setError("Pas de connexion au serveur. Réessaie.");
    } finally {
      setPending(false);
    }
  };

  const clear = () => {
    if (messages.length === 0 || window.confirm("Effacer toute la conversation ?")) {
      stopSpeaking();
      setSpeakingIdx(null);
      chatStore.clear();
      setError(null);
      setNotConfigured(false);
    }
  };

  const stopDictation = () => {
    dictationRef.current?.stop();
    dictationRef.current = null;
    setDictating(false);
  };

  const toggleDictation = () => {
    if (dictating) {
      stopDictation();
      return;
    }
    const base = input;
    const session = createDictation({
      onText: (full) => {
        setInput(base ? `${base} ${full}`.replace(/\s+/g, " ") : full);
      },
      onEnd: () => {
        dictationRef.current = null;
        setDictating(false);
      },
      onError: (kind) => {
        dictationRef.current = null;
        setDictating(false);
        if (kind === "not-allowed" || kind === "service-not-allowed") {
          setError("Micro refusé — autorise-le dans les réglages du navigateur.");
        } else if (kind === "network") {
          setError("Dictée indisponible (réseau).");
        }
        // "no-speech" / "aborted": the mic simply stopped, nothing to report.
      },
    });
    if (!session) return;
    dictationRef.current = session;
    setDictating(true);
  };

  const micNote =
    micState === "insecure" ? MIC_INSECURE_NOTE : micState === "no-api" ? MIC_NO_API_NOTE : null;

  const toggleReply = (index: number, content: string) => {
    if (speakingIdx === index) {
      stopSpeaking();
      setSpeakingIdx(null);
      return;
    }
    speakFrench(content, { onEnd: () => setSpeakingIdx(null) });
    setSpeakingIdx(index);
  };

  // Auto-read: speak each NEW assistant reply once, never re-reading the
  // history when the setting flips or the page reloads.
  const lastSpokenRef = useRef(-1);
  useEffect(() => {
    if (!settings.readReplies || !ttsAvailable) return;
    const last = messages.at(-1);
    if (!last || last.role !== "assistant") return;
    const index = messages.length - 1;
    if (index === lastSpokenRef.current) return;
    lastSpokenRef.current = index;
    speakFrench(last.content, { onEnd: () => setSpeakingIdx(null) });
    setSpeakingIdx(index);
  }, [messages, settings.readReplies, ttsAvailable]);

  return (
    <div className="mx-auto flex h-full w-full flex-col md:max-w-[45rem] xl:max-w-[48.75rem]">
      <header className="flex items-center justify-between px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <h1 className="text-xl font-semibold md:text-2xl xl:text-[1.75rem]">Coach</h1>
        <div className="flex items-center gap-1">
          {ttsAvailable && (
            <button
              type="button"
              onClick={() =>
                setSettings({ ...settings, readReplies: !settings.readReplies })
              }
              aria-pressed={settings.readReplies}
              aria-label="Lire les réponses à voix haute"
              title="Lire les réponses à voix haute"
              className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                settings.readReplies
                  ? "text-piste-blue"
                  : "text-muted hover:text-ink"
              }`}
            >
              <SpeakerIcon active={settings.readReplies} />
            </button>
          )}
          <button
            type="button"
            onClick={clear}
            disabled={messages.length === 0}
            className="flex h-11 items-center rounded-xl px-3 text-sm text-muted transition-colors hover:text-ink disabled:opacity-40 disabled:hover:text-muted"
          >
            Effacer
          </button>
        </div>
      </header>

      {notConfigured && (
        <p className="mx-4 mb-2 rounded-xl bg-surface px-4 py-3 text-sm text-muted">
          Chat non configuré. L&apos;application reste utilisable : séance du
          jour et timers fonctionnent sans le chat.
        </p>
      )}

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-4"
        aria-live="polite"
      >
        {messages.length === 0 && !pending && (
          <div className="flex min-h-full flex-col items-center justify-center gap-3 py-6 text-center">
            <p className="text-sm text-muted">
              Pose ta question, le coach a tout ton contexte sportif.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void send(s)}
                  className="min-h-11 rounded-full bg-surface-2 px-4 py-2 text-sm transition hover:brightness-110"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        <ul className="space-y-2 pb-4 pt-2">
          {messages.map((m, i) => (
            <li
              key={i}
              className={`max-w-[85%] whitespace-pre-line rounded-2xl px-4 py-2.5 text-base leading-relaxed md:max-w-[34rem] ${
                m.role === "user" ? "ml-auto bg-piste-blue/25" : "mr-auto bg-surface"
              }`}
            >
              {m.content}
              {m.role === "assistant" && ttsAvailable && (
                <button
                  type="button"
                  onClick={() => toggleReply(i, m.content)}
                  aria-label={
                    speakingIdx === i
                      ? "Arrêter la lecture"
                      : "Lire cette réponse"
                  }
                  className={`mt-2 flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                    speakingIdx === i
                      ? "text-piste-blue"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <SpeakerIcon active={speakingIdx === i} />
                </button>
              )}
            </li>
          ))}
          {pending && (
            <li className="mr-auto rounded-2xl bg-surface px-4 py-2.5 text-sm text-muted">
              Le coach réfléchit…
            </li>
          )}
          {error && (
            <li className="mx-auto max-w-full rounded-xl border border-piste-red/50 px-4 py-2.5 text-center text-sm text-piste-red">
              {error}
            </li>
          )}
        </ul>
      </div>

      <form
        className="flex items-end gap-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Écris au coach…"
          enterKeyHint="send"
          autoComplete="off"
          disabled={pending}
          className="min-h-12 min-w-0 flex-1 rounded-2xl bg-surface px-4 text-base placeholder:text-muted/60 disabled:opacity-60"
        />
        <button
          type="button"
          onClick={toggleDictation}
          disabled={micState !== "ok"}
          aria-pressed={dictating}
          aria-label={dictating ? "Arrêter la dictée" : "Dicter"}
          title={micNote ?? (dictating ? "Dictée en cours" : "Dicter ton message")}
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl transition-colors disabled:opacity-40 ${
            dictating ? "text-piste-red" : "text-muted hover:text-ink"
          }`}
        >
          <MicIcon active={dictating} />
        </button>
        <button
          type="submit"
          disabled={pending || input.trim().length === 0}
          aria-label="Envoyer"
          className="h-12 min-w-14 shrink-0 whitespace-nowrap rounded-2xl bg-piste-blue px-4 text-base font-semibold text-night transition hover:brightness-110 disabled:opacity-40 disabled:hover:brightness-100"
        >
          Envoyer
        </button>
      </form>
    </div>
  );
}
