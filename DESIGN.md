# Sport Coach — Design System

Personal training companion for a return-to-sport conditioning block.
French UI. Three intentional formats, switched purely by
CSS breakpoints (no viewport JS): used one-handed on a phone between
exercises, at arm's length on a tablet mid-workout, and reviewed on a
desktop.

## Concept — "training signage"

The visual language borrows from training-zone signage: a deep night-blue
background, snow-white type, and the zone colors used
**semantically**, never decoratively:

- **green** (`#33A06B`) — easy / warm-up / recovery / cool-down
- **blue** (`#4C9BE8`) — rest, transitions, endurance, primary actions
- **red** (`#E5484D`) — effort, intensity, "monter d'un cran"
- **gold** (`#E3A02F`) — personal records, only

The single bold moment is the running timer: when a segment is active the
whole viewport floods with the segment's zone color (red for effort, blue
for rest, green for warm-up/cool-down), with the countdown at
`clamp(4rem, 22vw, 12rem)`, readable at 1 m. Everything else on the app is
quiet, dark and disciplined: one column, generous touch targets, no gradients,
no glows, no card-on-card chrome.

## Tokens

| Token | Value | Role |
| --- | --- | --- |
| `night` | `#0C141D` | page background |
| `surface` | `#15202C` | cards, panels |
| `surface-2` | `#1C2936` | inset rows, chips |
| `ink` | `#EEF4F8` | primary text |
| `muted` | `#92A6B7` | secondary text, inactive nav |
| `piste-red` | `#E5484D` | effort |
| `piste-blue` | `#4C9BE8` | rest / primary actions / links |
| `piste-green` | `#33A06B` | warm-up, recovery, easy |
| `gold` | `#E3A02F` | PRs only |

`color-scheme: dark` everywhere. Focus rings use `piste-blue`, always visible.
(The `piste-*` token names are historical code identifiers; the semantic
above is what matters.)

## Type

System stack only (`system-ui`), per brief — no webfonts, CI builds offline.
Personality comes from scale and rhythm:

- Hero timer: `clamp(4rem, 18vw, 13rem)` on the tablet/desktop idle view,
  capped to fit the ring in the full-screen runner, `font-variant-numeric:
  tabular-nums`
- Page headings: 1.375–1.625 rem on phones, `md:text-2xl` from tablet up
- Body: 1 rem / 1.55, muted for meta lines, `md:text-base` on primary cards
- No all-caps eyebrows, no letter-spaced labels, no middle-dot meta strings

## Layout — three intentional formats (CSS-first shells)

- **Phone (< 768 px):** full-bleed single column, 16 px gutters, bottom
  tab bar (3 tabs, 56 px targets + `env(safe-area-inset-bottom)`),
  safe-area insets on headers, timeline collapsed in a `<details>`. No
  horizontal scroll ever, down to 320 px. Settings open as a bottom
  sheet: dimmed backdrop, 44×44 close button, page scroll locked while
  open, focus moved to the first control and trapped inside (Escape
  closes).
- **Tablet (768–1199 px):** horizontal top bar (wordmark + tabs), centered
  50 rem container. Home is a 12-column grid from 900 px (day card 7/12,
  review rail 5/12); séance stays stacked — the timeline stays the one
  collapsed `<details>`, full width, so no label clips.
- **Desktop (≥ 1200 px):** fixed 232 px sidebar — wordmark, 3 entries with
  `aria-current`, live week state (week N/12, title, progress dots) — and a
  1200 px container. Home: 12-column grid, day card left (7/12), review
  rail right (5/12: load rule, week progress, last sessions, PRs as plain
  text, not chips). Séance: two columns `[3fr_minmax(280px,22rem)]` — hero
  timer left, warm-up checklist + the timeline `<details>` in the right
  rail (280 px floor, so long instructions wrap on three lines instead of
  clipping); settings open in a popover anchored to the gear.
- One timeline in the DOM at every width (35 segment `<li>`, not one per
  shell) and **named breakpoints only** for display switches. Tailwind
  emits arbitrary variants (`min-[900px]:`) *before* `md:`/`xl:` blocks:
  mixing them once let a later `md:block` override an earlier
  `min-[900px]:hidden` and rendered the timeline twice at ≥ 900 px.
- **Chat:** centered column (720 px tablet, 780 px desktop), bubbles capped
  at 34 rem, composer pinned to the bottom of the full-height view.
- Buttons ≥ 44 px targets everywhere; `cursor: pointer` + quiet `hover:`
  color shifts on fine pointers only.
- `touch-action: manipulation` on every interactive element (no double-tap
  zoom), visible `:focus-visible` outlines (including `<summary>`),
  `aria-live="polite"` on the countdown.
- Chat view fills `100dvh`, input pinned above the keyboard, history capped
  at ~40 messages in `localStorage`.

## Motion

Restrained. The one orchestrated moment is entering/exiting the full-screen
timer (a 150 ms background cross-fade). No entrance animations on lists. On
fine pointers only: color/brightness hover shifts and `group-open` chevron
rotation — all disabled under `prefers-reduced-motion`.
