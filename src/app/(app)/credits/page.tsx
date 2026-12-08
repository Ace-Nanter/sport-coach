import { readFileSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import type { Metadata } from "next";
import { renderCreditsMarkdown } from "@/lib/credits-markdown";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Crédits des illustrations",
};

/**
 * Attribution page for the exercise illustrations: renders
 * public/exercises/CREDITS.md (authors, sources, licenses) through the
 * escaping credits-markdown renderer. CC BY / CC BY-SA require this page
 * to ship with the images it credits.
 */
export default function CreditsPage() {
  let html: string;
  try {
    html = renderCreditsMarkdown(
      readFileSync(
        join(process.cwd(), "public", "exercises", "CREDITS.md"),
        "utf8",
      ),
    );
  } catch {
    html = "<p>Le fichier des crédits (CREDITS.md) est introuvable.</p>";
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[46rem] px-4 pb-10 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-xl font-semibold">Crédits des illustrations</h1>
          <Link
            href="/seance"
            className="shrink-0 rounded-xl px-2 py-1 text-sm text-muted underline underline-offset-2 transition-colors hover:text-ink"
          >
            Retour à la séance
          </Link>
        </div>
        <p className="mt-1 text-sm text-muted">
          Sources, auteurs et licences des visuels d&apos;exercices affichés
          dans l&apos;application.
        </p>
        {/*
          renderCreditsMarkdown escapes every cell and paragraph before its
          transforms, and only ever emits http(s) anchors — safe input.
        */}
        <div
          className="mt-6 text-sm leading-relaxed text-ink/90
            [&_h1]:hidden
            [&_h2]:mt-6 [&_h2]:text-base [&_h2]:font-semibold
            [&_h3]:mt-4 [&_h3]:text-sm [&_h3]:font-semibold
            [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5
            [&_a]:text-piste-blue [&_a]:underline [&_a]:underline-offset-2
            [&_code]:rounded [&_code]:bg-surface-2 [&_code]:px-1 [&_code]:text-xs
            [&_table]:mt-3 [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs
            [&_th]:border [&_th]:border-white/10 [&_th]:bg-surface-2 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left
            [&_td]:border [&_td]:border-white/10 [&_td]:px-2 [&_td]:py-1.5 [&_td]:align-top [&_td]:break-words"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    </div>
  );
}
