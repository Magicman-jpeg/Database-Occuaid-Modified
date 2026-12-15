<?php
// v2 migration (staff registration and audit trail) on throwaway SQLite databases: a fresh database, a database
// created from the schema of main before this change (with the three seeded accounts on @occuaid.local and old
// audit rows), and one from the older pre-review schema. Every case runs the bootstrap twice (idempotent).
// Usage: php tests/staff-migration.test.php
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
    $file = tempnam(sys_get_temp_dir(), 'occuaid-staff-');
    $db = new PDO('sqlite:' . $file, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    $db->exec('PRAGMA foreign_keys = ON');
    return $db;
}
function cols(PDO $db, string $table): array
{
    return array_column($db->query("PRAGMA table_info($table)")->fetchAll(), 'name');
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
function from_fixture(string $file): PDO
{
    $db = open_db();
    $sql = preg_replace('/^\s*--.*$/m', '', (string)file_get_contents(__DIR__ . '/fixtures/' . $file));
    foreach (explode(';', $sql) as $stmt) if (trim($stmt) !== '') $db->exec($stmt);
    return $db;
}

$USER_COLS = ['employee_id', 'prc_license_no', 'prc_expiry_date', 'gov_id_type', 'gov_id_number', 'badge_rfid_uid', 'two_factor_enabled', 'status'];
$AUDIT_COLS = ['actor_role', 'employee_id', 'action_type', 'target_entity'];

// ---- fresh database: schema file and seed carry the new shape
$db = open_db();
occuaid_apply_schema($db, 'sqlite');
occuaid_bootstrap($db, 'sqlite');
occuaid_bootstrap($db, 'sqlite');
ok('fresh: users has the staff columns', !array_diff($USER_COLS, cols($db, 'users')));
ok('fresh: audit_log has the new columns and keeps action', !array_diff($AUDIT_COLS, cols($db, 'audit_log')) && in_array('action', cols($db, 'audit_log'), true));
$seed = $db->query('SELECT username, email, employee_id, prc_license_no, prc_expiry_date, status, is_active FROM users ORDER BY id')->fetchAll();
ok('fresh: three accounts with @occuaid-hospital.ph emails and EMP-2026-000N ids',
    count($seed) === 3 && $seed[0]['email'] === 'admitting@occuaid-hospital.ph' && $seed[1]['employee_id'] === 'EMP-2026-0002' && $seed[2]['employee_id'] === 'EMP-2026-0003', json_encode($seed));
ok('fresh: the supervisor has a 7-digit PRC license and an expiry in the future',
    preg_match('/^\d{7}$/', (string)$seed[1]['prc_license_no']) === 1 && $seed[1]['prc_expiry_date'] > occuaid_now_dt()->format('Y-m-d'), json_encode($seed[1]));
ok('fresh: seeded accounts are active', $seed[0]['status'] === 'active' && (int)$seed[0]['is_active'] === 1);
ok('fresh: employee_id is unique', rejects($db, "UPDATE users SET employee_id = 'EMP-2026-0001' WHERE username = 'admin'"));
ok('fresh: badge_rfid_uid is unique when set but may be NULL on many rows',
    rejects($db, "UPDATE users SET badge_rfid_uid = '04A3F21B01' WHERE username = 'admin'")
    && !rejects($db, "INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at) VALUES ('n1', 'n1@x', 'x', 'N One', 'admitting_staff', 0, '2024-01-01 00:00:00')")
    && !rejects($db, "INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at) VALUES ('n2', 'n2@x', 'x', 'N Two', 'admitting_staff', 0, '2024-01-01 00:00:00')"));
ok('fresh: status only accepts active or pending', rejects($db, "UPDATE users SET status = 'banned' WHERE username = 'admin'"));
ok('fresh: two_factor_enabled only accepts 0 or 1', rejects($db, "UPDATE users SET two_factor_enabled = 2 WHERE username = 'admin'"));

// ---- databases from earlier schemas
foreach (['before-staff-audit' => 'main before this change', 'before-dba-review' => 'pre-review schema'] as $fixture => $label) {
    $old = from_fixture("schema.sqlite.$fixture.sql");
    $now = '2024-01-01 00:00:00';
    $hash = password_hash('Admin2025!', PASSWORD_DEFAULT);
    foreach ([['admitting', 'admitting_staff', 'Admitting Staff'], ['supervisor', 'supervisor_nurse', 'Supervisor Nurse'], ['admin', 'hospital_admin', 'Hospital Administrator']] as [$u, $role, $name]) {
        $old->exec("INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at) VALUES ('$u', '$u@occuaid.local', '$hash', '$name', '$role', 1, '$now')");
    }
    $old->exec("INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at) VALUES ('custom', 'custom@example.org', '$hash', 'Custom', 'admitting_staff', 1, '$now')");
    $legacy = [['room_added', 3], ['room_renamed', 3], ['room_amenities_updated', 3], ['room_status_changed', 3], ['room_deleted', 3], ['room_deactivated', 3], ['reset_demo_data', 3], ['load_sample_data', 1]];
    $hasAudit = in_array('audit_log', array_column($old->query("SELECT name FROM sqlite_master WHERE type = 'table'")->fetchAll(), 'name'), true);
    if ($hasAudit) {
        foreach ($legacy as [$action, $uid]) {
            $name = $uid === 3 ? 'admin' : 'admitting';
            $old->exec("INSERT INTO audit_log (action, user_id, username, detail, created_at) VALUES ('$action', $uid, '$name', 'old row', '$now')");
        }
    }
    $usersBefore = (int)$old->query('SELECT COUNT(*) FROM users')->fetchColumn();
    $auditBefore = $hasAudit ? (int)$old->query('SELECT COUNT(*) FROM audit_log')->fetchColumn() : 0;
    occuaid_bootstrap($old, 'sqlite');
    $snapshot = json_encode([$old->query('SELECT * FROM users ORDER BY id')->fetchAll(), $old->query('SELECT * FROM audit_log ORDER BY id')->fetchAll()]);
    occuaid_bootstrap($old, 'sqlite');
    ok("$label: second bootstrap changes nothing (idempotent)", $snapshot === json_encode([$old->query('SELECT * FROM users ORDER BY id')->fetchAll(), $old->query('SELECT * FROM audit_log ORDER BY id')->fetchAll()]));
    ok("$label: columns added", !array_diff($USER_COLS, cols($old, 'users')) && !array_diff($AUDIT_COLS, cols($old, 'audit_log')));
    ok("$label: no user or audit row lost, the seed did not run over existing users",
        (int)$old->query('SELECT COUNT(*) FROM users')->fetchColumn() === $usersBefore && (int)$old->query('SELECT COUNT(*) FROM audit_log')->fetchColumn() === $auditBefore);
    $u = [];
    foreach ($old->query('SELECT username, email, employee_id, prc_license_no, prc_expiry_date, status, is_active, password_hash FROM users')->fetchAll() as $r) $u[$r['username']] = $r;
    ok("$label: seeded emails move to @occuaid-hospital.ph and usernames are kept",
        $u['admitting']['email'] === 'admitting@occuaid-hospital.ph' && $u['supervisor']['email'] === 'supervisor@occuaid-hospital.ph' && $u['admin']['email'] === 'admin@occuaid-hospital.ph');
    ok("$label: employee IDs EMP-2026-0001..0003 in order",
        [$u['admitting']['employee_id'], $u['supervisor']['employee_id'], $u['admin']['employee_id']] === ['EMP-2026-0001', 'EMP-2026-0002', 'EMP-2026-0003']);
    ok("$label: supervisor PRC is 7 digits with a future expiry", preg_match('/^\d{7}$/', (string)$u['supervisor']['prc_license_no']) === 1 && $u['supervisor']['prc_expiry_date'] > occuaid_now_dt()->format('Y-m-d'));
    ok("$label: passwords are untouched", password_verify('Admin2025!', $u['admin']['password_hash']));
    ok("$label: existing accounts are active, the custom account is left alone",
        $u['admin']['status'] === 'active' && (int)$u['admin']['is_active'] === 1 && $u['custom']['employee_id'] === null && $u['custom']['email'] === 'custom@example.org');
    ok("$label: the hospital_admin label still migrates to Administrative Officer", $old->query("SELECT full_name FROM users WHERE username = 'admin'")->fetchColumn() === 'Administrative Officer');
    if ($hasAudit) {
        $map = ['room_added' => 'ROOM_ADD', 'room_renamed' => 'ROOM_UPDATE', 'room_amenities_updated' => 'ROOM_UPDATE', 'room_status_changed' => 'ROOM_MAINTENANCE',
            'room_deleted' => 'ROOM_REMOVE', 'room_deactivated' => 'ROOM_REMOVE', 'reset_demo_data' => 'RESET_DEMO', 'load_sample_data' => 'LOAD_SAMPLE'];
        $bad = [];
        foreach ($old->query('SELECT action, action_type, actor_role, employee_id FROM audit_log')->fetchAll() as $r) {
            $role = $r['action'] === 'load_sample_data' ? 'admitting_staff' : 'hospital_admin';
            $emp = $r['action'] === 'load_sample_data' ? 'EMP-2026-0001' : 'EMP-2026-0003';
            if ($r['action_type'] !== $map[$r['action']] || $r['actor_role'] !== $role || $r['employee_id'] !== $emp) $bad[] = $r;
        }
        ok("$label: old audit rows are back-filled with action_type, actor_role and employee_id", !$bad, json_encode($bad));
    }
    // New rows from the migrated database through the real writer
    $db2 = $old;
    $actor = ['id' => (int)$db2->query("SELECT id FROM users WHERE username = 'admin'")->fetchColumn(), 'username' => 'admin'];
    occuaid_audit($db2, $actor, 'ROOM_ADD', 'Room T-1', 'Added room T-1 with 1 bed.', 'room_added');
    $last = $db2->query('SELECT actor_role, employee_id, action_type, target_entity, action FROM audit_log ORDER BY id DESC LIMIT 1')->fetch();
    ok("$label: occuaid_audit fills actor_role and employee_id from the account", $last['actor_role'] === 'hospital_admin' && $last['employee_id'] === 'EMP-2026-0003' && $last['action_type'] === 'ROOM_ADD' && $last['target_entity'] === 'Room T-1' && $last['action'] === 'room_added', json_encode($last));
}

echo $failed === 0 ? "\nAll staff migration checks passed\n" : "\n$failed staff migration check(s) FAILED\n";
exit($failed === 0 ? 0 : 1);
