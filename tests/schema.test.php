<?php
// Schema checks on throwaway SQLite databases: the new indexes, the retired index, and the rule that a
// placement's room must be its bed's room, enforced by the database itself. Run on a fresh database
// (real composite foreign key) and on a database created from the pre-review schema (migration triggers).
// Usage: php tests/schema.test.php
require __DIR__ . '/../php/db.php';
require_once __DIR__ . '/../php/bootstrap.php';

$failed = 0;
function ok(string $name, bool $cond, string $detail = ''): void
{
    global $failed;
    echo ($cond ? 'PASS' : 'FAIL') . "  $name" . ($cond ? '' : "  $detail") . "\n";
    if (!$cond) $failed++;
}
function open_db(): PDO
{
    $file = tempnam(sys_get_temp_dir(), 'occuaid-schema-');
    $db = new PDO('sqlite:' . $file, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    $db->exec('PRAGMA foreign_keys = ON');
    return $db;
}
function names(PDO $db, string $table): array
{
    return array_column($db->query("PRAGMA index_list($table)")->fetchAll(), 'name');
}
function rejects(PDO $db, string $sql, array $params = []): bool
{
    try {
        q($db, $sql, $params);
        return false;
    } catch (PDOException $e) {
        return true;
    }
}

$NEW = ['sessions' => 'ix_sessions_expires', 'patients' => 'ix_patients_identity', 'admissions' => 'ix_admissions_patient',
    'placements' => 'ix_placements_bed', 'rooms' => 'ix_rooms_type', 'audit_log' => 'ix_audit_log_created'];

function placement_checks(PDO $db, string $label): void
{
    $now = '2025-01-01 00:00:00';
    $user = (int)q($db, "SELECT id FROM users WHERE username = 'admin'")->fetchColumn();
    // Two rooms, a bed in each.
    $beds = q($db, "SELECT b.id, b.room_id FROM beds b JOIN rooms r ON r.id = b.room_id WHERE r.room_number IN ('PVT-101', 'PVT-102') ORDER BY r.room_number")->fetchAll();
    [$bedA, $bedB] = [$beds[0], $beds[1]];
    $mkAdmission = function (string $first) use ($db, $now, $user): int {
        q($db, "INSERT INTO patients (first_name, last_name, birth_date, sex, contact_number, created_at) VALUES (?, 'T', '1990-01-01', 'M', '09123456789', ?)", [$first, $now]);
        $pid = (int)$db->lastInsertId();
        q($db, "INSERT INTO admissions (patient_id, admitted_at, status, created_by) VALUES (?, ?, 'ADMITTED', ?)", [$pid, $now, $user]);
        return (int)$db->lastInsertId();
    };
    $ins = "INSERT INTO placements (admission_id, bed_id, room_id, status, placed_at, created_by) VALUES (?, ?, ?, 'ACTIVE', ?, ?)";
    $a1 = $mkAdmission('One');
    ok("$label: a placement with a bed from another room is rejected on INSERT", rejects($db, $ins, [$a1, $bedA['id'], $bedB['room_id'], $now, $user]));
    ok("$label: nothing was inserted by the rejected statement", (int)q($db, 'SELECT COUNT(*) FROM placements')->fetchColumn() === 0);
    ok("$label: a placement whose room is the bed's room is accepted", !rejects($db, $ins, [$a1, $bedA['id'], $bedA['room_id'], $now, $user]));
    $pid = (int)$db->lastInsertId();
    ok("$label: moving the placement to another room's bed id alone is rejected on UPDATE", rejects($db, 'UPDATE placements SET bed_id = ? WHERE id = ?', [$bedB['id'], $pid]));
    ok("$label: changing only room_id to another room is rejected on UPDATE", rejects($db, 'UPDATE placements SET room_id = ? WHERE id = ?', [$bedB['room_id'], $pid]));
    ok("$label: changing bed and room together to a matching pair is accepted", !rejects($db, 'UPDATE placements SET bed_id = ?, room_id = ? WHERE id = ?', [$bedB['id'], $bedB['room_id'], $pid]));
    ok("$label: status-only updates (discharge) still work", !rejects($db, "UPDATE placements SET status = 'DISCHARGED', ended_at = ? WHERE id = ?", [$now, $pid]));
    $a2 = $mkAdmission('Two');
    ok("$label: an AWAITING_PLACEMENT row with NULL bed and room is accepted", !rejects($db,
        "INSERT INTO placements (admission_id, status, placed_at, created_by) VALUES (?, 'AWAITING_PLACEMENT', ?, ?)", [$a2, $now, $user]));
    ok("$label: assigning that row to a matching bed and room is accepted", !rejects($db,
        "UPDATE placements SET bed_id = ?, room_id = ?, status = 'ACTIVE' WHERE admission_id = ? AND status = 'AWAITING_PLACEMENT'", [$bedA['id'], $bedA['room_id'], $a2]));
}

// ---- fresh database
$db = open_db();
occuaid_apply_schema($db, 'sqlite');
occuaid_bootstrap($db, 'sqlite');
foreach ($NEW as $table => $index) ok("fresh: $index exists on $table", in_array($index, names($db, $table), true));
ok('fresh: the retired ix_patients_lookup does not exist', !in_array('ix_patients_lookup', names($db, 'patients'), true));
ok('fresh: ix_patients_identity covers birth_date, last_name, first_name in that order',
    array_column($db->query('PRAGMA index_info(ix_patients_identity)')->fetchAll(), 'name') === ['birth_date', 'last_name', 'first_name']);
$plan = implode(' ', array_column($db->query("EXPLAIN QUERY PLAN SELECT * FROM patients WHERE birth_date = '1990-01-01' ORDER BY id")->fetchAll(), 'detail'));
ok('fresh: the duplicate check query uses ix_patients_identity', strpos($plan, 'ix_patients_identity') !== false, $plan);
$uq = false;
foreach ($db->query('PRAGMA index_list(beds)')->fetchAll() as $ix) {
    if ((int)$ix['unique'] === 1 && array_column($db->query('PRAGMA index_info(' . $ix['name'] . ')')->fetchAll(), 'name') === ['id', 'room_id']) $uq = true;
}
ok('fresh: beds has a unique key on (id, room_id), the parent key of the composite foreign key', $uq);
$hasFk = false;
foreach ($db->query('PRAGMA foreign_key_list(placements)')->fetchAll() as $fk) if ($fk['table'] === 'beds' && $fk['to'] === 'room_id') $hasFk = true;
ok('fresh: the composite foreign key (bed_id, room_id) is part of placements', $hasFk);
ok('fresh: no migration trigger is needed or created', (int)$db->query("SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger'")->fetchColumn() === 0);
placement_checks($db, 'fresh');

// ---- database created by the pre-review schema, with data
$old = open_db();
$sql = preg_replace('/^\s*--.*$/m', '', (string)file_get_contents(__DIR__ . '/fixtures/schema.sqlite.before-dba-review.sql'));
foreach (explode(';', $sql) as $stmt) if (trim($stmt) !== '') $old->exec($stmt);
ok('old: the pre-review schema has ix_patients_lookup', in_array('ix_patients_lookup', names($old, 'patients'), true));
ok('old: and lacks the new indexes', !in_array('ix_placements_bed', names($old, 'placements'), true) && !in_array('ix_sessions_expires', names($old, 'sessions'), true));
// Pre-existing data, including one placement that already breaks the rule: migration must leave every row alone.
$now = '2024-01-01 00:00:00';
$old->exec("INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at) VALUES ('legacy', 'l@x.local', 'x', 'Legacy', 'hospital_admin', 1, '$now')");
$old->exec("INSERT INTO room_types (name, category, default_beds, default_amenities) VALUES ('Old Type', 'PRIVATE', 1, 'TV')");
$old->exec("INSERT INTO rooms (room_number, room_type_id, bed_capacity, amenities, created_at) VALUES ('X-1', 1, 1, 'TV', '$now'), ('X-2', 1, 1, 'TV', '$now')");
$old->exec('INSERT INTO beds (room_id, bed_number) VALUES (1, 1), (2, 1)');
$old->exec("INSERT INTO patients (first_name, last_name, birth_date, sex, contact_number, created_at) VALUES ('Old', 'Row', '1980-01-01', 'F', '09123456789', '$now')");
$old->exec("INSERT INTO admissions (patient_id, admitted_at, status, created_by) VALUES (1, '$now', 'ADMITTED', 1)");
$old->exec("INSERT INTO placements (admission_id, bed_id, room_id, status, placed_at, created_by) VALUES (1, 1, 2, 'ACTIVE', '$now', 1)");
$before = [(int)$old->query('SELECT COUNT(*) FROM placements')->fetchColumn(), (int)$old->query('SELECT COUNT(*) FROM patients')->fetchColumn(), (string)$old->query('SELECT room_id FROM placements')->fetchColumn()];
occuaid_bootstrap($old, 'sqlite');
occuaid_bootstrap($old, 'sqlite'); // idempotent
foreach ($NEW as $table => $index) ok("old, migrated: $index exists on $table", in_array($index, names($old, $table), true));
ok('old, migrated: ix_patients_lookup is gone', !in_array('ix_patients_lookup', names($old, 'patients'), true));
ok('old, migrated: the unique index of the pre-review schema is untouched', in_array('uq_placements_one_active_bed', names($old, 'placements'), true));
$trg = array_column($old->query("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")->fetchAll(), 'name');
ok('old, migrated: the two named triggers exist, once each', $trg === ['trg_placements_bed_room_ins', 'trg_placements_bed_room_upd'], json_encode($trg));
ok('old, migrated: existing rows are unchanged', $before === [(int)$old->query('SELECT COUNT(*) FROM placements')->fetchColumn(), (int)$old->query('SELECT COUNT(*) FROM patients')->fetchColumn(), (string)$old->query('SELECT room_id FROM placements')->fetchColumn()]);
ok('old, migrated: the existing room type is kept and nothing was seeded over it', (int)$old->query('SELECT COUNT(*) FROM room_types')->fetchColumn() === 1);
ok('old, migrated: a discharge of the pre-existing mismatched row still works (status-only update)',
    !rejects($old, "UPDATE placements SET status = 'DISCHARGED', ended_at = '2024-01-02 00:00:00' WHERE id = 1"));
// Placement checks need PVT-101 and PVT-102, which only exist when seeding ran. Add them to the old database by hand.
$old->exec("INSERT INTO rooms (room_number, room_type_id, bed_capacity, amenities, created_at) VALUES ('PVT-101', 1, 1, 'TV', '$now'), ('PVT-102', 1, 1, 'TV', '$now')");
$rid = (int)$old->query("SELECT id FROM rooms WHERE room_number = 'PVT-101'")->fetchColumn();
$old->exec("INSERT INTO beds (room_id, bed_number) VALUES ($rid, 1), ($rid + 1, 1)");
$admin = (int)$old->query("SELECT id FROM users WHERE username = 'legacy'")->fetchColumn();
$old->exec("UPDATE users SET username = 'admin' WHERE id = $admin");
$old->exec('DELETE FROM placements');
placement_checks($old, 'old, migrated');

echo $failed === 0 ? "\nAll schema checks passed\n" : "\n$failed schema check(s) FAILED\n";
exit($failed === 0 ? 0 : 1);
