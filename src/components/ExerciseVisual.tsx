"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { mediaForLabel } from "@/lib/exercise-media";

/**
 * Thumbnail of the current exercise, next to the segment label (runner)
 * or the warm-up step (checklist). Tapping it opens a full-width overlay
 * with a close control. The mapping is deterministic: when the label has
 * no illustration — `sauts-a-vide`, for which no satisfying free asset
 * exists — or the file fails to load, a neutral SVG placeholder shows
 * instead. Never a broken image.
 *
 * Motion: animated gifs are swapped for their static poster whenever the
 * user prefers reduced motion (`prefers-reduced-motion: reduce`).
 */

/** Tailwind utilities for the supported thumbnail sizes (px → classes). */
const SIZE_CLASSES: Record<number, string> = {
  48: "h-12 w-12",
  96: "h-24 w-24",
  128: "h-32 w-32",
};

/**
 * Desktop (md:) variant of each size. Spelled out as literal class names
 * on purpose: Tailwind's scanner only generates classes it can read in
 * the source, so a dynamic `md:${...}` string would silently produce a
 * class that exists in the DOM but not in the CSS.
 */
const SIZE_CLASSES_MD: Record<number, string> = {
  48: "md:h-12 md:w-12",
  96: "md:h-24 md:w-24",
  128: "md:h-32 md:w-32",
};

interface BoxSize {
  className: string;
  style?: CSSProperties;
}

function boxSize(size: number, sizeMd?: number): BoxSize {
  const base = SIZE_CLASSES[size];
  const md = sizeMd === undefined ? undefined : SIZE_CLASSES_MD[sizeMd];
  if (base !== undefined && (sizeMd === undefined || md !== undefined)) {
    return { className: md === undefined ? base : `${base} ${md}` };
  }
  // Unmapped sizes keep working through inline styles (not responsive).
  return { className: "", style: { width: size, height: size } };
}

function usePrefersReducedMotion(): boolean {
  // False during SSR and the first client render (matches the server
  // markup, no hydration mismatch); the real preference lands right
  // after mount.
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

function FallbackGlyph({
  box,
  className = "",
}: {
  box: BoxSize;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-xl bg-surface-2 text-muted ${box.className} ${className}`}
      style={box.style}
    >
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M4 9v6M20 9v6M7 7h3v10H7zM14 7h3v10h-3z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export default function ExerciseVisual({
  label,
  size = 96,
  sizeMd,
  loading = "eager",
  className = "",
}: {
  label: string | undefined;
  /** Mobile width/height in px (must exist in SIZE_CLASSES to scale up). */
  size?: number;
  /** Desktop (≥ md) width/height in px; omit to keep `size` at every width. */
  sizeMd?: number;
  /** eager for the current segment; lazy in the warm-up checklist. */
  loading?: "eager" | "lazy";
  className?: string;
}) {
  const media = mediaForLabel(label);
  const reducedMotion = usePrefersReducedMotion();
  const box = boxSize(size, sizeMd);

  // The illustration actually shown: the static poster when the user
  // prefers reduced motion, the animated file otherwise.
  const src = media
    ? reducedMotion && media.poster
      ? media.poster
      : media.file
    : null;

  // A src that failed to load falls back to the glyph — keyed by src so a
  // later segment (or a motion-preference change) gets a fresh chance.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = src !== null && failedSrc === src;

  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  if (!media || !src || failed) return <FallbackGlyph box={box} className={className} />;

  return (
    <>
      <button
        type="button"
        onClick={() => setExpanded(true)}
        aria-label={`Agrandir : ${media.alt}`}
        className={`shrink-0 overflow-hidden rounded-xl bg-surface-2 ${box.className} ${className}`}
        style={box.style}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- static
            local file; next/image brings nothing here. */}
        <img
          src={src}
          alt=""
          loading={loading}
          decoding="async"
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-cover"
        />
      </button>
      {expanded && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={media.alt}
          onClick={() => setExpanded(false)}
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-4 bg-night/90 p-6"
        >
          <button
            type="button"
            onClick={() => setExpanded(false)}
            aria-label="Fermer"
            className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-surface-2/80 text-ink"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6L6 18"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element -- see above. */}
          <img
            src={src}
            alt={media.alt}
            decoding="async"
            className="w-full max-w-[32rem] max-h-[80dvh] rounded-2xl object-contain"
          />
        </div>
      )}
    </>
  );
}
