-- 001_init.sql — initial entity schema for sport-coach.
--
-- Applied by the homegrown runner (src/lib/migrate.ts) which stamps
-- PRAGMA user_version with the migration number inside one transaction.
--
-- Fast lookups required by the app are UNIQUE-backed (SQLite UNIQUE creates
-- the implicit index): session.date, planned_session.date,
-- metric(session_id, key), forecast.horizon_start. capture.taken_on gets an
-- explicit index.

CREATE TABLE athlete (
  id INTEGER PRIMARY KEY CHECK (id = 1), -- singleton row
  name TEXT NOT NULL,
  goal TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Europe/Paris',
  updated_at TEXT NOT NULL
);

CREATE TABLE program (
  id INTEGER PRIMARY KEY CHECK (id = 1), -- singleton active program
  debut TEXT NOT NULL,                   -- YYYY-MM-DD
  weeks INTEGER NOT NULL CHECK (weeks >= 0),
  objectif TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'active'
    CHECK (statut IN ('active', 'done', 'archived')),
  norm_min_per_week INTEGER NOT NULL DEFAULT 3,
  session_target_min INTEGER NOT NULL DEFAULT 20,
  weekend_optional INTEGER NOT NULL DEFAULT 1,
  cardio_modes TEXT NOT NULL DEFAULT '',  -- comma-separated catalogue
  rope_status TEXT NOT NULL DEFAULT '',
  short_creneau TEXT NOT NULL DEFAULT '',
  short_option_1 TEXT NOT NULL DEFAULT '',
  short_option_2 TEXT NOT NULL DEFAULT '',
  leg_rule TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE program_week (
  program_id INTEGER NOT NULL REFERENCES program (id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  titre TEXT NOT NULL,
  focus TEXT,
  lundi TEXT NOT NULL,
  mercredi TEXT NOT NULL,
  vendredi TEXT NOT NULL,
  PRIMARY KEY (program_id, n)
);

-- Reference warm-up of the program (plan.programme.echauffement steps).
CREATE TABLE program_step (
  program_id INTEGER NOT NULL REFERENCES program (id) ON DELETE CASCADE,
  phase TEXT NOT NULL CHECK (phase IN ('echauffement')),
  position INTEGER NOT NULL,
  label TEXT NOT NULL,
  PRIMARY KEY (program_id, phase, position)
);

CREATE TABLE workout (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'program'
    CHECK (kind IN ('program', 'short')),
  week INTEGER,        -- 1..program.weeks for program workouts, NULL for short
  day TEXT CHECK (day IN ('lundi', 'mercredi', 'vendredi')),
  short_id INTEGER,    -- 1..2 for short workouts, NULL otherwise
  title TEXT NOT NULL,
  focus TEXT NOT NULL,
  estimated_min INTEGER,
  notes TEXT,
  updated_at TEXT NOT NULL,
  CHECK (
    (kind = 'program' AND week IS NOT NULL AND day IS NOT NULL AND short_id IS NULL)
    OR (kind = 'short' AND week IS NULL AND day IS NULL AND short_id IS NOT NULL)
  ),
  UNIQUE (week, day),
  UNIQUE (short_id)
);

-- Warm-up / cool-down steps of a workout, in order.
CREATE TABLE workout_step (
  workout_id INTEGER NOT NULL REFERENCES workout (id) ON DELETE CASCADE,
  phase TEXT NOT NULL CHECK (phase IN ('warmup', 'cooldown')),
  position INTEGER NOT NULL,
  label TEXT NOT NULL,
  seconds INTEGER,
  PRIMARY KEY (workout_id, phase, position)
);

-- The main effort timeline; the runner reads these rows.
CREATE TABLE workout_segment (
  workout_id INTEGER NOT NULL REFERENCES workout (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL,
  seconds INTEGER NOT NULL CHECK (seconds > 0),
  kind TEXT NOT NULL CHECK (kind IN ('effort', 'repos', 'transition')),
  block TEXT,
  round TEXT,
  PRIMARY KEY (workout_id, position)
);

CREATE TABLE planned_session (
  date TEXT NOT NULL UNIQUE, -- YYYY-MM-DD, indexed via the UNIQUE constraint
  workout_id INTEGER REFERENCES workout (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'done', 'skipped')),
  source TEXT NOT NULL DEFAULT 'seed' CHECK (source IN ('seed', 'coach')),
  title TEXT,          -- coach override of the workout title
  prescription TEXT,   -- coach override of the week prescription
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE session (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE, -- indexed via the UNIQUE constraint
  duration_min INTEGER NOT NULL CHECK (duration_min >= 0),
  difficulty REAL,           -- nullable: an unrated session
  notes TEXT,
  week TEXT,                 -- ISO week label from the source payload
  source TEXT NOT NULL DEFAULT 'import',
  logged_at TEXT,
  external_key TEXT UNIQUE   -- e.g. "hermes:2026-01-05"
);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL
);

CREATE TABLE session_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES session (id) ON DELETE CASCADE,
  activity_id INTEGER REFERENCES activity (id) ON DELETE SET NULL,
  position INTEGER NOT NULL,
  detail TEXT NOT NULL, -- the verbatim activity line from the history
  sets INTEGER,
  reps INTEGER,
  seconds INTEGER,
  distance_m REAL,
  UNIQUE (session_id, position)
);

CREATE TABLE metric (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES session (id) ON DELETE CASCADE,
  key TEXT NOT NULL, -- hr_avg, hr_max, kcal_active, jumps, zones, ...
  value_num REAL,
  value_text TEXT,
  CHECK (value_num IS NOT NULL OR value_text IS NOT NULL),
  UNIQUE (session_id, key) -- indexed via the UNIQUE constraint
);

CREATE TABLE personal_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exercise TEXT NOT NULL UNIQUE,
  value REAL NOT NULL,
  unit TEXT NOT NULL DEFAULT '', -- 'sec', 'reps', ...
  date TEXT,
  source TEXT NOT NULL DEFAULT 'import'
);

CREATE TABLE missed_session (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  day TEXT NOT NULL,
  reason TEXT NOT NULL
);

-- Captures uploaded by the athlete (photo/video analysis, future card).
CREATE TABLE capture (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_path TEXT NOT NULL,
  mime TEXT,
  size_bytes INTEGER,
  taken_on TEXT,
  label TEXT,
  analysis_text TEXT,
  analysis_json TEXT,
  session_id INTEGER REFERENCES session (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_capture_taken_on ON capture (taken_on);

-- Forecasts pushed by the coach ("what is coming up"), one active at a time.
CREATE TABLE forecast (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  generated_at TEXT NOT NULL,
  horizon_start TEXT NOT NULL UNIQUE, -- indexed via the UNIQUE constraint
  horizon_end TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  payload_json TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'superseded', 'archived')),
  updated_at TEXT NOT NULL
);

-- Audit journal of imports / pushes / coach writes.
CREATE TABLE sync_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL, -- 'seed', 'import', 'forecast', 'planned', 'backup', ...
  source TEXT,
  detail TEXT,
  sessions_touched INTEGER,
  created_at TEXT NOT NULL
);
