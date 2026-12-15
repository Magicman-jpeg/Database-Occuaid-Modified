<?php
// Schema creation and first-run seed. Idempotent: the schema uses IF NOT
// EXISTS, and seeding runs only when room_types / users are empty.

function occuaid_apply_schema(PDO $db, string $driver): void
{
    $file = __DIR__ . '/../schema.' . ($driver === 'mysql' ? 'mysql' : 'sqlite') . '.sql';
    $sql = preg_replace('/^\s*--.*$/m', '', (string)file_get_contents($file));
    foreach (explode(';', $sql) as $stmt) {
        if (trim($stmt) !== '') $db->exec($stmt);
    }
}

function occuaid_bootstrap(PDO $db, string $driver): void
{
    try {
        $counts = $db->query('SELECT (SELECT COUNT(*) FROM users) AS u, (SELECT COUNT(*) FROM room_types) AS t')->fetch();
    } catch (PDOException $e) {
        occuaid_apply_schema($db, $driver);
        $counts = $db->query('SELECT (SELECT COUNT(*) FROM users) AS u, (SELECT COUNT(*) FROM room_types) AS t')->fetch();
    }
    occuaid_migrate($db, $driver);
    if ((int)$counts['u'] === 0) occuaid_seed_users($db, $driver);
    if ((int)$counts['t'] === 0) {
        try {
            occuaid_seed_rooms($db);
        } catch (PDOException $e) {
            // Another request seeded first (unique name violation). Nothing to do.
            if (!occuaid_is_duplicate($e)) throw $e;
        }
    }
}

/**
 * Idempotent in-place migrations for databases created by an earlier version. No data is removed.
 *  - placements.is_contagious / is_critical: the condition recorded at each placement (NULL for older rows).
 *  - The hospital_admin role label: full_name 'Hospital Administrator' becomes 'Administrative Officer'.
 *  - Room type names 'Girl Kid Ward' and 'Boy Kid Ward' become 'Female Pediatric Ward' and 'Male Pediatric Ward'.
 *    Only the name changes: ids, ward_kind keys, room numbers (GW-, BW-), beds, capacities, amenities,
 *    maintenance flags and placements are untouched. Skipped when the new name is already taken.
 *  - audit_log is created when missing (databases that predate it).
 *  - Staff registration and audit trail (v2), see occuaid_migrate_staff_audit(): users and audit_log gain columns,
 *    the three seeded accounts get employee IDs and @occuaid-hospital.ph emails, old audit rows are back-filled.
 *  - Index and constraint changes of the database-administration review, see occuaid_migrate_sqlite_schema()
 *    and occuaid_migrate_mysql_schema(). Never deletes or edits rows.
 * The same ALTER statements for MySQL are documented in README.md.
 */
function occuaid_migrate(PDO $db, string $driver): void
{
    if ($driver === 'mysql') {
        $cols = array_column($db->query("SELECT column_name AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'placements'")->fetchAll(), 'n');
        $cols = array_map('strtolower', $cols);
        $ddl = ['is_contagious' => 'TINYINT(1) NULL', 'is_critical' => 'TINYINT(1) NULL'];
    } else {
        $cols = array_map('strtolower', array_column($db->query('PRAGMA table_info(placements)')->fetchAll(), 'name'));
        $ddl = ['is_contagious' => 'INTEGER NULL CHECK (is_contagious IN (0, 1))', 'is_critical' => 'INTEGER NULL CHECK (is_critical IN (0, 1))'];
    }
    foreach ($ddl as $col => $def) {
        if (!in_array($col, $cols, true)) $db->exec("ALTER TABLE placements ADD COLUMN $col $def");
    }
    occuaid_ensure_audit_table($db, $driver);
    occuaid_migrate_staff_audit($db, $driver);
    if ($driver === 'mysql') occuaid_migrate_mysql_schema($db);
    else occuaid_migrate_sqlite_schema($db);
    if (q($db, "SELECT id FROM users WHERE role = 'hospital_admin' AND full_name = 'Hospital Administrator' LIMIT 1")->fetch()) {
        q($db, "UPDATE users SET full_name = 'Administrative Officer' WHERE role = 'hospital_admin' AND full_name = 'Hospital Administrator'");
    }
    foreach ([['Girl Kid Ward', 'Female Pediatric Ward', 'GIRL_KID'], ['Boy Kid Ward', 'Male Pediatric Ward', 'BOY_KID']] as [$old, $new, $kind]) {
        $hasOld = q($db, 'SELECT id FROM room_types WHERE name = ? AND ward_kind = ?', [$old, $kind])->fetch();
        if ($hasOld && !q($db, 'SELECT id FROM room_types WHERE name = ?', [$new])->fetch()) {
            q($db, 'UPDATE room_types SET name = ? WHERE name = ? AND ward_kind = ?', [$new, $old, $kind]);
        }
    }
}

/** The seeded demo accounts: username, email, name, role, employee id, PRC license, PRC expiry, badge UID. Passwords: occuaid_seed_passwords(). */
function occuaid_demo_accounts(): array
{
    return [
        ['admitting', 'admitting@occuaid-hospital.ph', 'Admitting Staff', 'admitting_staff', 'EMP-2026-0001', null, null, '04A3F21B01'],
        ['supervisor', 'supervisor@occuaid-hospital.ph', 'Supervisor Nurse', 'supervisor_nurse', 'EMP-2026-0002', '0087654', '2035-12-31', '04A3F21B02'],
        ['admin', 'admin@occuaid-hospital.ph', 'Administrative Officer', 'hospital_admin', 'EMP-2026-0003', null, null, '04A3F21B03'],
    ];
}

/**
 * Idempotent v2 migration (staff registration and audit trail). Nothing is deleted.
 *  users: employee_id (unique), prc_license_no, prc_expiry_date, gov_id_type, gov_id_number, badge_rfid_uid (unique when set),
 *    two_factor_enabled (a stored flag, no second factor is checked) and status ('active' | 'pending'; pending means is_active 0).
 *  audit_log: actor_role, employee_id, action_type, target_entity. The older action column stays.
 *  Data: the seeded accounts keep their usernames and passwords, move from @occuaid.local to @occuaid-hospital.ph, and
 *    get employee IDs EMP-2026-0001.. (the supervisor also a 7-digit PRC license with a future expiry) and a demo badge UID.
 *    Only rows that still have no employee ID are touched, and an email is changed only when the new one is free.
 *  Old audit rows get actor_role, employee_id and action_type from the account and the old action code.
 * MySQL: each ALTER is guarded by information_schema and a failure (for example no ALTER right) is logged and skipped.
 * Manual statements: README.md, "Existing MySQL databases".
 */
function occuaid_migrate_staff_audit(PDO $db, string $driver): void
{
    $mysql = $driver === 'mysql';
    $columns = function (string $table) use ($db, $mysql): array {
        $rows = $mysql
            ? $db->query("SELECT column_name AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = '$table'")->fetchAll()
            : $db->query("PRAGMA table_info($table)")->fetchAll();
        return array_map('strtolower', array_column($rows, 'name'));
    };
    $step = function (string $sql) use ($db): bool {
        try {
            $db->exec($sql);
            return true;
        } catch (PDOException $e) {
            // Another request may have added it first, or the database user cannot ALTER.
            if (stripos($e->getMessage(), 'duplicate') === false) error_log('Occuaid schema migration skipped (' . $sql . '): ' . $e->getMessage());
            return false;
        }
    };
    $users = $mysql ? [
        'employee_id' => 'VARCHAR(16) NULL', 'prc_license_no' => 'VARCHAR(7) NULL', 'prc_expiry_date' => 'DATE NULL',
        'gov_id_type' => 'VARCHAR(20) NULL', 'gov_id_number' => 'VARCHAR(20) NULL', 'badge_rfid_uid' => 'VARCHAR(40) NULL',
        'two_factor_enabled' => 'TINYINT(1) NOT NULL DEFAULT 0', 'status' => "VARCHAR(10) NOT NULL DEFAULT 'active'",
    ] : [
        'employee_id' => 'TEXT NULL', 'prc_license_no' => 'TEXT NULL', 'prc_expiry_date' => 'TEXT NULL',
        'gov_id_type' => 'TEXT NULL', 'gov_id_number' => 'TEXT NULL', 'badge_rfid_uid' => 'TEXT NULL',
        'two_factor_enabled' => 'INTEGER NOT NULL DEFAULT 0 CHECK (two_factor_enabled IN (0, 1))',
        'status' => "TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending'))",
    ];
    $audit = $mysql ? [
        'actor_role' => 'VARCHAR(30) NULL', 'employee_id' => 'VARCHAR(16) NULL', 'action_type' => 'VARCHAR(30) NULL', 'target_entity' => 'VARCHAR(80) NULL',
    ] : [
        'actor_role' => 'TEXT NULL', 'employee_id' => 'TEXT NULL', 'action_type' => 'TEXT NULL', 'target_entity' => 'TEXT NULL',
    ];
    $haveUsers = $columns('users');
    $added = false;
    foreach ($users as $col => $def) {
        if (!in_array($col, $haveUsers, true)) $added = $step("ALTER TABLE users ADD COLUMN $col $def") || $added;
    }
    $haveAudit = $columns('audit_log');
    foreach ($audit as $col => $def) {
        if (!in_array($col, $haveAudit, true)) $step("ALTER TABLE audit_log ADD COLUMN $col $def");
    }
    if ($mysql) {
        $has = [];
        foreach ($db->query("SELECT DISTINCT table_name AS t, index_name AS i FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'users'")->fetchAll() as $r) {
            $has[strtolower($r['i'])] = true;
        }
        if (empty($has['uq_users_employee_id'])) $step('ALTER TABLE users ADD UNIQUE KEY uq_users_employee_id (employee_id)');
        if (empty($has['uq_users_badge_rfid'])) $step('ALTER TABLE users ADD UNIQUE KEY uq_users_badge_rfid (badge_rfid_uid)');
        $checks = array_column($db->query("SELECT constraint_name AS n FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name = 'users' AND constraint_type = 'CHECK'")->fetchAll(), 'n');
        $checks = array_map('strtolower', $checks);
        if (!in_array('ck_users_2fa', $checks, true)) $step('ALTER TABLE users ADD CONSTRAINT ck_users_2fa CHECK (two_factor_enabled IN (0, 1))');
        if (!in_array('ck_users_status', $checks, true)) $step("ALTER TABLE users ADD CONSTRAINT ck_users_status CHECK (status IN ('active', 'pending'))");
    } else {
        $step('CREATE UNIQUE INDEX IF NOT EXISTS uq_users_employee_id ON users (employee_id)');
        $step('CREATE UNIQUE INDEX IF NOT EXISTS uq_users_badge_rfid ON users (badge_rfid_uid)');
    }
    // Skip the data steps when the columns could not be added (restricted database user): the old code paths keep working.
    if (array_diff(array_keys($users), $columns('users'))) return;

    foreach (occuaid_demo_accounts() as [$username, $email, , $role, $emp, $prc, $exp, $badge]) {
        $row = q($db, 'SELECT id, email, employee_id, badge_rfid_uid, prc_license_no FROM users WHERE username = ? AND role = ?', [$username, $role])->fetch();
        if (!$row) continue;
        if ($row['employee_id'] === null && !q($db, 'SELECT id FROM users WHERE employee_id = ?', [$emp])->fetch()) {
            q($db, 'UPDATE users SET employee_id = ? WHERE id = ? AND employee_id IS NULL', [$emp, $row['id']]);
        }
        $old = preg_replace('/@occuaid-hospital\.ph$/', '@occuaid.local', $email);
        if ($row['email'] === $old && !q($db, 'SELECT id FROM users WHERE email = ?', [$email])->fetch()) {
            q($db, 'UPDATE users SET email = ? WHERE id = ?', [$email, $row['id']]);
        }
        if ($prc !== null && $row['prc_license_no'] === null) {
            q($db, 'UPDATE users SET prc_license_no = ?, prc_expiry_date = ? WHERE id = ? AND prc_license_no IS NULL', [$prc, $exp, $row['id']]);
        }
        if ($row['badge_rfid_uid'] === null && !q($db, 'SELECT id FROM users WHERE badge_rfid_uid = ?', [$badge])->fetch()) {
            q($db, 'UPDATE users SET badge_rfid_uid = ? WHERE id = ? AND badge_rfid_uid IS NULL', [$badge, $row['id']]);
        }
    }
    if (q($db, 'SELECT id FROM audit_log WHERE action_type IS NULL LIMIT 1')->fetch()) {
        q($db, "UPDATE audit_log SET action_type = CASE action
                    WHEN 'room_added' THEN 'ROOM_ADD' WHEN 'room_status_changed' THEN 'ROOM_MAINTENANCE'
                    WHEN 'room_renamed' THEN 'ROOM_UPDATE' WHEN 'room_amenities_updated' THEN 'ROOM_UPDATE'
                    WHEN 'room_deleted' THEN 'ROOM_REMOVE' WHEN 'room_deactivated' THEN 'ROOM_REMOVE'
                    WHEN 'reset_demo_data' THEN 'RESET_DEMO' WHEN 'load_sample_data' THEN 'LOAD_SAMPLE'
                    ELSE UPPER(action) END
                 WHERE action_type IS NULL");
        q($db, 'UPDATE audit_log SET actor_role = (SELECT u.role FROM users u WHERE u.id = audit_log.user_id)
                 WHERE actor_role IS NULL AND user_id IS NOT NULL');
        q($db, 'UPDATE audit_log SET employee_id = (SELECT u.employee_id FROM users u WHERE u.id = audit_log.user_id)
                 WHERE employee_id IS NULL AND user_id IS NOT NULL');
    }
}

function occuaid_audit_table_exists(PDO $db, string $driver): bool
{
    $sql = $driver === 'mysql'
        ? 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?'
        : "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?";
    return (int)q($db, $sql, ['audit_log'])->fetchColumn() > 0;
}

/** Older databases may predate audit_log. Skipped when the table exists, so a restricted DB user without CREATE still works. */
function occuaid_ensure_audit_table(PDO $db, string $driver): void
{
    if (occuaid_audit_table_exists($db, $driver)) return;
    $db->exec($driver === 'mysql'
        ? 'CREATE TABLE IF NOT EXISTS audit_log (id INT UNSIGNED NOT NULL AUTO_INCREMENT, action VARCHAR(60) NOT NULL, user_id INT UNSIGNED NULL, username VARCHAR(60) NOT NULL, detail VARCHAR(255) NULL, created_at DATETIME NOT NULL, actor_role VARCHAR(30) NULL, employee_id VARCHAR(16) NULL, action_type VARCHAR(30) NULL, target_entity VARCHAR(80) NULL, PRIMARY KEY (id), KEY ix_audit_log_created (created_at), CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci'
        : 'CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, user_id INTEGER NULL REFERENCES users (id) ON DELETE SET NULL, username TEXT NOT NULL, detail TEXT NULL, created_at TEXT NOT NULL, actor_role TEXT NULL, employee_id TEXT NULL, action_type TEXT NULL, target_entity TEXT NULL)');
}

/**
 * SQLite. Indexes use IF NOT EXISTS. The old patients index is dropped. SQLite cannot add a foreign key to an
 * existing table without rebuilding it, so a database created before the composite key gets two named
 * triggers that enforce the same rule (ABORT on a placement whose room is not the bed's room). A database
 * created from the current schema already has the foreign key, and no trigger is added.
 * Rows that already violate the rule are left alone: the triggers only check new and changed placements.
 */
function occuaid_migrate_sqlite_schema(PDO $db): void
{
    // Read first: a no-op DDL statement on every request is avoidable.
    $have = array_column($db->query("SELECT name FROM sqlite_master WHERE type IN ('index', 'trigger')")->fetchAll(), 'name');
    if (in_array('ix_patients_lookup', $have, true)) $db->exec('DROP INDEX IF EXISTS ix_patients_lookup');
    foreach ([
        'ix_patients_identity ON patients (birth_date, last_name, first_name)',
        'ix_sessions_expires ON sessions (expires_at)',
        'ix_admissions_patient ON admissions (patient_id)',
        'ix_placements_bed ON placements (bed_id)',
        'ix_rooms_type ON rooms (room_type_id)',
        'ix_audit_log_created ON audit_log (created_at)',
    ] as $def) {
        if (!in_array(strtok($def, ' '), $have, true)) $db->exec('CREATE INDEX IF NOT EXISTS ' . $def);
    }
    foreach ($db->query('PRAGMA foreign_key_list(placements)')->fetchAll() as $fk) {
        if ($fk['table'] === 'beds' && $fk['to'] === 'room_id') return; // composite key present (either column of the pair)
    }
    if (in_array('trg_placements_bed_room_ins', $have, true) && in_array('trg_placements_bed_room_upd', $have, true)) return;
    $bad = 'NEW.bed_id IS NOT NULL AND NEW.room_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM beds WHERE id = NEW.bed_id AND room_id = NEW.room_id)';
    $msg = "RAISE(ABORT, 'placements.room_id must be the room of placements.bed_id')";
    $db->exec("CREATE TRIGGER IF NOT EXISTS trg_placements_bed_room_ins BEFORE INSERT ON placements WHEN $bad BEGIN SELECT $msg; END");
    $db->exec("CREATE TRIGGER IF NOT EXISTS trg_placements_bed_room_upd BEFORE UPDATE OF bed_id, room_id ON placements WHEN $bad BEGIN SELECT $msg; END");
}

/**
 * MySQL has no CREATE INDEX IF NOT EXISTS, so each change is guarded by information_schema. A failure (for
 * example a database user without ALTER) is logged and skipped, it never stops the application, and nothing
 * is deleted or changed in the data. The composite key is added only when the pre-check finds no mismatch.
 * Manual statements: README.md, "Existing MySQL databases". Not run in this repository's tests (no MySQL here).
 */
function occuaid_migrate_mysql_schema(PDO $db): void
{
    $has = [];
    foreach ($db->query("SELECT DISTINCT table_name AS t, index_name AS i FROM information_schema.statistics WHERE table_schema = DATABASE()")->fetchAll() as $r) {
        $has[strtolower($r['t'] . '.' . $r['i'])] = true;
    }
    $step = function (string $sql) use ($db) {
        try {
            $db->exec($sql);
        } catch (PDOException $e) {
            error_log('Occuaid schema migration skipped (' . $sql . '): ' . $e->getMessage());
            return false;
        }
        return true;
    };
    foreach ([
        ['patients', 'ix_patients_identity', 'ALTER TABLE patients ADD KEY ix_patients_identity (birth_date, last_name, first_name)'],
        ['sessions', 'ix_sessions_expires', 'ALTER TABLE sessions ADD KEY ix_sessions_expires (expires_at)'],
        ['admissions', 'ix_admissions_patient', 'ALTER TABLE admissions ADD KEY ix_admissions_patient (patient_id)'],
        ['placements', 'ix_placements_bed', 'ALTER TABLE placements ADD KEY ix_placements_bed (bed_id)'],
        ['audit_log', 'ix_audit_log_created', 'ALTER TABLE audit_log ADD KEY ix_audit_log_created (created_at)'],
    ] as [$table, $index, $sql]) {
        if (empty($has["$table.$index"])) $step($sql);
    }
    if (!empty($has['patients.ix_patients_lookup']) && !empty($has['patients.ix_patients_identity'])) {
        $step('ALTER TABLE patients DROP INDEX ix_patients_lookup');
    }
    $fk = (int)q($db, "SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name = 'placements' AND constraint_name = 'fk_placements_bed_room' AND constraint_type = 'FOREIGN KEY'")->fetchColumn();
    if ($fk === 0) {
        $mismatch = (int)q($db, 'SELECT COUNT(*) FROM placements p JOIN beds b ON b.id = p.bed_id WHERE p.room_id <> b.room_id')->fetchColumn();
        if ($mismatch > 0) {
            error_log("Occuaid: $mismatch placement(s) have a room that is not the bed's room. fk_placements_bed_room was not added. See README.md, Existing MySQL databases.");
        } else {
            if (empty($has['beds.uq_beds_id_room'])) $step('ALTER TABLE beds ADD UNIQUE KEY uq_beds_id_room (id, room_id)');
            $step('ALTER TABLE placements ADD CONSTRAINT fk_placements_bed_room FOREIGN KEY (bed_id, room_id) REFERENCES beds (id, room_id)');
        }
    }
}

/**
 * Passwords for the three seeded accounts, or null when seeding is not allowed.
 * SQLite (local development and tests) always seeds the documented defaults.
 * MySQL seeds only on explicit opt-in: OCCUAID_SEED_PASSWORD (one password for
 * all three) or OCCUAID_SEED_ACCOUNTS=1 (the documented defaults). Otherwise a
 * fresh production database never receives publicly known credentials.
 */
function occuaid_seed_passwords(string $driver): ?array
{
    $defaults = ['admitting' => 'Admitting2025!', 'supervisor' => 'Supervisor2025!', 'admin' => 'Admin2025!'];
    $override = occuaid_env('OCCUAID_SEED_PASSWORD');
    if ($override !== null) {
        if (strlen($override) < 8) throw new RuntimeException('OCCUAID_SEED_PASSWORD must be at least 8 characters.');
        return array_fill_keys(array_keys($defaults), $override);
    }
    if ($driver !== 'mysql' || occuaid_env('OCCUAID_SEED_ACCOUNTS') === '1') return $defaults;
    return null;
}

/** Test accounts. Hashes are computed at install time. See occuaid_seed_passwords(). */
function occuaid_seed_users(PDO $db, string $driver): void
{
    $passwords = occuaid_seed_passwords($driver);
    if ($passwords === null) {
        error_log('Occuaid: no users seeded. Set OCCUAID_SEED_PASSWORD or OCCUAID_SEED_ACCOUNTS=1 to create the three accounts.');
        return;
    }
    $now = occuaid_now();
    foreach (occuaid_demo_accounts() as [$username, $email, $name, $role, $emp, $prc, $exp, $badge]) {
        try {
            q($db, "INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at, employee_id, prc_license_no, prc_expiry_date, badge_rfid_uid, status)
                    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 'active')",
                [$username, $email, password_hash($passwords[$username], PASSWORD_DEFAULT), $name, $role, $now, $emp, $prc, $exp, $badge]);
        } catch (PDOException $e) {
            if (!occuaid_is_duplicate($e)) throw $e;
        }
    }
}

/** 9 room types, 32 rooms, 68 beds. */
function occuaid_seed_rooms(PDO $db): void
{
    $icu = 'Medical equipment and essential facilities';
    $private = 'Television, couch, private comfort room';
    $ward = 'Chairs, common comfort room';
    $semi = 'Couch, common comfort room';
    // name, category, ward_kind, beds, amenities, isolation, room prefix, first number, room count
    $types = [
        ['ICU Single', 'ICU', null, 1, $icu, 0, 'ICU-S', 1, 3],
        ['ICU Three-Bed', 'ICU', null, 3, $icu, 0, 'ICU-T', 1, 3],
        ['Isolation', 'ISOLATION', null, 1, $private, 1, 'ISO-', 1, 2],
        ['Private', 'PRIVATE', null, 1, $private, 0, 'PVT-', 101, 10],
        ['Male Ward', 'WARD', 'MALE', 4, $ward, 0, 'MW-', 1, 2],
        ['Female Ward', 'WARD', 'FEMALE', 4, $ward, 0, 'FW-', 1, 2],
        ['Female Pediatric Ward', 'WARD', 'GIRL_KID', 4, $ward, 0, 'GW-', 1, 2],
        ['Male Pediatric Ward', 'WARD', 'BOY_KID', 4, $ward, 0, 'BW-', 1, 2],
        ['Semi-Private', 'SEMI_PRIVATE', null, 2, $semi, 0, 'SP-', 1, 6],
    ];
    $now = occuaid_now();
    occuaid_tx($db, function () use ($db, $types, $now) {
        foreach ($types as [$name, $cat, $kind, $beds, $amen, $iso, $prefix, $first, $count]) {
            q($db, 'INSERT INTO room_types (name, category, ward_kind, default_beds, default_amenities, is_isolation_unit)
                    VALUES (?, ?, ?, ?, ?, ?)', [$name, $cat, $kind, $beds, $amen, $iso]);
            $typeId = (int)$db->lastInsertId();
            for ($i = 0; $i < $count; $i++) {
                q($db, 'INSERT INTO rooms (room_number, room_type_id, bed_capacity, amenities, is_maintenance, is_active, created_at)
                        VALUES (?, ?, ?, ?, 0, 1, ?)', [$prefix . ($first + $i), $typeId, $beds, $amen, $now]);
                $roomId = (int)$db->lastInsertId();
                for ($b = 1; $b <= $beds; $b++) {
                    q($db, 'INSERT INTO beds (room_id, bed_number) VALUES (?, ?)', [$roomId, $b]);
                }
            }
        }
    });
}
