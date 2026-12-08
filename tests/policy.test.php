<?php
// Unit checks for deployment policy that cannot run through the SQLite HTTP suites:
// seed-account opt-in on MySQL and DB_SSL_CA handling. Usage: php tests/policy.test.php
require __DIR__ . '/../php/db.php';
require __DIR__ . '/../php/bootstrap.php';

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

ok('unset DB_SSL_CA gives null', occuaid_ssl_ca_file(null) === null);
ok('a path is passed through', occuaid_ssl_ca_file('/etc/ssl/ca.pem') === '/etc/ssl/ca.pem');
$pem = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
$file = occuaid_ssl_ca_file(str_replace("\n", '\n', $pem));
ok('PEM text with escaped newlines is written to a file', $file !== null && is_file($file) && file_get_contents($file) === $pem);
ok('the CA file is private', $file !== null && (fileperms($file) & 0077) === 0);
if ($file) unlink($file);

echo $failed ? "\n$failed failed\n" : "\nAll policy checks passed\n";
exit($failed ? 1 : 0);
