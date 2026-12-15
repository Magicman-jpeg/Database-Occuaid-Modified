# OccuAid CRUD Reference

CRUD means Create, Read, Update, Delete. This file shows which role does what to which table, and the exact SQL behind every operation. Everything here is copied from the PHP code in `php/` (`index.php` for routes and roles, `auth.php`, `patients.php`, `allocation.php`, `rooms.php`, `demo.php`, `bootstrap.php`, `db.php`). The SQL statements are checked against that code by `python3 tools/build_erd.py --check`, so the text below matches it word for word (spacing aside).

Roles (the `users.role` value in brackets):

- **Admitting Staff** (`admitting_staff`)
- **Supervisor Nurse** (`supervisor_nurse`)
- **Administrative Officer** (`hospital_admin`)
- **System / unauthenticated**: code that runs without a signed-in role: sign-in, lockout counting, first-run seeding and migrations, and Load Simulated Data (demo mode only, any role may start it).

## 1. CRUD matrix

| Table | Admitting Staff | Supervisor Nurse | Administrative Officer | System / unauthenticated |
|---|---|---|---|---|
| `users` | R | R | R U D | C R U |
| `sessions` | R D | R D | R D | C D |
| `login_attempts` | - | - | - | C R D |
| `room_types` | R | R | R | C U |
| `rooms` | R | R | C R U D | C |
| `beds` | R | R | C R D | C |
| `patients` | C R U | R U | (D) | (C R U) |
| `admissions` | C R | R U | (D) | (C R U) |
| `placements` | C R | C R U | (D) | (C R U) |
| `audit_log` | C R | C R | C R | C |

How to read it:

- Parentheses mean demo mode only (`OCCUAID_ENV=demo`): Reset Demo Data (Administrative Officer) and Load Simulated Data (System column, but any role may start it, and its audit row names the user who did).
- `users`, `sessions`: every signed-in role reads its own user row and session row on every request (the session check). The role deletes its own session at logout. Accounts are created by the first-run seed and by public staff registration (pending until the Administrative Officer approves: `U`, or rejects: `D` of a pending row). The `is_active` flag is read at sign-in, but no screen or route changes it.
- `rooms`, `beds`: the Administrative Officer adds rooms (a room and its beds are created together). `U` on `rooms` means rename, amenities, maintenance and the soft delete (`is_active = 0`). `D` is a real delete, allowed only for a room that never held a patient. Beds are never updated: their number and room do not change.
- `patients`: Admitting Staff creates a patient (new) or updates the contact, sex and condition flags of an existing one (readmission). The nurse updates the condition flags during a move. The Administrative Officer has no access to patient data.
- `admissions`: created by Admitting Staff, updated by the nurse (assign sets ADMITTED, discharge sets DISCHARGED).
- `placements`: created as AWAITING_PLACEMENT by Admitting Staff. The nurse updates that row to ACTIVE (assign), and a move closes the row (MOVED) and creates a new ACTIVE one. Discharge closes it.
- Room, bed, room type and patient data are read by every role in the SQL, but the API returns patient names only to the Supervisor Nurse (`rooms_load` is called with `$user['role'] === ROLE_NURSE`).
- `room_types` and `audit_log` have no delete path at all. `users` is deleted only by rejecting a pending registration. Every role writes audit rows through its actions (login, logout and its own work), and every role can read them through `/api/audit-log`.

## 2. Soft delete and hard delete

| What | Kind | When |
|---|---|---|
| `rooms` row | Soft delete: `is_active = 0` | Remove Room, when the room has any placement row (history). The room, its beds and its number stay, so history still joins. |
| `rooms` row and its `beds` | Hard delete | Remove Room, when the room never had a placement row. |
| `sessions` row | Hard delete | Logout, and expired sessions are purged at every successful sign-in. |
| `login_attempts` rows | Hard delete | Cleared on a good sign-in, purged when older than 15 minutes, restarted when a lock has run out. |
| `placements`, `admissions`, `patients` | Hard delete | **Only** Reset Demo Data (demo mode, Administrative Officer). The normal workflow never deletes them. Discharge and move change `status`, they do not delete. |
| `users` | Hard delete, pending rows only | Reject Registration. Active accounts are never deleted. |
| `room_types`, `audit_log` | Never deleted | No route does it. Reset Demo Data keeps the audit log and every staff account. |

## 3. Routes and roles

From the route table in `php/index.php`. The dispatcher calls `require_role()` before the handler runs: 401 when not signed in, 403 when the role is not in the list. `POST`, `PATCH` and `DELETE` also need the header `X-Requested-With: occuaid`.

| Route | Roles | Section |
|---|---|---|
| `GET /api/health` | public | 4.1 |
| `POST /api/auth/login` | public | 4.2 |
| `POST /api/register` | public | 4.5 |
| `POST /api/auth/badge` | public (demo mode) | 4.7 |
| `GET /api/auth/lockout` | public | 4.3 |
| `POST /api/auth/logout` | all three | 4.4 |
| `GET /api/auth/me` | all three | 4.1 (session check only) |
| `GET /api/summary`, `/api/room-types`, `/api/rooms`, `/api/rooms/:id/beds` | all three | 5.1 |
| `GET /api/rooms/eligible` | Supervisor Nurse | 5.2 |
| `POST /api/patients` | Admitting Staff | 6.1, 6.2 |
| `GET /api/patients`, `/api/admissions` | Admitting Staff, Supervisor Nurse | 6.3 |
| `GET /api/patients/:id/history`, `/api/admissions/:id/placements` | Admitting Staff, Supervisor Nurse | 6.4 |
| `POST /api/admissions/:id/assign`, `/move`, `/discharge` | Supervisor Nurse | 7.1, 7.2, 7.3 |
| `POST /api/rooms`, `PATCH /api/rooms/:id`, `PATCH .../amenities`, `PATCH .../status`, `DELETE /api/rooms/:id` | Administrative Officer | 8.1 to 8.5 |
| `GET /api/audit-log` | all three | 8.6 |
| `GET /api/admin/audit-log` | Administrative Officer | 8.6 |
| `GET /api/admin/staff`, `POST /api/admin/staff/:id/approve`, `/reject` | Administrative Officer | 4.6 |
| `POST /api/admin/reset-demo` | Administrative Officer (demo mode) | 9.2 |
| `POST /api/demo/load-sample` | all three (demo mode) | 9.1 |

## 4. Authentication

Transactions are not used here: each statement commits on its own. `?` marks a bound parameter (prepared statement), so no user value is ever glued into the SQL text.

### 4.1 Session check (every protected route) and health

Runs before every handler except health and login. The cookie token is hashed with SHA-256 before the lookup, so the raw token never reaches the database.

```sql
-- auth_session_user(): reads sessions and users
SELECT u.id, u.username, u.email, u.full_name, u.role, u.employee_id
                     FROM sessions s JOIN users u ON u.id = s.user_id
                    WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1

-- GET /api/health
SELECT 1
```

Protected by: primary key `sessions.token_hash`, foreign key `fk_sessions_user`, index `ix_sessions_user`.

### 4.2 Login: `POST /api/auth/login` (public)

Reads `users`, reads and writes `login_attempts`, writes `sessions`. The throttle key is the account id (or a hash of the typed name when no account matches) plus the client address, so the username form and the email form share one budget.

```sql
-- 1. find the account by username or email
SELECT id, username, email, password_hash, full_name, role, is_active, employee_id, status
                     FROM users WHERE username = ? OR email = ?

-- 2. is the key locked? Counts failures in the last 15 minutes
SELECT COUNT(*) AS n, MAX(attempted_at) AS last_at FROM login_attempts WHERE username = ? AND attempted_at >= ?

-- 3a. wrong password, unknown user or inactive user: record a failure
DELETE FROM login_attempts WHERE attempted_at < ?

SELECT COUNT(*) FROM login_attempts WHERE username = ?

-- also run here when the previous lock has run out, to restart the count
DELETE FROM login_attempts WHERE username = ?

INSERT INTO login_attempts (username, attempted_at) VALUES (?, ?)

-- 3b. correct password, in one transaction: clear the failures (same statement as above), purge expired sessions, create the session, write the LOGIN audit row (see 8)
DELETE FROM sessions WHERE expires_at < ?

INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)
```

A registration that an Administrative Officer has not approved yet has `is_active = 0` and `status = 'pending'`. It fails at step 3a with the same message as a wrong password and counts toward the lock. Failed sign-ins write no audit row, so anyone could not fill the audit log; the failures in `login_attempts` are their record.

Rule: 5 failures within 15 minutes lock the key for 30 seconds from the latest failure (HTTP 429). The session lasts 8 hours. Soft or hard delete: the two `DELETE` statements are housekeeping (hard delete). Protected by: `ix_login_attempts_user (username, attempted_at)` for the count, `ix_sessions_expires` for the purge, `fk_sessions_user`, and the primary key on `token_hash`.

### 4.3 Lockout status: `GET /api/auth/lockout?username=` (public)

Read only. It runs statements 1 and 2 above, so the sign-in page can restore the countdown after a reload. It writes nothing.

### 4.4 Logout: `POST /api/auth/logout`

```sql
DELETE FROM sessions WHERE token_hash = ?
```

Hard delete of the caller's own session row. It runs in one transaction with the `LOGOUT` audit row.

### 4.5 Staff registration: `POST /api/register` (public)

Creates a pending account: `status = 'pending'`, `is_active = 0`, so it cannot sign in. Validation (all server side) is in `php/staff.php`: employee ID `EMP-YYYY-NNNN`, hospital email ending `@occuaid-hospital.ph`, a password of 10 or more characters with upper case, lower case, digit and symbol, a 7-digit PRC license with an unexpired date for a Supervisor Nurse (Asia/Manila), a government ID type and a number that matches its pattern. The rate limit reuses `login_attempts` with the key `reg|<client address>`: 10 registrations per 15 minutes. The checks, the insert, the counter and the `REGISTER_STAFF` audit row run in one transaction.

```sql
-- rate limit
SELECT COUNT(*) FROM login_attempts WHERE username = ? AND attempted_at >= ?

-- duplicates, case-insensitive for username and email (409 with the field name)
SELECT id FROM users WHERE LOWER(username) = ?

SELECT id FROM users WHERE LOWER(email) = ?

SELECT id FROM users WHERE employee_id = ?

SELECT id FROM users WHERE badge_rfid_uid = ?

-- the pending account
INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at, employee_id, prc_license_no, prc_expiry_date, gov_id_type, gov_id_number, badge_rfid_uid, two_factor_enabled, status)
                    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')

INSERT INTO login_attempts (username, attempted_at) VALUES (?, ?)

DELETE FROM login_attempts WHERE username = ? AND attempted_at < ?
```

Protected by: unique keys `uq_users_username`, `uq_users_email`, `uq_users_employee_id`, `uq_users_badge_rfid` and the checks `ck_users_status` and `ck_users_2fa`.

### 4.6 Staff approval (Administrative Officer): `GET /api/admin/staff`, `POST /api/admin/staff/:id/approve`, `POST /api/admin/staff/:id/reject`

The list returns pending accounts first, with the government ID masked to its last 4 characters (`gov_id_masked`). Approve and reject lock the row, accept only a pending account (409 otherwise), and write `APPROVE_STAFF` or `REJECT_STAFF` in the same transaction. Reject deletes the pending row, so its employee ID and email can be used again. Its audit rows stay: they keep the username, role and employee ID as text.

```sql
-- (dynamic) the list adds an optional status filter and orders pending first
SELECT id, employee_id, username, full_name, email, role, status, is_active, prc_license_no, prc_expiry_date,
       gov_id_type, gov_id_number, badge_rfid_uid, two_factor_enabled, created_at FROM users ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id

-- approve
UPDATE users SET status = 'active', is_active = 1 WHERE id = ?

-- reject (hard delete of a pending account only)
DELETE FROM users WHERE id = ?
```

### 4.7 Quick Tap badge lookup: `POST /api/auth/badge` (public, demo environment only)

Resolves a badge UID to a username so the sign-in form can fill it in. It never signs anyone in and returns nothing but the username. Outside `OCCUAID_ENV=demo` it answers 403.

```sql
SELECT username FROM users WHERE badge_rfid_uid = ? AND status = 'active' AND is_active = 1
```

## 5. Reading rooms

### 5.1 Summary, room types, room list, beds of one room

Every role may call these. They share `rooms_load()`, which runs three reads. The room query is built in two pieces: the optional `AND r.id = n` is added for the single-room route (dynamic), and the result is sorted again in PHP.

```sql
-- (dynamic) rooms with their type, ' AND r.id = n' is added for GET /api/rooms/:id/beds
SELECT r.id, r.room_number, r.room_type_id, r.bed_capacity, r.amenities, r.is_maintenance,
                             rt.name AS type_name, rt.category, rt.ward_kind, rt.is_isolation_unit, rt.default_beds AS type_default_beds
                        FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id
                       WHERE r.is_active = 1
                       ORDER BY r.id

SELECT b.id, b.room_id, b.bed_number FROM beds b JOIN rooms r ON r.id = b.room_id
                     WHERE r.is_active = 1 ORDER BY b.room_id, b.bed_number

-- who is in each bed now: only ACTIVE placements count as occupied
SELECT pl.bed_id, pl.room_id, pl.admission_id, p.id AS patient_id, p.first_name, p.last_name,
                          p.birth_date, p.sex, p.is_contagious, p.is_critical
                     FROM placements pl
                     JOIN admissions a ON a.id = pl.admission_id
                     JOIN patients p ON p.id = a.patient_id
                    WHERE pl.status = 'ACTIVE'

-- GET /api/summary adds this count
SELECT COUNT(*) FROM admissions WHERE status = 'AWAITING_PLACEMENT'

-- GET /api/room-types
SELECT id, name, category, ward_kind, default_beds, default_amenities, is_isolation_unit FROM room_types ORDER BY id
```

The occupant names go into the response only for the Supervisor Nurse. Removed rooms (`is_active = 0`) are hidden. Room status (Available, Near Full, Full, Under Maintenance) is computed in PHP from the bed count, the active placements and `is_maintenance`. It is not stored.

### 5.2 Eligible rooms: `GET /api/rooms/eligible?admission_id=` or `?patient_id=` (Supervisor Nurse)

Read only. It loads the patient, runs the three room reads above, drops rooms that are under maintenance, full, or blocked by the placement policy, and attaches warnings.

```sql
-- by admission
SELECT p.* FROM admissions a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?

-- by patient, who must have an open admission
SELECT p.* FROM patients p JOIN admissions a ON a.patient_id = p.id
                            WHERE p.id = ? AND a.status <> 'DISCHARGED'
```

## 6. Registration and reading patients (Admitting Staff, and nurse for reads)

`ADMISSION_SELECT` is the one query behind the patient list, the admission list and every result after assign, move and discharge. Only its `WHERE` part changes.

```sql
-- ADMISSION_SELECT (php/patients.php)
SELECT a.id AS admission_id, a.patient_id, a.status, a.admitted_at, a.discharged_at,
           p.id, p.first_name, p.last_name, p.birth_date, p.sex, p.contact_number, p.is_contagious, p.is_critical,
           (SELECT COUNT(*) FROM admissions x WHERE x.patient_id = p.id) AS admissions_count,
           pl.room_id, pl.bed_id, pl.placed_at, r.room_number, b.bed_number, rt.name AS room_type,
           (SELECT COUNT(*) FROM placements m WHERE m.admission_id = a.id AND m.status = 'MOVED') AS moved_count,
           (SELECT MAX(y.placed_at) FROM placements y WHERE y.admission_id = a.id) AS last_placed,
           (SELECT MAX(y.ended_at) FROM placements y WHERE y.admission_id = a.id) AS last_ended
      FROM admissions a
      JOIN patients p ON p.id = a.patient_id
      LEFT JOIN placements pl ON pl.admission_id = a.id AND pl.status = 'ACTIVE'
      LEFT JOIN rooms r ON r.id = pl.room_id
      LEFT JOIN beds b ON b.id = pl.bed_id
      LEFT JOIN room_types rt ON rt.id = r.room_type_id
```

### 6.1 Register a new patient: `POST /api/patients` (Admitting Staff)

Creates a `patients` row, an `admissions` row (AWAITING_PLACEMENT) and the first `placements` row (AWAITING_PLACEMENT, no bed, no room), all in one transaction.

```sql
-- MySQL only: named lock on the identity (first name, last name, birth date), up to 10 seconds
SELECT GET_LOCK(?, 10)

-- START TRANSACTION on MySQL, BEGIN IMMEDIATE on SQLite
START TRANSACTION

-- duplicate check: same birth date, names compared in PHP (trimmed, case-insensitive)
SELECT * FROM patients WHERE birth_date = ? ORDER BY id

INSERT INTO patients (first_name, last_name, birth_date, sex, contact_number, is_contagious, is_critical, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)

INSERT INTO admissions (patient_id, admitted_at, status, discharged_at, created_by)
                    VALUES (?, ?, 'AWAITING_PLACEMENT', NULL, ?)

INSERT INTO placements (admission_id, bed_id, room_id, status, placed_at, ended_at, created_by)
                    VALUES (?, NULL, NULL, 'AWAITING_PLACEMENT', ?, NULL, ?)

SELECT * FROM patients WHERE id = ?

SELECT COUNT(*) FROM admissions WHERE patient_id = ?

COMMIT

SELECT RELEASE_LOCK(?)
```

If the duplicate check finds a match and the request has no `resolution`, nothing is written and the API answers 409 `duplicate_patient` with the matches. For each match it also runs:

```sql
SELECT COUNT(*) FROM admissions WHERE patient_id = ? AND status <> 'DISCHARGED'
```

Locking: a brand-new patient has no row to lock, so MySQL uses `GET_LOCK` on a name built from the identity. Two clerks registering the same person at the same moment queue up, and the second one then sees the first one's row in the duplicate check. SQLite needs no named lock because `BEGIN IMMEDIATE` already allows one writer at a time. The transaction is retried up to 3 times on a deadlock (MySQL 1213), lock wait timeout (1205) or `database is locked`.

Protected by: `ix_patients_identity (birth_date, last_name, first_name)` for the lookup, `uq_admissions_one_open` (a second open admission fails with a duplicate-key error, answered as 409 `duplicate_active`), `ck_placements_target` (a waiting row has no bed and no room), `ck_patients_flags`, the `sex` ENUM, foreign keys `fk_admissions_patient`, `fk_admissions_user`, `fk_placements_admission`, `fk_placements_user`.

### 6.2 Register an existing patient (readmission): `POST /api/patients` with `resolution: "existing"`

The client picked one of the matches. The server checks that the id is among the matches for that exact name and birth date (a forged id gets 422), locks the patient and any open admission, refuses if one is open (409 `duplicate_active`), then updates the patient and adds a new admission and placement. The name and birth date never change.

```sql
SELECT * FROM patients WHERE birth_date = ? ORDER BY id

-- locking read: FOR UPDATE is appended on MySQL
SELECT id FROM patients WHERE id = ?

-- locking read: FOR UPDATE is appended on MySQL
SELECT id FROM admissions WHERE patient_id = ? AND status <> 'DISCHARGED'

UPDATE patients SET contact_number = ?, sex = ?, is_contagious = ?, is_critical = ? WHERE id = ?
```

Then the same `INSERT INTO admissions`, `INSERT INTO placements`, `SELECT * FROM patients WHERE id = ?` and `SELECT COUNT(*) FROM admissions WHERE patient_id = ?` as in 6.1, inside the same transaction and under the same `GET_LOCK`. The patient row is updated (Update), not duplicated, so one person keeps one `patients.id` across stays.

Protected by: `FOR UPDATE` on the patient and open admission (MySQL), `BEGIN IMMEDIATE` (SQLite), and `uq_admissions_one_open` as the last line of defence.

### 6.3 List patients and admissions: `GET /api/patients`, `GET /api/admissions` (Admitting Staff, Supervisor Nurse)

Read only. The text and status filters of `GET /api/patients` are applied in PHP, after the query.

```sql
-- GET /api/patients: appended to ADMISSION_SELECT, latest admission of each patient
WHERE a.id = (SELECT MAX(z.id) FROM admissions z WHERE z.patient_id = p.id)

-- GET /api/admissions?status=: appended to ADMISSION_SELECT only when a status filter is given
WHERE a.status = ?

-- the result of assign, move and discharge: appended to ADMISSION_SELECT
WHERE a.id = ?
```

### 6.4 History: `GET /api/patients/:id/history` and `GET /api/admissions/:id/placements`

Read only. A patient's history is every admission, oldest first, each with its placement trail. Moves are visible because old placements are kept (status MOVED).

```sql
SELECT * FROM patients WHERE id = ?

SELECT id, admitted_at, status, discharged_at FROM admissions WHERE patient_id = ? ORDER BY id

SELECT id FROM admissions WHERE id = ?

SELECT pl.id, pl.admission_id, pl.status, pl.placed_at, pl.ended_at, pl.room_id, pl.bed_id, pl.is_contagious, pl.is_critical, r.room_number, b.bed_number, rt.name AS room_type
                       FROM placements pl
                       LEFT JOIN rooms r ON r.id = pl.room_id
                       LEFT JOIN beds b ON b.id = pl.bed_id
                       LEFT JOIN room_types rt ON rt.id = r.room_type_id
                      WHERE pl.admission_id = ? ORDER BY pl.id
```

## 7. Placement workflow (Supervisor Nurse)

Assign, move and discharge run in one transaction each. The first statement locks the admission, so two requests for the same admission cannot interleave. The target room, bed and the room's active placements are then locked, so two nurses cannot take the same bed.

In MySQL the statements marked "locking read" get ` FOR UPDATE` appended (`occuaid_lock_clause()`). In SQLite there are no row locks. `BEGIN IMMEDIATE` takes the write lock at the start, so the checks and the writes see the same data.

The shared locking reads (`admission_lock` and `alloc_lock_target`):

```sql
-- admission_lock(): locking read, 404 when missing
SELECT id, patient_id, status FROM admissions WHERE id = ?

SELECT * FROM patients WHERE id = ?

-- alloc_lock_target(): locking read of the room. 404 missing, 409 removed or under maintenance
SELECT id, room_number, room_type_id, is_maintenance, is_active FROM rooms WHERE id = ?

SELECT name AS type_name, category, ward_kind, default_beds AS type_default_beds FROM room_types WHERE id = ?

-- locking read of the bed. 404 missing, 409 when the bed is in another room
SELECT id, room_id, bed_number FROM beds WHERE id = ?

-- locking read: is the bed taken? 409 when a row comes back
SELECT id FROM placements WHERE bed_id = ? AND status = 'ACTIVE'

-- locking read: the other patients now in the room, used for the contagion warnings
SELECT p.id, p.birth_date, p.sex, p.is_contagious, p.is_critical
                           FROM placements pl
                           JOIN admissions a ON a.id = pl.admission_id
                           JOIN patients p ON p.id = a.patient_id
                          WHERE pl.room_id = ? AND pl.status = 'ACTIVE' AND pl.admission_id <> ?
```

After these reads PHP applies the placement policy (hard blocks answer 409 `placement_blocked`, warnings need a confirmation that repeats their codes), then writes.

### 7.1 Assign a bed: `POST /api/admissions/:id/assign`

Allowed only while the admission is AWAITING_PLACEMENT. It updates the waiting placement row in place, so the first placement row becomes the first ACTIVE one.

```sql
UPDATE placements SET bed_id = ?, room_id = ?, status = 'ACTIVE', placed_at = ?, created_by = ?, is_contagious = ?, is_critical = ?
                          WHERE admission_id = ? AND status = 'AWAITING_PLACEMENT'

UPDATE admissions SET status = 'ADMITTED' WHERE id = ?
```

Protected by: `uq_placements_one_active_bed` (a lost race on the bed becomes 409 "That bed was just taken"), `uq_placements_one_open`, `fk_placements_bed_room` (the room must be the bed's room), `ck_placements_target`, `ck_admissions_discharge`. The `rowCount` of the first update must be 1, otherwise 409.

### 7.2 Move: `POST /api/admissions/:id/move`

Allowed only while ADMITTED. The old placement is closed and a new one is inserted, so the stay keeps its full trail. The move also carries a reassessment of the patient's condition, which is saved on the patient.

```sql
-- locking read of the current placement. 409 when there is none or the bed is the same
SELECT id, bed_id FROM placements WHERE admission_id = ? AND status = 'ACTIVE'

UPDATE patients SET is_contagious = ?, is_critical = ? WHERE id = ?

UPDATE placements SET status = 'MOVED', ended_at = ? WHERE id = ?

INSERT INTO placements (admission_id, bed_id, room_id, status, placed_at, ended_at, created_by, is_contagious, is_critical)
                    VALUES (?, ?, ?, 'ACTIVE', ?, NULL, ?, ?, ?)
```

The statements of 7.1's shared reads run first (admission, patient, room, room type, bed, taken check, room occupants). The order of the writes matters: the old row leaves ACTIVE before the new row arrives, so `uq_placements_one_open` (one open placement per admission) and `uq_placements_one_active_bed` hold at every step. The move is atomic: if the insert fails, the patient update and the close are rolled back, and a rejected move changes nothing.

### 7.3 Discharge: `POST /api/admissions/:id/discharge`

Allowed only while ADMITTED. Nothing is deleted. The placement and the admission change status.

```sql
UPDATE placements SET status = 'DISCHARGED', ended_at = ? WHERE admission_id = ? AND status = 'ACTIVE'

UPDATE admissions SET status = 'DISCHARGED', discharged_at = ? WHERE id = ?
```

Effects of the status change: `placements.active_bed_id` and `open_admission_id` become NULL, so the bed is free and the stay is closed. `admissions.open_patient_id` becomes NULL, so the patient may be admitted again. `ck_admissions_discharge` requires `discharged_at` to be set in the same statement. Discharge starts with the `admission_lock` read, and the `rowCount` of the placement update must be 1, otherwise 409.

## 8. Room management (Administrative Officer)

Each action is one transaction. The audit row is written inside that transaction, so the change and its audit entry commit together or not at all. Every action starts by locking the room (a locking read) except Add Room.

```sql
-- room_lock(): locking read. 404 when missing, 409 when already removed
SELECT id, room_number, is_maintenance, is_active FROM rooms WHERE id = ?

-- occuaid_audit(): called inside each action below. The role and employee ID of the actor are read first when the caller did not pass them
SELECT role, employee_id FROM users WHERE id = ?

INSERT INTO audit_log (action, user_id, username, detail, created_at, actor_role, employee_id, action_type, target_entity)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)

-- the result of every action is read back with the three room reads of 5.1
```

### 8.1 Add a room: `POST /api/rooms`

Creates the room and all its beds. The capacity defaults to the type's `default_beds`, and a single-occupancy type must stay at 1.

```sql
SELECT default_beds, default_amenities FROM room_types WHERE id = ?

-- uniqueness check on the normalised number. For a rename the same query adds " AND id <> n"
SELECT id FROM rooms WHERE LOWER(TRIM(room_number)) = ?

INSERT INTO rooms (room_number, room_type_id, bed_capacity, amenities, is_maintenance, is_active, created_at)
                    VALUES (?, ?, ?, ?, 0, 1, ?)

-- once for each bed number from 1 up to the capacity
INSERT INTO beds (room_id, bed_number) VALUES (?, ?)
```

Audit action `room_added`. Protected by: `uq_rooms_number_key` (the PHP pre-check gives a friendly message, the unique key is the real guard against two admins adding the same number at once, answered as 409), `ck_rooms_capacity` (1 to 8), `uq_beds_room_number`, `fk_rooms_type`, `fk_beds_room`.

### 8.2 Rename: `PATCH /api/rooms/:id`

```sql
UPDATE rooms SET room_number = ? WHERE id = ?
```

Preceded by `room_lock` and the uniqueness check of 8.1. Audit action `room_renamed`. Only the number changes: the room id, beds and placement history are untouched.

### 8.3 Amenities: `PATCH /api/rooms/:id/amenities`

```sql
UPDATE rooms SET amenities = ? WHERE id = ?
```

Preceded by `room_lock`. Audit action `room_amenities_updated`.

### 8.4 Maintenance on or off: `PATCH /api/rooms/:id/status` with `available` or `maintenance`

```sql
-- locking read: a room with patients in it cannot go into maintenance (409)
SELECT COUNT(*) FROM placements WHERE room_id = ? AND status = 'ACTIVE'

UPDATE rooms SET is_maintenance = ? WHERE id = ?
```

The count runs only when switching to maintenance. Preceded by `room_lock`. Audit action `room_status_changed`. Bed rows and capacity do not change.

### 8.5 Remove: `DELETE /api/rooms/:id` (hard delete or soft delete)

The room is locked, a room with patients in it is refused (409), then the code picks one of two paths depending on whether any placement ever pointed at the room.

```sql
-- the room has active patients? then 409 (same locking count as 8.4)
SELECT COUNT(*) FROM placements WHERE room_id = ?

-- history is 0: hard delete, beds first because of the foreign key
DELETE FROM beds WHERE room_id = ?

DELETE FROM rooms WHERE id = ?

-- history is more than 0: soft delete, the room is only hidden
UPDATE rooms SET is_active = 0 WHERE id = ?
```

Audit action `room_deleted` for the hard delete and `room_deactivated` for the soft delete. Protected by: `fk_placements_room` and `fk_placements_bed_room`. Even without the PHP check, the database would refuse to delete a room or bed that a placement still points to, so history cannot be orphaned. A removed room keeps its number reserved (`uq_rooms_number_key` covers removed rooms too).

### 8.6 Audit log: `GET /api/audit-log` (Administrative Officer and Supervisor Nurse), `GET /api/admin/audit-log` (Administrative Officer)

Read only, newest first, no route edits or deletes a row. Every signed-in role can read `/api/audit-log`; an anonymous caller gets 401. The old `/api/admin/audit-log` route stays and keeps its administrator-only guard. The limit is cast to a number from 1 to 200 (default 50) before it is added to the text, so it is not a parameter. Optional filters, all bound parameters: `action_type`, `actor_role`, `since_id` (rows newer than an id, for live refresh) and `q` (text in the detail, username, employee ID or target, with `%` and `_` escaped). The screen shows the id as `AUD-000123`. The actor name, and the role and employee ID of rows from before the v2 migration, come from a join to `users`.

```sql
-- (dynamic) the filters are optional AND conditions and the limit is an integer between 1 and 200, shown here as 50
SELECT a.id, a.action, a.username, a.detail, a.created_at, a.actor_role, a.employee_id, a.action_type, a.target_entity,
       u.full_name AS actor_name, u.role AS user_role, u.employee_id AS user_employee_id
  FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 50
```

Index `ix_audit_log_created` is on `created_at`. Entries hold patient codes and room and bed numbers, never patient names, and a government ID only as its last 4 characters.

Audit action types: `LOGIN`, `LOGOUT`, `REGISTER_STAFF`, `APPROVE_STAFF`, `REJECT_STAFF`, `ADMIT_PATIENT`, `ASSIGN_ROOM`, `MOVE_PATIENT`, `DISCHARGE`, `ROOM_ADD`, `ROOM_MAINTENANCE`, `ROOM_UPDATE`, `ROOM_REMOVE`, `LOAD_SAMPLE`, `RESET_DEMO`. Each is written in the transaction of the change it records, so a refused action leaves no row. Failed sign-ins are not logged (see 4.2). Load Simulated Data writes one `LOAD_SAMPLE` row, not one per sample patient.

## 9. Demo mode operations

Both are refused with 403 unless `OCCUAID_ENV=demo`, so a production database cannot be filled or wiped from the API.

### 9.1 Load Simulated Data: `POST /api/demo/load-sample` (any role)

Allowed only when `patients` is empty (409 otherwise). It adds 19 sample patients by calling the real register, assign, move and discharge functions inside one outer transaction (nested calls join it), with the clock set in the past. Because it uses the real rule functions, every seeded placement obeys the placement policy and the constraints above. A story that needs a room that was removed, renamed or put under maintenance is skipped as a whole.

```sql
SELECT COUNT(*) FROM patients

-- which user stands in as admitting staff and as nurse
SELECT id, username FROM users WHERE role = ? ORDER BY is_active DESC, id LIMIT 1

-- can the story be placed? looks the room and bed up by number
SELECT id FROM rooms WHERE room_number = ? AND is_active = 1 AND is_maintenance = 0

SELECT id FROM beds WHERE room_id = ? AND bed_number = ?

-- (dynamic) demo_counts(): runs for placements, admissions and patients
SELECT COUNT(*) FROM patients
```

Then, for each story, the statements of sections 6.1, 6.2, 7.1, 7.2 and 7.3. At the end one audit row is written with action `load_sample_data`. Tables written: `patients`, `admissions`, `placements` (create, and update for stories that assign, move or discharge) and `audit_log`. Rooms, beds, users and maintenance flags are not touched.

### 9.2 Reset Demo Data: `POST /api/admin/reset-demo` (Administrative Officer)

Hard delete, in one transaction, children first so the foreign keys hold: placements, then admissions, then patients.

```sql
-- (dynamic) demo_counts(): the three counts are written into the audit detail
SELECT COUNT(*) FROM placements

-- (dynamic) the code runs "DELETE FROM $table" for these three tables, in this order
DELETE FROM placements

-- (dynamic)
DELETE FROM admissions

-- (dynamic)
DELETE FROM patients

INSERT INTO audit_log (action, user_id, username, detail, created_at, actor_role, employee_id, action_type, target_entity)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
```

The audit action is `reset_demo_data` (`action_type` `RESET_DEMO`). Kept: `beds`, `rooms`, `room_types`, `users`, `sessions`, `login_attempts` and `audit_log`. The delete order is forced by `fk_placements_admission` and `fk_admissions_patient`: a parent cannot go before its children.

## 10. First run: seeding and migrations (System)

`occuaid_bootstrap()` runs on the first request of a new connection. The schema is applied from the `.sql` file when the tables are missing. Seeding runs only when `users` or `room_types` is empty. On MySQL, accounts are seeded only when `OCCUAID_SEED_PASSWORD` or `OCCUAID_SEED_ACCOUNTS=1` is set. The seed creates 3 accounts, 9 room types, 32 rooms and 68 beds, and never any patient.

```sql
INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at, employee_id, prc_license_no, prc_expiry_date, badge_rfid_uid, status)
                    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 'active')

INSERT INTO room_types (name, category, ward_kind, default_beds, default_amenities, is_isolation_unit)
                    VALUES (?, ?, ?, ?, ?, ?)

INSERT INTO rooms (room_number, room_type_id, bed_capacity, amenities, is_maintenance, is_active, created_at)
                        VALUES (?, ?, ?, ?, 0, 1, ?)

INSERT INTO beds (room_id, bed_number) VALUES (?, ?)
```

Older databases are migrated in place without deleting rows. The v2 migration (`occuaid_migrate_staff_audit()`) adds the `users` columns `employee_id`, `prc_license_no`, `prc_expiry_date`, `gov_id_type`, `gov_id_number`, `badge_rfid_uid`, `two_factor_enabled` and `status`, and the `audit_log` columns `actor_role`, `employee_id`, `action_type` and `target_entity`; it moves the three seeded accounts to `@occuaid-hospital.ph` emails with employee IDs `EMP-2026-0001` to `0003` (usernames and passwords unchanged) and back-fills the new audit columns of old rows from the old `action` code. Other migrations: two renames (`UPDATE users SET full_name = 'Administrative Officer' ...` and the pediatric ward names in `room_types`), the `placements.is_contagious` and `is_critical` columns, the `audit_log` table, the indexes and the composite foreign key (see `database/ERD.md`, section 9).

## 11. What protects the data, in one list

| Rule | Where it is enforced |
|---|---|
| Only one open admission per patient | `uq_admissions_one_open` |
| Only one active patient per bed | `uq_placements_one_active_bed` |
| Only one open placement per admission | `uq_placements_one_open` |
| A placement's room is its bed's room | `fk_placements_bed_room` on `beds (id, room_id)` |
| A waiting row has no bed, any other row has a bed and a room | `ck_placements_target` |
| `discharged_at` is set exactly when the stay is discharged | `ck_admissions_discharge` |
| A room number is never reused, in any letter case | `uq_rooms_number_key` |
| A bed number is not repeated inside a room | `uq_beds_room_number` |
| Two staff cannot take one bed | `FOR UPDATE` (MySQL) or `BEGIN IMMEDIATE` (SQLite), plus the unique keys above |
| Two clerks cannot register one person twice at once | `GET_LOCK` on MySQL, `BEGIN IMMEDIATE` on SQLite, plus `uq_admissions_one_open` |
| Role limits | `require_role()` in `php/auth.php`, called by the dispatcher for each route |
| No SQL injection | every value is a bound `?` parameter. The few dynamic parts are integers or fixed words |
