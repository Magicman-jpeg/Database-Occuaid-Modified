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
    $accounts = [
        ['admitting', 'admitting@occuaid.local', 'Admitting Staff', 'admitting_staff'],
        ['supervisor', 'supervisor@occuaid.local', 'Supervisor Nurse', 'supervisor_nurse'],
        ['admin', 'admin@occuaid.local', 'Administrative Officer', 'hospital_admin'],
    ];
    $now = occuaid_now();
    foreach ($accounts as [$username, $email, $name, $role]) {
        try {
            q($db, 'INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at)
                    VALUES (?, ?, ?, ?, ?, 1, ?)',
                [$username, $email, password_hash($passwords[$username], PASSWORD_DEFAULT), $name, $role, $now]);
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
