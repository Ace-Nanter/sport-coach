/**
 * Segment label → exercise illustration.
 *
 * The pictures live in `public/exercises/` (one file per slug, delivered by
 * the sourcing card — see `public/exercises/CREDITS.md` for the author,
 * source and license of each file; a `/credits` page renders that file).
 * The mapping is deterministic: every entry below names a file that ships
 * with the app, so no runtime probing and no external URL. Labels that
 * resolve to no entry — or to `sauts-a-vide`, for which no satisfying
 * freely-licensed visual exists — show a neutral fallback glyph instead.
 *
 * Animated gifs carry a static poster (`public/exercises/static/`) used
 * whenever the user prefers reduced motion.
 */

export interface ExerciseMedia {
  /** Rule-matching slug, also the file stem. */
  slug: string;
  /** Local path under public/, e.g. "/exercises/corde.gif". */
  file: string;
  /** French description of the gesture, used as the img alt text. */
  alt: string;
  /** True for animated gifs — those get a reduced-motion poster. */
  animated: boolean;
  /** Static frame for prefers-reduced-motion (animated entries only). */
  poster?: string;
}

export const EXERCISE_MEDIA: readonly ExerciseMedia[] = [
  {
    slug: "marche-rapide",
    file: "/exercises/marche-rapide.gif",
    alt: "Cycle de marche de profil : le personnage avance d'un pas vif, les bras qui balancent le long du corps.",
    animated: true,
    poster: "/exercises/static/marche-rapide.webp",
  },
  {
    slug: "cercles-chevilles",
    file: "/exercises/cercles-chevilles.png",
    alt: "Planche anatomique d'une cheville avec des flèches circulaires, et une personne assise qui décrit des cercles avec le pied.",
    animated: false,
  },
  {
    slug: "montees-genoux",
    file: "/exercises/montees-genoux.gif",
    alt: "Silhouette sur fond sombre qui trottine sur place en montant les genoux à la hauteur des hanches.",
    animated: true,
    poster: "/exercises/static/montees-genoux.webp",
  },
  {
    slug: "poignets-epaules",
    file: "/exercises/poignets-epaules.png",
    alt: "Deux vignettes : rotations des avant-bras poings fermés, puis grands balanciers de bras pour ouvrir les épaules.",
    animated: false,
  },
  {
    slug: "squats",
    file: "/exercises/squats.gif",
    alt: "Silhouette sur fond sombre qui plie les genoux, bras tendus devant elle, puis se redresse — squat au poids du corps.",
    animated: true,
    poster: "/exercises/static/squats.webp",
  },
  {
    slug: "corde",
    file: "/exercises/corde.gif",
    alt: "Silhouette sur fond sombre qui saute à la corde, la corde passant sous les pieds à chaque bond.",
    animated: true,
    poster: "/exercises/static/corde.webp",
  },
  {
    slug: "fentes-arriere",
    file: "/exercises/fentes-arriere.png",
    alt: "Athlète une barre sur les épaules, un pied en arrière et le genou arrière qui descend vers le sol — fente arrière.",
    animated: false,
  },
  {
    slug: "step-touch",
    file: "/exercises/step-touch.gif",
    alt: "Monitrice d'aérobic en intérieur qui déplace un pas ample sur le côté puis ramène l'autre pied à côté.",
    animated: true,
    poster: "/exercises/static/step-touch.webp",
  },
  {
    slug: "velo",
    file: "/exercises/velo.jpg",
    alt: "Cyclistes en salle de sport qui pédalent sur des vélos stationnaires — séance d'endurance à vélo.",
    animated: false,
  },
  {
    slug: "respiration",
    file: "/exercises/respiration.png",
    alt: "Personne allongée qui pousse doucement son ventre avec les mains — respiration profonde du retour au calme.",
    animated: false,
  },
];

const MEDIA_BY_SLUG = new Map(EXERCISE_MEDIA.map((m) => [m.slug, m]));

function normalizeLabel(label: string): string {
  return label
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Ordered keyword rules. Order matters: "Petits sauts à vide SANS corde"
 * must hit the sauts-a-vide rule before the corde rule (it deliberately
 * resolves to nothing), and "Vélo ou corde" must hit velo first.
 */
const RULES: readonly [RegExp, string][] = [
  [/marche rapide/, "marche-rapide"],
  [/cheville/, "cercles-chevilles"],
  [/genou/, "montees-genoux"],
  [/poignet|epaule/, "poignets-epaules"],
  [/sauts? a vide/, "sauts-a-vide"],
  [/squat/, "squats"],
  [/step.?touch/, "step-touch"],
  [/velo/, "velo"],
  [/corde/, "corde"],
  [/fente/, "fentes-arriere"],
  [/recuperation|retour au calme/, "respiration"],
];

/**
 * The illustration for a segment label, or null when the label has none
 * (also `sauts-a-vide`: the label matches a rule, but no free asset was
 * found — the caller shows the neutral fallback glyph).
 */
export function mediaForLabel(
  label: string | undefined,
): ExerciseMedia | null {
  const text = label ? normalizeLabel(label) : "";
  if (!text) return null;
  for (const [pattern, slug] of RULES) {
    if (pattern.test(text)) {
      return MEDIA_BY_SLUG.get(slug) ?? null;
    }
  }
  return null;
}
