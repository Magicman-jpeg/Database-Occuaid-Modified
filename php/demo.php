<?php
// Demo environment support.
// Reset Demo Data (admin only) is allowed only when OCCUAID_ENV=demo, so a production database can
// never be wiped from the UI or the API. It clears patients, admissions and placements, keeps rooms,
// room types, capacities, amenities, users, sessions and the audit log, and writes the audit entry in
// the same transaction.
// Demo dataset: when OCCUAID_ENV=demo AND OCCUAID_SEED_DEMO=1 (both required), an empty database is
// populated on first boot with the sample population, and Reset Demo Data restores it (maintenance
// flags included) instead of leaving the hospital empty. The dataset mirrors docs/store.js
// (DEMO_PATIENTS) and is built through the real rule functions with an injected clock, so every
// seeded placement obeys the allocation policy. Without both variables nothing is ever seeded.

function demo_env_is_demo(): bool
{
    return strtolower(trim((string)occuaid_env('OCCUAID_ENV'))) === 'demo';
}

/** True only when both OCCUAID_ENV=demo and OCCUAID_SEED_DEMO=1 are set. */
function demo_seed_enabled(): bool
{
    return demo_env_is_demo() && trim((string)occuaid_env('OCCUAID_SEED_DEMO')) === '1';
}

// Rooms kept empty and flagged Under Maintenance in the demo dataset.
const DEMO_MAINTENANCE = ['PVT-109', 'SP-6'];

// Room number prefix to room type name, used to re-create a seeded room an administrator removed.
const DEMO_ROOM_TYPES = [
    'ICU-S' => 'ICU Single', 'ICU-T' => 'ICU Three-Bed', 'ISO-' => 'Isolation', 'PVT-' => 'Private',
    'MW-' => 'Male Ward', 'FW-' => 'Female Ward', 'GW-' => 'Girl Kid Ward', 'BW-' => 'Boy Kid Ward', 'SP-' => 'Semi-Private',
];

/**
 * first, last, sex, age in years, extra days past the birthday, contact, flags, then the story as
 * [days ago, hours, action, room, bed] steps. Actions: register, assign, move, discharge;
 * register with 'again' is a readmission. Identical to DEMO_PATIENTS in docs/store.js.
 */
function demo_patients(): array
{
    return [
        // Active (10)
        ['Ramon', 'Dela Cruz', 'M', 66, 40, '09171230001', ['critical' => 1], [[4, 3, 'register'], [4, 2, 'assign', 'ICU-S1', 1]]],
        ['Lourdes', 'Santos', 'F', 75, 200, '09171230002', ['critical' => 1], [[5, 5, 'register'], [5, 4, 'assign', 'ICU-T1', 1]]],
        ['Eduardo', 'Bautista', 'M', 53, 120, '09171230003', ['critical' => 1], [[2, 6, 'register'], [2, 5, 'assign', 'ICU-T1', 2]]],
        ['Marites', 'Villanueva', 'F', 34, 75, '09171230004', ['contagious' => 1], [[3, 8, 'register'], [3, 7, 'assign', 'ISO-1', 1]]],
        ['Jose', 'Mendoza', 'M', 40, 15, '09171230005', [], [[3, 9, 'register'], [3, 8, 'assign', 'PVT-101', 1], [1, 6, 'move', 'MW-1', 1]]],
        ['Carlo', 'Aquino', 'M', 28, 160, '09171230006', [], [[2, 4, 'register'], [2, 3, 'assign', 'MW-1', 2]]],
        ['Angelica', 'Reyes', 'F', 45, 90, '09171230007', [], [[1, 9, 'register'], [1, 8, 'assign', 'FW-1', 1]]],
        ['Mika', 'Dizon', 'F', 8, 30, '09171230008', [], [[2, 10, 'register'], [2, 9, 'assign', 'GW-1', 1]]],
        ['Paolo', 'Garcia', 'M', 59, 250, '09171230009', [], [[6, 2, 'register'], [6, 1, 'assign', 'PVT-102', 1]]],
        ['Teresita', 'Cruz', 'F', 87, 20, '09171230010', [], [[4, 6, 'register'], [4, 5, 'assign', 'SP-1', 1]]],
        // Awaiting placement (4); Nestor is a readmission, his first stay is below
        ['Nestor', 'Pascual', 'M', 50, 60, '09171230011', [], [
            [6, 2, 'register'], [6, 1, 'assign', 'PVT-103', 1], [5, 4, 'move', 'SP-3', 1], [3, 5, 'discharge'],
            [0, 5, 'register', 'again'],
        ]],
        ['Rosario', 'Navarro', 'F', 24, 140, '09171230012', [], [[0, 3, 'register']]],
        ['Joshua', 'Lim', 'M', 10, 100, '09171230013', [], [[1, 2, 'register']]],
        ['Gloria', 'Ramos', 'F', 63, 10, '09171230014', ['critical' => 1], [[0, 1, 'register']]],
        // Discharged history (5)
        ['Felicidad', 'Ocampo', 'F', 71, 180, '09171230015', [], [[6, 6, 'register'], [6, 5, 'assign', 'FW-2', 1], [2, 4, 'discharge']]],
        ['Antonio', 'Salazar', 'M', 37, 50, '09171230016', ['contagious' => 1], [[5, 9, 'register'], [5, 8, 'assign', 'ISO-2', 1], [1, 11, 'discharge']]],
        ['Rhea', 'Castillo', 'F', 58, 220, '09171230017', ['critical' => 1], [[6, 10, 'register'], [6, 9, 'assign', 'ICU-S2', 1], [4, 6, 'discharge']]],
        ['Miguel', 'Fernandez', 'M', 31, 110, '09171230018', [], [[5, 3, 'register'], [5, 2, 'assign', 'PVT-104', 1], [4, 3, 'move', 'MW-2', 1], [3, 2, 'discharge']]],
        ['Liza', 'Soriano', 'F', 6, 45, '09171230019', [], [[4, 8, 'register'], [4, 7, 'assign', 'GW-2', 1], [2, 9, 'discharge']]],
    ];
}

/** Birth date giving exactly $years of age today, $extraDays after the last birthday. */
function demo_birth(int $years, int $extraDays): string
{
    $today = new DateTimeImmutable('today', new DateTimeZone('Asia/Manila'));
    return $today->modify("-$years years")->modify("-$extraDays days")->format('Y-m-d');
}

/** The seeded room, re-created or reactivated if an administrator removed it since the last reset. */
function demo_room(PDO $db, string $key): array
{
    $room = q($db, 'SELECT id, room_number FROM rooms WHERE room_number = ?', [$key])->fetch();
    if (!$room) {
        foreach (DEMO_ROOM_TYPES as $prefix => $typeName) {
            if (strpos($key, $prefix) !== 0) continue;
            $type = q($db, 'SELECT id, default_beds, default_amenities FROM room_types WHERE name = ?', [$typeName])->fetch();
            q($db, 'INSERT INTO rooms (room_number, room_type_id, bed_capacity, amenities, is_maintenance, is_active, created_at) VALUES (?, ?, ?, ?, 0, 1, ?)',
                [$key, $type['id'], $type['default_beds'], $type['default_amenities'], occuaid_now()]);
            $roomId = (int)$db->lastInsertId();
            for ($b = 1; $b <= (int)$type['default_beds']; $b++) q($db, 'INSERT INTO beds (room_id, bed_number) VALUES (?, ?)', [$roomId, $b]);
            $room = ['id' => $roomId, 'room_number' => $key];
            break;
        }
        if (!$room) throw new RuntimeException("Unknown demo room $key.");
    }
    q($db, 'UPDATE rooms SET is_active = 1 WHERE id = ?', [$room['id']]);
    return ['id' => (int)$room['id']];
}

function demo_user_by_role(PDO $db, string $role, array $fallback): array
{
    $u = q($db, 'SELECT id, username FROM users WHERE role = ? ORDER BY is_active DESC, id LIMIT 1', [$role])->fetch();
    return $u ? ['id' => (int)$u['id'], 'username' => $u['username']] : $fallback;
}

/**
 * Rebuild the sample population through the real rule functions, clock set in the past. Patients,
 * admissions and placements must already be empty. Maintenance flags return to the seeded ones.
 * Runs inside the caller's transaction (occuaid_tx joins an outer transaction). $fallbackUser
 * stands in when the admitting or nurse account does not exist.
 */
function demo_seed_data(PDO $db, array $fallbackUser): void
{
    $admitting = demo_user_by_role($db, ROLE_ADMITTING, $fallbackUser);
    $nurse = demo_user_by_role($db, ROLE_NURSE, $fallbackUser);
    q($db, 'UPDATE rooms SET is_maintenance = 0'); // maintenance would block seeded placements; flags are applied last
    $base = new DateTimeImmutable('now', new DateTimeZone('Asia/Manila'));
    try {
        foreach (demo_patients() as [$first, $last, $sex, $age, $extraDays, $contact, $flags, $steps]) {
            $body = [
                'first_name' => $first, 'last_name' => $last, 'sex' => $sex, 'birth_date' => demo_birth($age, $extraDays),
                'contact_number' => $contact, 'is_contagious' => !empty($flags['contagious']), 'is_critical' => !empty($flags['critical']),
            ];
            $admissionId = null;
            foreach ($steps as $step) {
                [$days, $hours, $action] = $step;
                $room = $step[3] ?? null;
                $seconds = ($days * 24 + $hours) * 3600 - 17 * 60;
                occuaid_clock_override(true, $base->modify('-' . $seconds . ' seconds'));
                if ($action === 'register') {
                    $admissionId = patients_register($db, $admitting, $room === 'again' ? $body + ['confirm_duplicate' => true] : $body)['admission_id'];
                } elseif ($action === 'discharge') {
                    admissions_discharge($db, $admissionId);
                } else {
                    $roomId = demo_room($db, $room)['id'];
                    $bedId = (int)q($db, 'SELECT id FROM beds WHERE room_id = ? AND bed_number = ?', [$roomId, $step[4]])->fetchColumn();
                    $target = ['room_id' => $roomId, 'bed_id' => $bedId];
                    if ($action === 'assign') admissions_assign($db, $nurse, $admissionId, $target);
                    else admissions_move($db, $nurse, $admissionId, $target);
                }
            }
        }
    } finally {
        occuaid_clock_override(true, null);
    }
    foreach (DEMO_MAINTENANCE as $key) {
        q($db, 'UPDATE rooms SET is_maintenance = 1 WHERE id = ?', [demo_room($db, $key)['id']]);
    }
}

function demo_counts(PDO $db): array
{
    $o = [];
    foreach (['placements', 'admissions', 'patients'] as $table) $o[$table] = (int)q($db, "SELECT COUNT(*) FROM $table")->fetchColumn();
    return $o;
}

/** First-boot seed: only with both opt-in variables, an empty patients table and the three accounts present. */
function demo_seed_if_empty(PDO $db): void
{
    if (!demo_seed_enabled()) return;
    $users = q($db, 'SELECT COUNT(*) FROM users WHERE role IN (?, ?)', [ROLE_ADMITTING, ROLE_NURSE])->fetchColumn();
    if ((int)$users < 2) return;
    $fallback = demo_user_by_role($db, ROLE_ADMIN, ['id' => 0, 'username' => 'system']);
    occuaid_tx($db, function () use ($db, $fallback) {
        if ((int)q($db, 'SELECT COUNT(*) FROM patients')->fetchColumn() > 0) return;
        demo_seed_data($db, $fallback);
    });
}

function demo_audit_table_exists(PDO $db, string $driver): bool
{
    $sql = $driver === 'mysql'
        ? 'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?'
        : "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?";
    return (int)q($db, $sql, ['audit_log'])->fetchColumn() > 0;
}

function demo_reset(PDO $db, array $user): array
{
    if (!demo_env_is_demo()) {
        throw new HttpError(403, 'Reset is disabled: this server is not a demo environment (OCCUAID_ENV is not "demo").');
    }
    // Older databases may predate audit_log. DDL cannot be part of the transaction on MySQL.
    // Skipped when the table exists, so a restricted DB user without CREATE still works.
    $driver = occuaid_driver();
    if (!demo_audit_table_exists($db, $driver)) $db->exec($driver === 'mysql'
        ? 'CREATE TABLE IF NOT EXISTS audit_log (id INT UNSIGNED NOT NULL AUTO_INCREMENT, action VARCHAR(60) NOT NULL, user_id INT UNSIGNED NULL, username VARCHAR(60) NOT NULL, detail VARCHAR(255) NULL, created_at DATETIME NOT NULL, PRIMARY KEY (id), KEY ix_audit_log_created (created_at), CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci'
        : 'CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, user_id INTEGER NULL REFERENCES users (id) ON DELETE SET NULL, username TEXT NOT NULL, detail TEXT NULL, created_at TEXT NOT NULL)');

    return occuaid_tx($db, function () use ($db, $user) {
        $counts = demo_counts($db);
        foreach (['placements', 'admissions', 'patients'] as $table) q($db, "DELETE FROM $table");
        $restored = null;
        $detail = sprintf('Cleared %d patients, %d admissions, %d placements.', $counts['patients'], $counts['admissions'], $counts['placements']);
        if (demo_seed_enabled()) {
            demo_seed_data($db, $user);
            $restored = demo_counts($db);
            $detail .= sprintf(' Restored the sample dataset: %d patients, %d admissions, %d placements.', $restored['patients'], $restored['admissions'], $restored['placements']);
        }
        $at = occuaid_now();
        q($db, 'INSERT INTO audit_log (action, user_id, username, detail, created_at) VALUES (?, ?, ?, ?, ?)',
            ['reset_demo_data', $user['id'], $user['username'], $detail, $at]);
        $out = ['ok' => true, 'cleared' => $counts, 'reset_at' => $at, 'reset_by' => $user['username']];
        if ($restored !== null) $out['restored'] = $restored;
        return $out;
    });
}
