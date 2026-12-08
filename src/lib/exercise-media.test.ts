import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EXERCISE_MEDIA,
  mediaForLabel,
  type ExerciseMedia,
} from "@/lib/exercise-media";
import {
  SHORT_WORKOUTS,
  WARMUP_STEPS,
  WORKOUTS,
} from "@/lib/workouts";

const PUBLIC_DIR = join(process.cwd(), "public");

function onDisk(media: ExerciseMedia): string {
  return join(PUBLIC_DIR, media.file);
}

describe("EXERCISE_MEDIA — every entry is a real local asset", () => {
  it("has the ten delivered illustrations", () => {
    expect(EXERCISE_MEDIA.map((m) => m.slug).sort()).toEqual(
      [
        "cercles-chevilles",
        "corde",
        "fentes-arriere",
        "marche-rapide",
        "montees-genoux",
        "poignets-epaules",
        "respiration",
        "squats",
        "step-touch",
        "velo",
      ].sort(),
    );
  });

  it("only references local files under /exercises/, present on disk", () => {
    for (const media of EXERCISE_MEDIA) {
      expect(media.file).toMatch(/^\/exercises\/[a-z0-9-]+\.(gif|png|jpe?g)$/);
      expect(media.file).not.toContain("://");
      expect(existsSync(onDisk(media))).toBe(true);
    }
  });

  it("keeps every file at or under 500 KiB", () => {
    for (const media of EXERCISE_MEDIA) {
      expect(statSync(onDisk(media)).size).toBeLessThanOrEqual(512_000);
    }
  });

  it("gives every entry a French alt text describing the gesture", () => {
    for (const media of EXERCISE_MEDIA) {
      expect(media.alt.length).toBeGreaterThan(20);
      expect(media.alt).toMatch(/[a-zà-ÿ]/); // French words, not slugs
      expect(media.alt).not.toMatch(/^\/|\.(gif|png|jpe?g|webp)/); // prose, not a path
    }
    expect(mediaForLabel("Squats")?.alt).toContain("squat");
    expect(mediaForLabel("Corde")?.alt).toContain("corde");
    expect(mediaForLabel("Vélo")?.alt.toLowerCase()).toContain("vélo");
  });

  it("flags exactly the animated gifs and gives each a static poster", () => {
    const animated = EXERCISE_MEDIA.filter((m) => m.animated);
    expect(animated.map((m) => m.slug).sort()).toEqual(
      ["corde", "marche-rapide", "montees-genoux", "squats", "step-touch"].sort(),
    );
    for (const media of animated) {
      expect(media.file).toMatch(/\.gif$/);
      expect(media.poster).toMatch(/^\/exercises\/static\/[a-z0-9-]+\.webp$/);
      expect(existsSync(join(PUBLIC_DIR, media.poster as string))).toBe(true);
    }
    for (const media of EXERCISE_MEDIA.filter((m) => !m.animated)) {
      expect(media.poster).toBeUndefined();
    }
  });
});

describe("mediaForLabel — reference labels", () => {
  it("maps the canonical warm-up steps", () => {
    expect(mediaForLabel(WARMUP_STEPS[0].label)?.file).toBe(
      "/exercises/marche-rapide.gif",
    );
    expect(mediaForLabel(WARMUP_STEPS[1].label)?.file).toBe(
      "/exercises/cercles-chevilles.png",
    );
    expect(mediaForLabel(WARMUP_STEPS[2].label)?.file).toBe(
      "/exercises/montees-genoux.gif",
    );
    expect(mediaForLabel(WARMUP_STEPS[3].label)?.file).toBe(
      "/exercises/poignets-epaules.png",
    );
    expect(mediaForLabel(WARMUP_STEPS[4].label)).toBeNull(); // sauts-a-vide: no free asset
    expect(mediaForLabel(WARMUP_STEPS[5].label)?.file).toBe(
      "/exercises/squats.gif",
    );
    expect(mediaForLabel(WARMUP_STEPS[6].label)?.file).toBe(
      "/exercises/corde.gif",
    );
  });

  it("maps the canonical segment labels", () => {
    expect(mediaForLabel("Corde")?.file).toBe("/exercises/corde.gif");
    expect(mediaForLabel("Corde rapide")?.file).toBe("/exercises/corde.gif");
    expect(mediaForLabel("Corde — continu modéré")?.file).toBe(
      "/exercises/corde.gif",
    );
    expect(mediaForLabel("Squats")?.file).toBe("/exercises/squats.gif");
    expect(mediaForLabel("Fentes arrière")?.file).toBe(
      "/exercises/fentes-arriere.png",
    );
    expect(mediaForLabel("Fentes")?.file).toBe("/exercises/fentes-arriere.png");
    expect(mediaForLabel("Step-touch rapide")?.file).toBe(
      "/exercises/step-touch.gif",
    );
    expect(mediaForLabel("Récupération")?.file).toBe(
      "/exercises/respiration.png",
    );
    expect(mediaForLabel("Retour au calme")?.file).toBe(
      "/exercises/respiration.png",
    );
    expect(mediaForLabel("Vélo ou corde — très facile")?.file).toBe(
      "/exercises/velo.jpg",
    );
  });

  it("keeps 'sauts à vide SANS corde' away from the rope illustration", () => {
    expect(mediaForLabel("Petits sauts à vide SANS corde")).toBeNull();
  });

  it("falls back to null for labels without an illustration", () => {
    expect(mediaForLabel("Transition")).toBeNull();
    expect(mediaForLabel("Gainage")).toBeNull();
    expect(mediaForLabel("Mountain climbers")).toBeNull();
    expect(mediaForLabel("Échauffement général")).toBeNull();
    expect(mediaForLabel("")).toBeNull();
    expect(mediaForLabel(undefined)).toBeNull();
  });
});

describe("mediaForLabel — real programme coverage", () => {
  it("resolves every label to an on-disk asset or the fallback", () => {
    const labels: string[] = [];
    for (const week of [1, 2, 3, 4, 5, 6]) {
      for (const day of ["lundi", "mercredi", "vendredi"] as const) {
        const w = WORKOUTS[week][day];
        labels.push(
          ...w.warmup.map((s) => s.label),
          ...w.segments.map((s) => s.label),
          ...w.cooldown.map((s) => s.label),
        );
      }
    }
    for (const short of SHORT_WORKOUTS) {
      labels.push(
        ...short.workout.warmup.map((s) => s.label),
        ...short.workout.segments.map((s) => s.label),
        ...short.workout.cooldown.map((s) => s.label),
      );
    }
    const seen = new Set<string>();
    for (const label of labels) {
      const media = mediaForLabel(label);
      if (media == null) continue;
      expect(existsSync(onDisk(media))).toBe(true);
      seen.add(media.file);
    }
    // Across the 18 programme sessions + 2 short ones every delivered
    // illustration is used (step-touch and montees-genoux only in the
    // short circuit).
    expect(seen.size).toBe(EXERCISE_MEDIA.length);
  });
});
