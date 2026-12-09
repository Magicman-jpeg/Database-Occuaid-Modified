<?php
// Unit checks for deployment policy that cannot run through the SQLite HTTP suites:
// seed-account opt-in on MySQL and DB_SSL_CA handling. Usage: php tests/policy.test.php
require __DIR__ . '/../php/db.php';
require __DIR__ . '/../php/bootstrap.php';
require __DIR__ . '/../php/validation.php';
require __DIR__ . '/../php/allocation.php';

$failed = 0;
function ok(string $name, bool $cond): void
{
    global $failed;
    echo ($cond ? 'PASS' : 'FAIL') . "  $name\n";
    if (!$cond) $failed++;
}
function with_env(array $vars, callable $fn)
{
    foreach (['OCCUAID_SEED_PASSWORD', 'OCCUAID_SEED_ACCOUNTS'] as $k) putenv($k);
    foreach ($vars as $k => $v) putenv("$k=$v");
    $_SERVER = array_diff_key($_SERVER, array_flip(['OCCUAID_SEED_PASSWORD', 'OCCUAID_SEED_ACCOUNTS']));
    try {
        return $fn();
    } finally {
        foreach (['OCCUAID_SEED_PASSWORD', 'OCCUAID_SEED_ACCOUNTS'] as $k) putenv($k);
    }
}

ok('sqlite seeds documented defaults', with_env([], fn() => occuaid_seed_passwords('sqlite')['admin'] === 'Admin2025!'));
ok('mysql seeds nothing by default', with_env([], fn() => occuaid_seed_passwords('mysql') === null));
ok('mysql seeds defaults with OCCUAID_SEED_ACCOUNTS=1', with_env(['OCCUAID_SEED_ACCOUNTS' => '1'], fn() => occuaid_seed_passwords('mysql')['admin'] === 'Admin2025!'));
ok('OCCUAID_SEED_PASSWORD applies to all accounts', with_env(['OCCUAID_SEED_PASSWORD' => 'Longer-Pass-1'], fn() => occuaid_seed_passwords('mysql') === ['admitting' => 'Longer-Pass-1', 'supervisor' => 'Longer-Pass-1', 'admin' => 'Longer-Pass-1']));
ok('short OCCUAID_SEED_PASSWORD is refused', with_env(['OCCUAID_SEED_PASSWORD' => 'short'], function () {
    try {
        occuaid_seed_passwords('mysql');
        return false;
    } catch (RuntimeException $e) {
        return true;
    }
}));

$db = new PDO('sqlite::memory:');
$db->exec(file_get_contents(__DIR__ . '/../schema.sqlite.sql'));
with_env([], fn() => occuaid_seed_users($db, 'mysql'));
ok('mysql without opt-in creates no users', (int)$db->query('SELECT COUNT(*) FROM users')->fetchColumn() === 0);
with_env(['OCCUAID_SEED_PASSWORD' => 'Longer-Pass-1'], fn() => occuaid_seed_users($db, 'mysql'));
$hash = $db->query("SELECT password_hash FROM users WHERE username = 'admin'")->fetchColumn();
ok('opt-in creates three users with the chosen password', (int)$db->query('SELECT COUNT(*) FROM users')->fetchColumn() === 3 && password_verify('Longer-Pass-1', $hash));

// The database itself rejects room numbers that differ only by case or surrounding spaces.
$db->exec("INSERT INTO room_types (name, category, ward_kind, default_beds, default_amenities, is_isolation_unit) VALUES ('T', 'WARD', NULL, 1, 'x', 0)");
$insertRoom = fn(string $n) => $db->prepare("INSERT INTO rooms (room_number, room_type_id, bed_capacity, amenities, created_at) VALUES (?, 1, 1, 'x', '2026-01-01 00:00:00')")->execute([$n]);
$insertRoom('Rm-1');
foreach (['rm-1', 'RM-1', ' Rm-1 '] as $variant) {
    $rejected = false;
    try {
        $insertRoom($variant);
    } catch (PDOException $e) {
        $rejected = occuaid_is_duplicate($e);
    }
    ok("database rejects room number variant '$variant'", $rejected);
}

// ---- placement policy at function level: condition x room type, sex, age and the remaining warnings
$types = [
    ['ICU Single', 'ICU', null, 1], ['ICU Three-Bed', 'ICU', null, 3], ['Isolation', 'ISOLATION', null, 1], ['Private', 'PRIVATE', null, 1],
    ['Male Ward', 'WARD', 'MALE', 4], ['Female Ward', 'WARD', 'FEMALE', 4], ['Girl Kid Ward', 'WARD', 'GIRL_KID', 4],
    ['Boy Kid Ward', 'WARD', 'BOY_KID', 4], ['Semi-Private', 'SEMI_PRIVATE', null, 2],
];
$roomOf = fn(array $t) => ['room_number' => 'X-1', 'type_name' => $t[0], 'category' => $t[1], 'ward_kind' => $t[2], 'type_default_beds' => $t[3], 'bed_capacity' => $t[3]];
$permitted = function (int $contagious, int $critical, string $sex, string $birth) use ($types, $roomOf): string {
    $p = ['sex' => $sex, 'birth_date' => $birth, 'is_contagious' => $contagious, 'is_critical' => $critical];
    $names = [];
    foreach ($types as $t) if (!alloc_blocks($p, $roomOf($t))) $names[] = $t[0];
    sort($names);
    return implode(',', $names);
};
$today = new DateTimeImmutable('today', new DateTimeZone('Asia/Manila'));
$born = fn(int $years, int $days = 0) => $today->modify("-$years years")->modify("-$days days")->format('Y-m-d');
$adult = $born(40);
ok('stable adult male: Male Ward, Private, Semi-Private', $permitted(0, 0, 'M', $adult) === 'Male Ward,Private,Semi-Private');
ok('stable adult female: Female Ward, Private, Semi-Private', $permitted(0, 0, 'F', $adult) === 'Female Ward,Private,Semi-Private');
ok('stable boy of 10 adds the Boy Kid Ward', $permitted(0, 0, 'M', $born(10)) === 'Boy Kid Ward,Male Ward,Private,Semi-Private');
ok('stable girl of 10 adds the Girl Kid Ward', $permitted(0, 0, 'F', $born(10)) === 'Female Ward,Girl Kid Ward,Private,Semi-Private');
ok('critical only: ICU Three-Bed and Private', $permitted(0, 1, 'M', $adult) === 'ICU Three-Bed,Private');
ok('contagious only: Isolation and Private', $permitted(1, 0, 'F', $adult) === 'Isolation,Private');
ok('contagious and critical: ICU Single and Private', $permitted(1, 1, 'M', $adult) === 'ICU Single,Private');
ok('flagged children never get a kid ward', $permitted(0, 1, 'M', $born(5)) === 'ICU Three-Bed,Private' && $permitted(1, 0, 'F', $born(5)) === 'Isolation,Private');
// The ICU kind comes from the room type default_beds, not from the room's own bed count.
$odd = ['room_number' => 'X-2', 'type_name' => 'ICU Single', 'category' => 'ICU', 'ward_kind' => null, 'type_default_beds' => 1, 'bed_capacity' => 3];
ok('a single-bed ICU type stays single-bed whatever the room capacity says', !alloc_blocks(['sex' => 'M', 'birth_date' => $adult, 'is_contagious' => 1, 'is_critical' => 1], $odd)
    && (bool)alloc_blocks(['sex' => 'M', 'birth_date' => $adult, 'is_contagious' => 0, 'is_critical' => 1], $odd));
$unknownIcu = ['room_number' => 'X-3', 'type_name' => 'ICU Pair', 'category' => 'ICU', 'ward_kind' => null, 'type_default_beds' => 2, 'bed_capacity' => 2];
ok('an ICU type that is neither 1 nor 3 beds is closed to everyone', (bool)alloc_blocks(['sex' => 'M', 'birth_date' => $adult, 'is_contagious' => 0, 'is_critical' => 1], $unknownIcu)
    && (bool)alloc_blocks(['sex' => 'M', 'birth_date' => $adult, 'is_contagious' => 1, 'is_critical' => 1], $unknownIcu));
// Age boundaries with the clock fixed: 18 (also on the 18th birthday) may use a kid ward, 19 (also on the 19th birthday) may not.
$boy = $roomOf($types[7]);
$girl = $roomOf($types[6]);
$kid = fn(string $sex, string $birth, array $room) => !alloc_blocks(['sex' => $sex, 'birth_date' => $birth, 'is_contagious' => 0, 'is_critical' => 0], $room);
ok('age 17 boy and girl may use their kid ward', $kid('M', $born(17, 40), $boy) && $kid('F', $born(17, 40), $girl));
ok('18th birthday today: still eligible', alloc_age($born(18)) === 18 && $kid('M', $born(18), $boy) && $kid('F', $born(18), $girl));
ok('day before the 19th birthday: still 18 and eligible', alloc_age($born(19, -1)) === 18 && $kid('M', $born(19, -1), $boy));
ok('19th birthday today: ineligible', alloc_age($born(19)) === 19 && !$kid('M', $born(19), $boy) && !$kid('F', $born(19), $girl));
ok('age 40 is ineligible for a kid ward', !$kid('M', $adult, $boy) && !$kid('F', $adult, $girl));
ok('wrong-sex kid ward stays blocked for a child', !$kid('F', $born(10), $boy) && !$kid('M', $born(10), $girl));
occuaid_clock_override(true, new DateTimeImmutable('2030-03-01 00:00:00', new DateTimeZone('Asia/Manila')));
ok('with a fixed clock, a patient born 2011-03-01 turns 19 on 2030-03-01 (ineligible) but is 18 on 2030-02-28', alloc_age('2011-03-01') === 19 && !$kid('M', '2011-03-01', $boy)
    && alloc_age('2011-03-02') === 18 && $kid('M', '2011-03-02', $boy));
occuaid_clock_override(true, null);
// Condition validation shared by registration and move.
$cond = function (array $b): array {
    $e = [];
    $r = v_condition($b, $e);
    return [$r, $e];
};
ok('condition: Stable accepted', $cond(['is_stable' => true]) === [[0, 0], []]);
ok('condition: Contagious, Critical and both accepted', $cond(['is_contagious' => true])[0] === [1, 0] && $cond(['is_critical' => true])[0] === [0, 1] && $cond(['is_contagious' => true, 'is_critical' => true])[0] === [1, 1]);
ok('condition: nothing selected rejected', isset($cond([])[1]['condition']) && isset($cond(['is_stable' => false])[1]['condition']));
ok('condition: Stable with a flag rejected', isset($cond(['is_stable' => true, 'is_critical' => true])[1]['condition']) && isset($cond(['is_stable' => true, 'is_contagious' => true])[1]['condition']));
ok('condition labels', v_condition_label(0, 0) === 'Stable' && v_condition_label(1, 0) === 'Contagious/Infectious' && v_condition_label(0, 1) === 'Critical'
    && v_condition_label(1, 1) === 'Contagious/Infectious and Critical' && v_condition_label(null, null) === null);
// Warnings that remain: contagion mixing. The retired ICU, isolation and ward-age warnings never appear.
$ward = $roomOf($types[4]);
$stableP = ['sex' => 'M', 'birth_date' => $adult, 'is_contagious' => 0, 'is_critical' => 0];
$contP = ['sex' => 'M', 'birth_date' => $adult, 'is_contagious' => 1, 'is_critical' => 0];
$codesOf = fn(array $w) => implode(',', array_column($w, 'code'));
ok('stable patient next to a contagious one warns', $codesOf(alloc_warnings($stableP, $ward, [['is_contagious' => 1]])) === 'NON_CONTAGIOUS_WITH_CONTAGIOUS');
ok('contagious patient next to a non-contagious one warns', $codesOf(alloc_warnings($contP, $ward, [['is_contagious' => 0]])) === 'CONTAGIOUS_WITH_NON_CONTAGIOUS');
ok('no warning in an empty room, whatever the ward and age', alloc_warnings($stableP, $roomOf($types[7]), []) === [] && alloc_warnings(['sex' => 'F', 'birth_date' => $born(3), 'is_contagious' => 0, 'is_critical' => 0], $roomOf($types[5]), []) === []);
ok('both-flag patient in an ICU or Isolation room raises no ICU or isolation warning', alloc_warnings(['sex' => 'M', 'birth_date' => $adult, 'is_contagious' => 1, 'is_critical' => 1], $roomOf($types[0]), []) === []);
// Confirmation must carry the exact codes.
$conf = function (array $body) use ($w): bool {
    try {
        alloc_require_confirmation([['code' => 'A', 'message' => ''], ['code' => 'B', 'message' => '']], $body);
        return true;
    } catch (HttpError $e) {
        return false;
    }
};
ok('confirmation: exact codes accepted, missing, extra or absent codes rejected', $conf(['confirm_warnings' => true, 'warning_codes' => ['B', 'A']]) && !$conf(['confirm_warnings' => true, 'warning_codes' => ['A']])
    && !$conf(['confirm_warnings' => true, 'warning_codes' => ['A', 'B', 'C']]) && !$conf(['confirm_warnings' => true]) && !$conf([]));

// ---- migration of a database created before placements carried the condition
$old = new PDO('sqlite::memory:');
$old->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$sqlOld = preg_replace('/^\s*is_(contagious|critical)\s+INTEGER NULL CHECK.*$/m', '', file_get_contents(__DIR__ . '/../schema.sqlite.sql'));
foreach (explode(';', preg_replace('/^\s*--.*$/m', '', $sqlOld)) as $stmt) if (trim($stmt) !== '') $old->exec($stmt);
$cols = fn(PDO $d) => array_column($d->query('PRAGMA table_info(placements)')->fetchAll(PDO::FETCH_ASSOC), 'name');
ok('setup: the old placements table has no condition columns', !in_array('is_contagious', $cols($old), true) && !in_array('is_critical', $cols($old), true));
$old->exec("INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at) VALUES ('admin', 'a@x', 'h', 'Hospital Administrator', 'hospital_admin', 1, '2026-01-01 00:00:00')");
$old->exec("INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at) VALUES ('other', 'o@x', 'h', 'Hospital Administrator', 'supervisor_nurse', 1, '2026-01-01 00:00:00')");
$old->exec("INSERT INTO patients (first_name, last_name, birth_date, sex, contact_number, is_contagious, is_critical, created_at) VALUES ('A','B','1990-01-01','M','09123456789',0,0,'2026-01-01 00:00:00')");
$old->exec("INSERT INTO admissions (patient_id, admitted_at, status, created_by) VALUES (1, '2026-01-01 00:00:00', 'AWAITING_PLACEMENT', 1)");
$old->exec("INSERT INTO placements (admission_id, status, placed_at, created_by) VALUES (1, 'AWAITING_PLACEMENT', '2026-01-01 00:00:00', 1)");
occuaid_migrate($old, 'sqlite');
ok('migration adds is_contagious and is_critical', in_array('is_contagious', $cols($old), true) && in_array('is_critical', $cols($old), true));
ok('migration keeps existing rows with NULL conditions', (int)$old->query('SELECT COUNT(*) FROM placements')->fetchColumn() === 1
    && $old->query('SELECT is_contagious FROM placements')->fetchColumn() === null && $old->query('SELECT is_critical FROM placements')->fetchColumn() === null);
ok('migration relabels the hospital_admin account only', $old->query("SELECT full_name FROM users WHERE username = 'admin'")->fetchColumn() === 'Administrative Officer'
    && $old->query("SELECT full_name FROM users WHERE username = 'other'")->fetchColumn() === 'Hospital Administrator');
occuaid_migrate($old, 'sqlite');
ok('migration is idempotent', count(array_keys($cols($old), 'is_critical', true)) === 1);
$rejected = false;
try {
    $old->exec("UPDATE placements SET is_critical = 2");
} catch (PDOException $e) {
    $rejected = true;
}
ok('the migrated column keeps its 0/1 check', $rejected);
ok('bootstrap seeds the Administrative Officer label', str_contains(file_get_contents(__DIR__ . '/../php/bootstrap.php'), "'Administrative Officer', 'hospital_admin'"));
ok('schema.mysql.sql declares the placement condition columns', (bool)preg_match('/is_contagious\s+TINYINT\(1\) NULL/', file_get_contents(__DIR__ . '/../schema.mysql.sql'))
    && (bool)preg_match('/is_critical\s+TINYINT\(1\) NULL/', file_get_contents(__DIR__ . '/../schema.mysql.sql')));

ok('unset DB_SSL_CA gives null', occuaid_ssl_ca_file(null) === null);
ok('a path is passed through', occuaid_ssl_ca_file('/etc/ssl/ca.pem') === '/etc/ssl/ca.pem');
$pem = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
$file = occuaid_ssl_ca_file(str_replace("\n", '\n', $pem));
ok('PEM text with escaped newlines is written to a file', $file !== null && is_file($file) && file_get_contents($file) === $pem);
ok('the CA file is private', $file !== null && (fileperms($file) & 0077) === 0);
if ($file) unlink($file);

echo $failed ? "\n$failed failed\n" : "\nAll policy checks passed\n";
exit($failed ? 1 : 0);
