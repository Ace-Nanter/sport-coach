/**
 * Wake-word parsing for the runner's voice commands.
 *
 * The browser's SpeechRecognition returns raw French utterances ("Vas-y !",
 * "arrête-toi"). Normalisation strips case, accents and punctuation so the
 * keyword table only ever sees `a-z0-9` and spaces ("vas y", "arrete toi").
 * Anything that is not a keyword returns null and is ignored.
 */

export type VoiceCommand =
  | "start"
  | "next"
  | "pause"
  | "resume"
  | "quit";

export function normalizeUtterance(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const RULES: readonly [RegExp, VoiceCommand][] = [
  [/\bgo\b|\bvas ?y\b|\bc ?est parti\b/, "start"],
  [/\bsuivant\b|\bpasse\b/, "next"],
  [/\bpause\b|\barrete( toi)?\b/, "pause"],
  [/\breprends?\b/, "resume"],
  [/\bstop\b|\btermine\b/, "quit"],
];

export function parseVoiceCommand(raw: string): VoiceCommand | null {
  const text = normalizeUtterance(raw);
  if (!text) return null;
  for (const [pattern, command] of RULES) {
    if (pattern.test(text)) return command;
  }
  return null;
}
