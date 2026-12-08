# Exercise illustrations

One file per movement slug, all local (no external URL). The label →
file mapping lives in `src/lib/exercise-media.ts` (`mediaForLabel`) and
is deterministic — no runtime probing, no missing-image 404: labels
without an asset render a neutral fallback glyph.

| slug | file | format | animated |
| --- | --- | --- | --- |
| `marche-rapide` | `marche-rapide.gif` | 296×400 | oui |
| `cercles-chevilles` | `cercles-chevilles.png` | 512×512 | non |
| `montees-genoux` | `montees-genoux.gif` | 512×384 | oui |
| `poignets-epaules` | `poignets-epaules.png` | 512×440 | non |
| `squats` | `squats.gif` | 448×336 | oui |
| `corde` | `corde.gif` | 448×336 | oui |
| `fentes-arriere` | `fentes-arriere.png` | 512×440 | non |
| `step-touch` | `step-touch.gif` | 256×256 | oui |
| `velo` | `velo.jpg` | 512×761 | non |
| `respiration` | `respiration.png` | 512×384 | non |

`respiration` backs the « Récupération / Retour au calme » labels.

## Fallback

`sauts-a-vide` has **no asset on purpose**: no freely-licensed visual of
small vertical bounces exists (research log in `CREDITS.md`). The label
matches a rule in `exercise-media.ts` so it never falls through to the
rope illustration, and resolves to the neutral SVG placeholder.

## Reduced motion

Animated gifs have a static poster under `static/<slug>.webp`
(mid-gesture frame, ~4-12 KB). `ExerciseVisual` swaps the gif for its
poster whenever `prefers-reduced-motion: reduce` is set.

## Credits

`CREDITS.md` lists the author, source and license of every file
(Wikimedia Commons CC BY / CC BY-SA, one CC0 Internet Archive clip).
Attribution is mandatory — the `/credits` page renders that file and is
linked from `/seance`. Do not commit images whose license forbids
redistribution.
