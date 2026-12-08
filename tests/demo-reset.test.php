<?php
// Transaction checks for php/demo.php on a throwaway SQLite database: the reset is all or
// nothing (a failing audit insert rolls the deletes back) and refuses outside OCCUAID_ENV=demo.
// Usage: php tests/demo-reset.test.php
$file = tempnam(sys_get_temp_dir(), 'occuaid-reset-');
putenv('OCCUAID_DB=' . $file);
putenv('OCCUAID_ENV=demo');
require __DIR__ . '/../php/db.php';
require __DIR__ . '/../php/demo.php';

$failed = 0;
function ok(string $name, bool $cond): void
{
    global $failed;
    echo ($cond ? 'PASS' : 'FAIL') . "  $name\n";
    if (!$cond) $failed++;
}
function counts(PDO $db): array
{
    $o = [];
    foreach (['patients', 'admissions', 'placements', 'rooms', 'beds', 'users', 'audit_log'] as $t) {
        $o[$t] = (int)q($db, "SELECT COUNT(*) FROM $t")->fetchColumn();
    }
    return $o;
}

$db = occuaid_db();
$admin = q($db, "SELECT id, username FROM users WHERE username = 'admin'")->fetch();
$admin['id'] = (int)$admin['id'];
$now = occuaid_now();
q($db, "INSERT INTO patients (first_name, last_name, birth_date, sex, contact_number, is_contagious, is_critical, created_at) VALUES ('A','B','1990-01-01','M','09123456789',0,0,?)", [$now]);
$pid = (int)$db->lastInsertId();
q($db, "INSERT INTO admissions (patient_id, admitted_at, status, created_by) VALUES (?, ?, 'AWAITING_PLACEMENT', ?)", [$pid, $now, $admin['id']]);
$aid = (int)$db->lastInsertId();
q($db, "INSERT INTO placements (admission_id, status, placed_at, created_by) VALUES (?, 'AWAITING_PLACEMENT', ?, ?)", [$aid, $now, $admin['id']]);
$before = counts($db);

// A failing audit insert must roll the deletes back.
$db->exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'audit failed'); END");
$threw = false;
try {
    demo_reset($db, $admin);
} catch (Throwable $e) {
    $threw = true;
}
ok('a failing audit write makes the reset throw', $threw);
ok('and rolls every delete back', counts($db) === $before);
$db->exec('DROP TRIGGER fail_audit');

// Not a demo environment: refused, nothing changes.
foreach (['', 'production', 'prod'] as $env) {
    putenv('OCCUAID_ENV=' . $env);
    unset($_SERVER['OCCUAID_ENV'], $_ENV['OCCUAID_ENV']); // both are snapshots of the environment taken on first use
    $status = null;
    try {
        demo_reset($db, $admin);
    } catch (HttpError $e) {
        $status = $e->status ?? null;
    }
    ok('OCCUAID_ENV=' . ($env === '' ? '(unset)' : $env) . ' is refused with 403', $status === 403);
}
ok('refusals change nothing', counts($db) === $before);

putenv('OCCUAID_ENV=demo');
$out = demo_reset($db, $admin);
$after = counts($db);
ok('demo reset clears patients, admissions and placements', $after['patients'] === 0 && $after['admissions'] === 0 && $after['placements'] === 0);
ok('and keeps rooms, beds and users', $after['rooms'] === $before['rooms'] && $after['beds'] === $before['beds'] && $after['users'] === $before['users']);
ok('and writes one audit row', $after['audit_log'] === 1 && $out['cleared']['patients'] === 1);

unlink($file);
foreach (['-wal', '-shm'] as $x) if (file_exists($file . $x)) unlink($file . $x);
echo $failed ? "\n$failed failed\n" : "\nAll demo reset checks passed\n";
exit($failed ? 1 : 0);
