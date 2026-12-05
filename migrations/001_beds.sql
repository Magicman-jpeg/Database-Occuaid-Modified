-- =============================================================
--  Migration 001: beds inside rooms (room-first allocation)
--
--  Applied once by db.js / php/db.php when admissions.bed_id is
--  missing, so it upgrades both fresh and existing hospital.db files.
--  Runs inside a single transaction.
-- =============================================================

-- One row per physical bed. A bed always belongs to exactly one room.
CREATE TABLE IF NOT EXISTS beds (
  bed_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id    INTEGER NOT NULL REFERENCES rooms(room_id)
                     ON UPDATE CASCADE ON DELETE CASCADE,
  bed_number INTEGER NOT NULL CHECK (bed_number > 0),
  UNIQUE (room_id, bed_number)
);

-- Each admission records the bed it occupies.
ALTER TABLE admissions ADD COLUMN bed_id INTEGER
  REFERENCES beds(bed_id) ON UPDATE CASCADE ON DELETE RESTRICT;

-- A bed can hold at most one Active admission.
CREATE UNIQUE INDEX IF NOT EXISTS uq_bed_active_admission
  ON admissions (bed_id) WHERE status = 'Active' AND bed_id IS NOT NULL;

-- Create beds 1..bed_capacity for every room.
WITH RECURSIVE n(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM n WHERE i < (SELECT MAX(bed_capacity) FROM room_types)
)
INSERT OR IGNORE INTO beds (room_id, bed_number)
SELECT r.room_id, n.i
  FROM rooms r
  JOIN room_types rt ON rt.type_id = r.type_id
  JOIN n ON n.i <= rt.bed_capacity;

-- Give existing Active admissions a bed, in admission order per room.
UPDATE admissions
   SET bed_id = (
     SELECT b.bed_id FROM beds b
      WHERE b.room_id = admissions.room_id
        AND b.bed_number = (
          SELECT COUNT(*) FROM admissions a2
           WHERE a2.room_id = admissions.room_id
             AND a2.status = 'Active'
             AND a2.admission_id <= admissions.admission_id))
 WHERE status = 'Active' AND bed_id IS NULL;

-- -------------------------------------------------------------
--  Defence in depth: the API validates first, these triggers make
--  the rules hold even for writes that bypass the API.
-- -------------------------------------------------------------

-- Room first: an Active admission must name a bed in its own room.
CREATE TRIGGER IF NOT EXISTS trg_admission_requires_bed
BEFORE INSERT ON admissions
WHEN NEW.status = 'Active' AND NEW.bed_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'Select a bed in the selected room.');
END;

CREATE TRIGGER IF NOT EXISTS trg_admission_bed_in_room
BEFORE INSERT ON admissions
WHEN NEW.bed_id IS NOT NULL
 AND NEW.room_id IS NOT (SELECT room_id FROM beds WHERE bed_id = NEW.bed_id)
BEGIN
  SELECT RAISE(ABORT, 'Bed does not belong to the selected room.');
END;

-- Contagious patients only go to single-occupancy Isolation units.
CREATE TRIGGER IF NOT EXISTS trg_admission_isolation_rule
BEFORE INSERT ON admissions
WHEN NEW.status = 'Active'
 AND (SELECT is_contagious FROM patients WHERE patient_id = NEW.patient_id) = 1
 AND NOT EXISTS (
   SELECT 1 FROM rooms r JOIN room_types rt ON rt.type_id = r.type_id
    WHERE r.room_id = NEW.room_id AND rt.is_isolation_unit = 1 AND rt.bed_capacity = 1)
BEGIN
  SELECT RAISE(ABORT, 'Contagious patients can only be assigned to single-occupancy Isolation units.');
END;

-- Contagious and non-contagious patients never share a room.
CREATE TRIGGER IF NOT EXISTS trg_admission_no_mixing
BEFORE INSERT ON admissions
WHEN NEW.status = 'Active'
 AND EXISTS (
   SELECT 1 FROM admissions a JOIN patients p ON p.patient_id = a.patient_id
    WHERE a.room_id = NEW.room_id AND a.status = 'Active'
      AND p.is_contagious <> (SELECT is_contagious FROM patients WHERE patient_id = NEW.patient_id))
BEGIN
  SELECT RAISE(ABORT, 'Contagious and non-contagious patients cannot share a room.');
END;
