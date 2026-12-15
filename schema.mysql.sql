-- Occuaid schema for MySQL 8 (InnoDB, utf8mb4). Primary database.
-- Business timestamps are written by PHP in Asia/Manila; no column uses
-- CURRENT_TIMESTAMP defaults. Statements are separated by a semicolon at
-- the end of a line; do not put semicolons inside comments or strings.

CREATE TABLE IF NOT EXISTS users (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username      VARCHAR(50)  NOT NULL,
  email         VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name     VARCHAR(100) NOT NULL,
  role          ENUM('admitting_staff','supervisor_nurse','hospital_admin') NOT NULL,
  is_active     TINYINT(1)   NOT NULL DEFAULT 1,
  created_at    DATETIME     NOT NULL,
  employee_id   VARCHAR(16)  NULL,
  prc_license_no VARCHAR(7)  NULL,
  prc_expiry_date DATE       NULL,
  gov_id_type   VARCHAR(20)  NULL,
  gov_id_number VARCHAR(20)  NULL,
  badge_rfid_uid VARCHAR(40) NULL,
  two_factor_enabled TINYINT(1) NOT NULL DEFAULT 0,
  status        VARCHAR(10)  NOT NULL DEFAULT 'active',
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_employee_id (employee_id),
  UNIQUE KEY uq_users_badge_rfid (badge_rfid_uid),
  CONSTRAINT ck_users_active CHECK (is_active IN (0, 1)),
  CONSTRAINT ck_users_2fa CHECK (two_factor_enabled IN (0, 1)),
  CONSTRAINT ck_users_status CHECK (status IN ('active', 'pending'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64)     NOT NULL,
  user_id    INT UNSIGNED NOT NULL,
  created_at DATETIME     NOT NULL,
  expires_at DATETIME     NOT NULL,
  PRIMARY KEY (token_hash),
  KEY ix_sessions_user (user_id),
  KEY ix_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS login_attempts (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username     VARCHAR(120) NOT NULL,
  attempted_at DATETIME     NOT NULL,
  PRIMARY KEY (id),
  KEY ix_login_attempts_user (username, attempted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS room_types (
  id                 INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name               VARCHAR(60)  NOT NULL,
  category           ENUM('ICU','PRIVATE','ISOLATION','WARD','SEMI_PRIVATE') NOT NULL,
  ward_kind          ENUM('MALE','FEMALE','GIRL_KID','BOY_KID') NULL,
  default_beds       TINYINT UNSIGNED NOT NULL,
  default_amenities  VARCHAR(255) NOT NULL,
  is_isolation_unit  TINYINT(1)   NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_room_types_name (name),
  CONSTRAINT ck_room_types_beds CHECK (default_beds BETWEEN 1 AND 8),
  CONSTRAINT ck_room_types_iso CHECK (is_isolation_unit IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS rooms (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_number    VARCHAR(20)  NOT NULL,
  -- Normalised key (trimmed, lower-case). Unique across active and removed rooms, so a used number is never reused.
  -- Existing database: first run this pre-check, it must return no rows (each row is a clash to rename by hand):
  --   SELECT LOWER(TRIM(room_number)) AS k, COUNT(*) FROM rooms GROUP BY k HAVING COUNT(*) > 1;
  -- Then: ALTER TABLE rooms ADD COLUMN room_number_key VARCHAR(20) GENERATED ALWAYS AS (LOWER(TRIM(room_number))) STORED, ADD UNIQUE KEY uq_rooms_number_key (room_number_key), DROP INDEX uq_rooms_number;
  room_number_key VARCHAR(20) GENERATED ALWAYS AS (LOWER(TRIM(room_number))) STORED,
  room_type_id   INT UNSIGNED NOT NULL,
  bed_capacity   TINYINT UNSIGNED NOT NULL,
  amenities      VARCHAR(255) NOT NULL,
  is_maintenance TINYINT(1)   NOT NULL DEFAULT 0,
  is_active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_at     DATETIME     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_rooms_number_key (room_number_key),
  KEY ix_rooms_type (room_type_id),
  CONSTRAINT fk_rooms_type FOREIGN KEY (room_type_id) REFERENCES room_types (id),
  CONSTRAINT ck_rooms_capacity CHECK (bed_capacity BETWEEN 1 AND 8),
  CONSTRAINT ck_rooms_flags CHECK (is_maintenance IN (0, 1) AND is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS beds (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_id    INT UNSIGNED NOT NULL,
  bed_number TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_beds_room_number (room_id, bed_number),
  -- Parent key for the composite foreign key from placements (bed_id, room_id).
  UNIQUE KEY uq_beds_id_room (id, room_id),
  CONSTRAINT fk_beds_room FOREIGN KEY (room_id) REFERENCES rooms (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS patients (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  first_name     VARCHAR(60)  NOT NULL,
  last_name      VARCHAR(60)  NOT NULL,
  birth_date     DATE         NOT NULL,
  sex            ENUM('M','F') NOT NULL,
  contact_number VARCHAR(20)  NOT NULL,
  is_contagious  TINYINT(1)   NOT NULL DEFAULT 0,
  is_critical    TINYINT(1)   NOT NULL DEFAULT 0,
  created_at     DATETIME     NOT NULL,
  PRIMARY KEY (id),
  -- Duplicate check: WHERE birth_date = ? (equality prefix), then names compared case-insensitively in PHP.
  KEY ix_patients_identity (birth_date, last_name, first_name),
  CONSTRAINT ck_patients_flags CHECK (is_contagious IN (0, 1) AND is_critical IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS admissions (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  patient_id    INT UNSIGNED NOT NULL,
  admitted_at   DATETIME     NOT NULL,
  status        ENUM('AWAITING_PLACEMENT','ADMITTED','DISCHARGED') NOT NULL,
  discharged_at DATETIME     NULL,
  created_by    INT UNSIGNED NOT NULL,
  open_patient_id INT UNSIGNED GENERATED ALWAYS AS (IF(status <> 'DISCHARGED', patient_id, NULL)) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_admissions_one_open (open_patient_id),
  KEY ix_admissions_patient (patient_id),
  KEY ix_admissions_status (status),
  CONSTRAINT fk_admissions_patient FOREIGN KEY (patient_id) REFERENCES patients (id),
  CONSTRAINT fk_admissions_user FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT ck_admissions_discharge CHECK (
    (status = 'DISCHARGED' AND discharged_at IS NOT NULL)
    OR (status <> 'DISCHARGED' AND discharged_at IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS placements (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  admission_id INT UNSIGNED NOT NULL,
  bed_id       INT UNSIGNED NULL,
  room_id      INT UNSIGNED NULL,
  status       ENUM('AWAITING_PLACEMENT','ACTIVE','MOVED','DISCHARGED') NOT NULL,
  placed_at    DATETIME     NOT NULL,
  ended_at     DATETIME     NULL,
  created_by   INT UNSIGNED NOT NULL,
  is_contagious TINYINT(1) NULL,
  is_critical   TINYINT(1) NULL,
  active_bed_id INT UNSIGNED GENERATED ALWAYS AS (IF(status = 'ACTIVE', bed_id, NULL)) STORED,
  open_admission_id INT UNSIGNED GENERATED ALWAYS AS (IF(status IN ('AWAITING_PLACEMENT', 'ACTIVE'), admission_id, NULL)) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_placements_one_active_bed (active_bed_id),
  UNIQUE KEY uq_placements_one_open (open_admission_id),
  KEY ix_placements_admission (admission_id),
  KEY ix_placements_bed (bed_id),
  KEY ix_placements_room (room_id),
  CONSTRAINT fk_placements_admission FOREIGN KEY (admission_id) REFERENCES admissions (id),
  CONSTRAINT fk_placements_bed FOREIGN KEY (bed_id) REFERENCES beds (id),
  CONSTRAINT fk_placements_room FOREIGN KEY (room_id) REFERENCES rooms (id),
  -- The room must be the bed's room. MATCH SIMPLE: not checked while either column is NULL (awaiting placement).
  -- Existing database: see README.md (existing MySQL databases) for the pre-check and the ALTER statements.
  CONSTRAINT fk_placements_bed_room FOREIGN KEY (bed_id, room_id) REFERENCES beds (id, room_id),
  CONSTRAINT fk_placements_user FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT ck_placements_target CHECK (
    (status = 'AWAITING_PLACEMENT' AND bed_id IS NULL AND room_id IS NULL)
    OR (status <> 'AWAITING_PLACEMENT' AND bed_id IS NOT NULL AND room_id IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS audit_log (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  action     VARCHAR(60)  NOT NULL,
  user_id    INT UNSIGNED NULL,
  username   VARCHAR(60)  NOT NULL,
  detail     VARCHAR(255) NULL,
  created_at DATETIME     NOT NULL,
  actor_role    VARCHAR(30) NULL,
  employee_id   VARCHAR(16) NULL,
  action_type   VARCHAR(30) NULL,
  target_entity VARCHAR(80) NULL,
  PRIMARY KEY (id),
  KEY ix_audit_log_created (created_at),
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
