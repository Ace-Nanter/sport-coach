# Sport Coach

[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/License-PolyForm_Noncommercial_1.0.0-blue)](LICENSE)

Sport Coach is a self-hosted, mobile-first training companion for a
single athlete. It answers "what do I do today?", runs each interval with
a 5-4-3-2-1 get-ready countdown, keeps the screen awake, and lets you talk
to a coach that knows your programme, history and heart-rate captures.
Next.js 16, SQLite, Docker.

Three intentional formats, switched by CSS breakpoints (plus a matchMedia
listener for the mobile settings sheet): **phone** (bottom tab bar, single
column, safe areas, PWA installable on iOS), **tablet** (top bar, centered
column; home grid from 900 px) and **desktop ≥ 1200 px** (fixed 232 px
sidebar with the week state, 1200 px container, séance two-column rail).
The UI is in French.

## Screens

- **`/` — Aujourd'hui**: today's date, programme week N/6, the day's
  prescription verbatim, the load rule banner (recovery / normal / step up /
  fresh start), the weekly progress and PRs, and the two 12-15 min
  short-session options.
- **`/seance` — session runner**: the day's session split into ordered
  segments (warm-up, effort/recovery/transition blocks, cool-down). One
  timer per segment, started manually — nothing auto-chains, so a tired day
  simply means "don't press start". **Démarrer first runs a get-ready
  countdown** ("PRÊT ?" + 5-4-3-2-1 with one beep per second, sharper on
  the last, then "PARTEZ" in green for ~700 ms before the timer takes
  over) so you can get into position — the delay is a persisted setting
  (`prepSeconds`, 0/3/5/10 s, default 5, 0 = start immediately). While a
  timer runs the whole screen floods with the segment colour (red = effort,
  blue = rest, green = warm-up/cool-down) with a
  countdown readable at arm's length, a progress ring, Web Audio beeps (3
  short ticks then a long one, soft for rest) and vibration. A
  **Plein écran** button (idle header and runner bar, 44×44) tries the
  native Fullscreen API and falls back to a CSS immersive mode when it is
  missing or refused — Escape and the button always exit, no
  orientation lock. Each segment shows its **exercise visual** when
  `public/exercises/<slug>.<ext>` exists (tap to enlarge), with an SVG
  placeholder otherwise. Discreet settings behind a gear icon: tired
  presets (efforts −10 % / −20 %), recovery presets (+25 % / +50 %),
  ±5 s on the current segment, prep countdown, sound/vibration toggles —
  persisted in `localStorage`. **Voice commands** (opt-in, off by
  default): « vas-y »/« go » → countdown + start, « suivant »/« passe » →
  next segment, « pause »/« arrête-toi », « reprends », « stop »/«
  termine » → quit (confirmed while a timer runs). Recognition runs in
  the browser/OS engine — no audio is ever sent to this server, and the
  microphone is disabled outside a secure context. Timers are wall-clock
  based (`endsAt`), resync on `visibilitychange`, and a screen Wake Lock
  is held while running.
- **`/chat` — coach**: full-height chat, history kept in `localStorage`
  (last ~40 messages), starter suggestions. The server rebuilds a system
  prompt on every request from the data below (goal, current week,
  today's prescription, last five sessions, PRs, standing rules) and calls
  a pluggable backend. A **microphone button** dictates into the input
  field (`SpeechRecognition`, `fr-FR`, interim results — needs HTTPS),
  and each reply can be **read out loud** (per-message speaker button +
  persisted « Lire les réponses à voix haute » toggle, `speechSynthesis`
  with a French voice when available; the current reading is cancelled
  when a new reply arrives or when you leave the page).
- **`/captures` — watch screenshots**: upload the watch screens
  after a session (`multipart` POST of 1-10 images each, JPEG/PNG/WebP/
  HEIC checked by magic bytes, 10 MiB max, rate-limited to 20 req/min),
  browse them as a thumbnail grid (2 columns mobile, 4 desktop), tap for
  fullscreen, edit the date/label, delete with confirmation. The **Analyser**
  button is opt-in: it only appears when `CAPTURE_VISION_API_KEY` is set
  (the image is then sent to Google Gemini `gemini-2.5-flash` as
  `inline_data`, with an explicit confirmation first); the extracted
  values — duration, avg/max HR, kcal, zones, jumps — are stored with the
  capture and the three most recent analyses feed the chat system prompt.
  The chat LLM itself never receives any image.

## Data

**SQLite** is the app's single storage (file `COACH_DB_PATH`, default
`/data/sport-coach.db`, WAL mode, foreign keys on, 5 s busy timeout). The
schema is per-entity — `athlete`, `program`, `program_week`, `program_step`,
`workout`, `workout_step`, `workout_segment`, `planned_session`, `session`,
`activity`, `session_activity`, `metric`, `personal_record`,
`missed_session`, `capture`, `forecast`, `sync_event` — applied by a
homegrown migration runner (`db/migrations/NNN_*.sql`, one transaction per
file, `PRAGMA user_version` stamped). The runner reads segments and
workouts from the database too.

- **Bootstrap**: on first open (and on every restart, idempotently) the
  app migrates, then seeds an empty database from the bundled
  `data/coach-history.example.json` — a **fictional demo dataset** for an
  athlete named Alex (7 sessions, PRs, missed sessions, programme) — and
  the static workout catalogue (`src/lib/workout-data.ts`, 18 program
  workouts + 2 short sessions with their steps and segments), and
  materialises one `planned_session` per training day of the programme
  (18 slots; a slot whose date carries a logged session is marked `done`).
  The example file is the seed only: a real `data/coach-history.json` is
  git-ignored, and your actual training history reaches the database
  through `POST /api/sync`.
- **Debug CLI**:
  ```bash
  COACH_DB_PATH=/tmp/coach.db npm run db:migrate   # apply pending migrations
  COACH_DB_PATH=/tmp/coach.db npm run db:seed      # migrate + import + seed, print counts
  ```
- `/api/health` reports `db: "ok"`, `sessions_count`, `schema_version`
  (`PRAGMA user_version`) and `last_import_at` so you can tell the state
  of the storage at a glance.

The coaching rules encoded in `src/lib/coach.ts` mirror the standing rules
of the source setup (weekly norm 3 × 20 min, no lengthening to compensate,
load rule only when the last session is < 5 days old, rope-impact
safeguards, never ask about back pain or weight, no guilt). The chat
system prompt also carries the **latest coach forecast** ("ce qui
arrive") and the last three analyzed captures when they exist.

## Coach write API

All these routes require `Authorization: Bearer <COACH_SYNC_TOKEN>`
(constant-time comparison); no token configured ⇒ `503 not_configured`,
wrong token ⇒ `401`, payloads are capped at 2 MiB and validated strictly
(`400` with the reason).

- **`POST /api/sync`** — full-history push (the payload shape is exactly
  `data/coach-history.example.json`): receives the **full coach
  history**, upserts
  sessions / activities / metrics / PRs / missed sessions / programme into
  the database by natural keys (idempotent — re-pushing the same file
  changes nothing), logs a `sync_event` and answers
  `{"ok":true,"sessions":N,"imported_at":"<ISO>"}`. Captures, forecasts
  and coach-planned overrides are never touched.
  ```bash
  curl -X POST https://<host>/api/sync \
    -H "Authorization: Bearer $COACH_SYNC_TOKEN" \
    -H "Content-Type: application/json" \
    --data-binary @coach-history.json
  ```
- **`PUT /api/coach/forecast`** — how the coach deposits "what is coming
  up": `{ horizon_start, horizon_end?, title, body, payload? }`, upserted
  by `horizon_start`; the newest active forecast supersedes the previous
  ones and the home page shows it as a « Ce qui arrive » card.
  **`GET /api/coach/forecast`** returns the active forecast (or `null`).
- **`PUT /api/coach/planned/:date`** — override a planned session:
  `{ title?, prescription?, status?, note? }` (status ∈ planned/done/
  skipped), upserted by date. Coach overrides (`source: "coach"`) are
  preserved across imports.
- **`POST /api/coach/backup`** — on-demand snapshot (see below).

The token is only transported over TLS (the reverse proxy terminates it);
rotate it by generating a new value (`openssl rand -hex 32`), updating
`deploy/.env` and restarting the service. `POST /api/sync` is rate
limited to 10 requests/min per IP.

## Backups

- **Automatic**: at startup, if the newest snapshot is older than 24 h, the
  app takes `VACUUM INTO /data/backups/sport-coach-YYYYMMDD-HHMMSS.sqlite`
  and keeps the **7 newest** snapshots. The uploads volume gets the same
  policy: when its newest archive is older than 24 h, every regular file of
  `/data/uploads` is written to
  `/data/backups/sport-coach-YYYYMMDD-HHMMSS.tar` (7 newest kept) — the
  tar is written in-process, lists and restores with any system `tar`.
  An absent or empty uploads volume simply produces no archive.
- **On demand**: `POST /api/coach/backup` (token) answers
  `{ ok, file, sizeBytes, uploads }` — `uploads` is
  `{ file, sizeBytes, files } | null`, null when there is nothing to archive.
- **Restore**:
  ```bash
  docker compose -f deploy/compose.yaml stop
  cp deploy/coach-data/backups/sport-coach-<stamp>.sqlite deploy/coach-data/sport-coach.db
  rm -f deploy/coach-data/sport-coach.db-wal deploy/coach-data/sport-coach.db-shm
  mkdir -p deploy/coach-data/uploads
  tar -xf deploy/coach-data/backups/sport-coach-<stamp>.tar -C deploy/coach-data/uploads
  docker compose -f deploy/compose.yaml up -d
  ```
  The archive stores plain `<id>.<ext>` names, matching the `capture` rows:
  the database alone rebuilds every path, the tar alone holds every byte.
- **Host-side**: the whole `/data` volume is what must be saved — database
  (+WAL), backups and uploads. Point your host backup tool (restic, borg…)
  at the volume path.

## Development

Requires **Node 22**.

```bash
npm ci
npm run dev        # http://localhost:3000
```

| Script | What it does |
| --- | --- |
| `npm run lint` | ESLint (flat config, `eslint-config-next`) |
| `npx tsc --noEmit` | TypeScript check |
| `npm test` | Vitest unit tests (`vitest run`) |
| `npm run build` | Production build (`output: "standalone"`) |
| `npm start` | Serve the production build |

The build never touches the network (system fonts only), so it works in
offline CI runners.

## Environment variables

Copy `.env.example` to `.env`. Everything is server-side only; the API key
is never sent to the browser.

| Variable | Default | Role |
| --- | --- | --- |
| `COACH_LLM_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible endpoint (without `/chat/completions`) |
| `COACH_LLM_API_KEY` | — | Key for that endpoint. Empty ⇒ chat answers "not configured" and the rest of the app keeps working |
| `COACH_LLM_MODEL` | `gpt-4o-mini` | Model for the default backend |
| `COACH_CHAT_WEBHOOK_URL` | — | When set, chat is forwarded to this webhook instead: it receives `POST { "system": string, "messages": [...] }` and must answer `{ "reply": "..." }` or `{ "content": "..." }`. This is the integration point for external automation (n8n, agents…) |
| `COACH_DB_PATH` | `/data/sport-coach.db` | SQLite database file. Migrations + seed run automatically on open; dev falls back to `/tmp/sport-coach-dev.db` when `/data` is not usable. Mount a volume at `/data` in Docker |
| `COACH_BACKUP_DIR` | `<db dir>/backups` | Where the `VACUUM INTO` snapshots **and** the uploads tar archives live (each kind: startup when older than 24 h, 7 kept) |
| `COACH_SYNC_TOKEN` | — | Bearer token for the coach write API (`POST /api/sync`, `/api/coach/*`). Empty ⇒ these endpoints answer `503 not_configured` |
| `COACH_UPLOADS_PATH` | `/data/uploads` | Directory holding the uploaded capture files (`<id>.<ext>` on the `/data` volume) |
| `CAPTURE_VISION_API_KEY` | — | Google Gemini key for the opt-in capture analysis (`gemini-2.5-flash`, `inline_data`). Empty ⇒ the « Analyser » button is hidden and `/api/captures/:id/analyze` answers `503 not_configured`; everything else keeps working |
| `CAPTURE_VISION_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta` | Gemini endpoint override (proxy-friendly) |

The API sends at most the last 12 messages to the model and enforces a
60 s timeout.

## Docker

```bash
docker build -t sport-coach:test .
docker run --rm -p 3000:3000 sport-coach:test
curl -f http://127.0.0.1:3000/api/health
```

The image is multi-stage (`node:22-alpine`), runs the `standalone` output
as a non-root user (uid 1001) and declares a `HEALTHCHECK` on
`/api/health`.

## CI (GitHub Actions)

- **`ci.yml`** (push + PR): `npm ci`, lint, `tsc --noEmit`, `vitest run`,
  `next build` — Node 22 with npm caching.
- **`docker.yml`** (PR, `main`, `v*` tags): builds the image with buildx.
  - PR: `linux/amd64` build check only — never pushed.
  - `main` and tags: pushes **only when the registry is configured**. The
    image name is fixed (`sport-coach`); tags pushed are `latest`,
    `sha-<7>` and semver tags on `v*` releases. Configure three
    repository **secrets**:
    - `DOCKER_REGISTRY_HOST` — the registry host;
    - `DOCKER_REGISTRY_USERNAME` / `DOCKER_REGISTRY_PASSWORD` — registry
      credentials.
    - Repository Variables with the same names work as a fallback; push
      happens only when host and credentials are all present.
  - When `DOCKER_REGISTRY_HOST` or the credential secrets are missing the
    job still **builds** and passes — a local `sport-coach:ci` image, no
    push, and an explicit `::notice` explains why. `GITHUB_TOKEN` is never
    used against an external registry and no credential is hardcoded.

## Deployment

Any Docker host with a TLS reverse proxy in front, using
`deploy/compose.yaml`:

```bash
mkdir -p /opt/sport-coach && cd /opt/sport-coach
# compose resolves env_file and volumes relative to deploy/, so both live there
cp .env.example deploy/.env   # then fill in the COACH_* values
mkdir -p deploy/coach-data    # runtime data volume
chown -R 1001:1001 deploy/coach-data   # writable by the container user
IMAGE=<host>/sport-coach:latest \
  docker compose -f deploy/compose.yaml up -d
```

`IMAGE` is the only compose variable and has **no default** — set it to
your registry path (`<host>/sport-coach:latest`). Point the reverse proxy
at `127.0.0.1:3000` (or the compose-published port) with a TLS
certificate as usual.

## Tests

`src/lib/migrate.test.ts` (migration runner on a temp database:
`user_version`, table set, idempotence, gap/duplicate detection),
`src/lib/import.test.ts` (full history import: 7 sessions, activities,
metrics, PRs, missed, 6 weeks, 18 workouts + segments + 18 planned slots;
double import ⇒ identical counts; captures/forecasts and coach overrides
survive), `src/lib/queries.test.ts` (read model, DB workouts, programme
week progress 1/3 · 17 min, forecast upsert/supersede, planned overrides),
`src/lib/db.test.ts` (singleton bootstrap, WAL pragmas, no re-seed after a
restart), `src/lib/backup.test.ts` (VACUUM INTO snapshot openable,
retention 7, 24 h threshold; uploads tar archive beside the snapshots —
`tar -t` lists the `<id>.<ext>` names, absent/empty volume ⇒ no archive,
each kind keeps its own 7) + `src/lib/tar.test.ts` (ustar writer: the
system `tar` lists and restores the files byte-identical, mtime kept, no
partial archive on failure), `src/lib/sync.test.ts` + the route tests
(`/api/sync` 200/401/400/503, forecast/planned/backup routes, validators,
constant-time token match, rate limit), `src/lib/program.test.ts`
(programme weeks, day mapping, programme-week progress, load rule),
`src/lib/workouts.test.ts` (6 weeks × 3 days, DB round-trip equality,
week-1 fidelity example, both short sessions),
`src/lib/coach.test.ts` (system prompt carries the goal, the rules, the
context and the coach forecast; message clipping),
`src/lib/captures.test.ts`, `src/lib/voice-commands.test.ts` (wake-word
parsing), `src/lib/exercise-media.test.ts` and
`src/lib/settings-store.test.ts`.
No test touches the network; every database is a throwaway temp file.

## License

This project is released under the
[PolyForm Noncommercial License 1.0.0](LICENSE) — free to use, study,
modify and share for any noncommercial purpose.

<p align="center"><sub><a href="https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=DX7SKZKNE3E5U"><img src="https://img.shields.io/badge/Donate-PayPal-00457C?logo=paypal&logoColor=white" alt="Donate with PayPal" height="20"></a></sub></p>
