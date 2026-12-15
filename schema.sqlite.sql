-- Occuaid schema for SQLite. Test and local-development mirror of
-- schema.mysql.sql (same tables and columns). Business timestamps are
-- written by PHP in Asia/Manila. Statements end with a semicolon at the end
-- of a line; do not put semicolons inside comments or strings.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admitting_staff','supervisor_nurse','hospital_admin')),
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at    TEXT NOT NULL,
  employee_id   TEXT NULL,
  prc_license_no TEXT NULL,
  prc_expiry_date TEXT NULL,
  gov_id_type   TEXT NULL,
  gov_id_number TEXT NULL,
  badge_rfid_uid TEXT NULL,
  two_factor_enabled INTEGER NOT NULL DEFAULT 0 CHECK (two_factor_enabled IN (0, 1)),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_employee_id ON users (employee_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_badge_rfid ON users (badge_rfid_uid);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions (user_id);

CREATE INDEX IF NOT EXISTS ix_sessions_expires ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  username     TEXT NOT NULL,
  attempted_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_login_attempts_user ON login_attempts (username, attempted_at);

CREATE TABLE IF NOT EXISTS room_types (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT NOT NULL UNIQUE,
  category          TEXT NOT NULL CHECK (category IN ('ICU','PRIVATE','ISOLATION','WARD','SEMI_PRIVATE')),
  ward_kind         TEXT NULL CHECK (ward_kind IS NULL OR ward_kind IN ('MALE','FEMALE','GIRL_KID','BOY_KID')),
  default_beds      INTEGER NOT NULL CHECK (default_beds BETWEEN 1 AND 8),
  default_amenities TEXT NOT NULL,
  is_isolation_unit INTEGER NOT NULL DEFAULT 0 CHECK (is_isolation_unit IN (0, 1))
);

CREATE TABLE IF NOT EXISTS rooms (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  room_number    TEXT NOT NULL,
  room_type_id   INTEGER NOT NULL REFERENCES room_types (id),
  bed_capacity   INTEGER NOT NULL CHECK (bed_capacity BETWEEN 1 AND 8),
  amenities      TEXT NOT NULL,
  is_maintenance INTEGER NOT NULL DEFAULT 0 CHECK (is_maintenance IN (0, 1)),
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at     TEXT NOT NULL
);

-- One room per normalised number (trimmed, case-insensitive). Removed rooms keep their row, so their number stays reserved.
CREATE INDEX IF NOT EXISTS ix_rooms_type ON rooms (room_type_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_rooms_number_key ON rooms (lower(trim(room_number)));

CREATE TABLE IF NOT EXISTS beds (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id    INTEGER NOT NULL REFERENCES rooms (id),
  bed_number INTEGER NOT NULL,
  UNIQUE (room_id, bed_number),
  -- Parent key for the composite foreign key from placements (bed_id, room_id).
  CONSTRAINT uq_beds_id_room UNIQUE (id, room_id)
);

CREATE TABLE IF NOT EXISTS patients (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name     TEXT NOT NULL,
  last_name      TEXT NOT NULL,
  birth_date     TEXT NOT NULL,
  sex            TEXT NOT NULL CHECK (sex IN ('M','F')),
  contact_number TEXT NOT NULL,
  is_contagious  INTEGER NOT NULL DEFAULT 0 CHECK (is_contagious IN (0, 1)),
  is_critical    INTEGER NOT NULL DEFAULT 0 CHECK (is_critical IN (0, 1)),
  created_at     TEXT NOT NULL
);

-- Duplicate check: WHERE birth_date = ? (equality prefix), then names compared case-insensitively in PHP.
CREATE INDEX IF NOT EXISTS ix_patients_identity ON patients (birth_date, last_name, first_name);

CREATE TABLE IF NOT EXISTS admissions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id    INTEGER NOT NULL REFERENCES patients (id),
  admitted_at   TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('AWAITING_PLACEMENT','ADMITTED','DISCHARGED')),
  discharged_at TEXT NULL,
  created_by    INTEGER NOT NULL REFERENCES users (id),
  CHECK ((status = 'DISCHARGED' AND discharged_at IS NOT NULL)
      OR (status <> 'DISCHARGED' AND discharged_at IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_admissions_one_open ON admissions (patient_id) WHERE status <> 'DISCHARGED';

CREATE INDEX IF NOT EXISTS ix_admissions_patient ON admissions (patient_id);

CREATE INDEX IF NOT EXISTS ix_admissions_status ON admissions (status);

CREATE TABLE IF NOT EXISTS placements (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  admission_id INTEGER NOT NULL REFERENCES admissions (id),
  bed_id       INTEGER NULL REFERENCES beds (id),
  room_id      INTEGER NULL REFERENCES rooms (id),
  status       TEXT NOT NULL CHECK (status IN ('AWAITING_PLACEMENT','ACTIVE','MOVED','DISCHARGED')),
  placed_at    TEXT NOT NULL,
  ended_at     TEXT NULL,
  created_by   INTEGER NOT NULL REFERENCES users (id),
  is_contagious INTEGER NULL CHECK (is_contagious IN (0, 1)),
  is_critical   INTEGER NULL CHECK (is_critical IN (0, 1)),
  -- The room must be the bed's room. MATCH SIMPLE: not checked while either column is NULL (awaiting placement).
  CONSTRAINT fk_placements_bed_room FOREIGN KEY (bed_id, room_id) REFERENCES beds (id, room_id),
  CHECK ((status = 'AWAITING_PLACEMENT' AND bed_id IS NULL AND room_id IS NULL)
      OR (status <> 'AWAITING_PLACEMENT' AND bed_id IS NOT NULL AND room_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_placements_one_active_bed ON placements (bed_id) WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_placements_one_open ON placements (admission_id) WHERE status IN ('AWAITING_PLACEMENT', 'ACTIVE');

CREATE INDEX IF NOT EXISTS ix_placements_admission ON placements (admission_id);

CREATE INDEX IF NOT EXISTS ix_placements_bed ON placements (bed_id);

CREATE INDEX IF NOT EXISTS ix_placements_room ON placements (room_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  action     TEXT NOT NULL,
  user_id    INTEGER NULL REFERENCES users (id) ON DELETE SET NULL,
  username   TEXT NOT NULL,
  detail     TEXT NULL,
  created_at TEXT NOT NULL,
  actor_role    TEXT NULL,
  employee_id   TEXT NULL,
  action_type   TEXT NULL,
  target_entity TEXT NULL
);

CREATE INDEX IF NOT EXISTS ix_audit_log_created ON audit_log (created_at);
