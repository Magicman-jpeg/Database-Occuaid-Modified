<?php
// Database layer. MySQL 8 is the system of record (PDO). SQLite is only a
// test and local-development mirror, selected when OCCUAID_DB is set, or when
// DB_HOST is unset and the app is not running on Vercel.
require_once __DIR__ . '/http.php';

class DatabaseNotConfigured extends RuntimeException
{
}

function occuaid_env(string $key): ?string
{
    $v = getenv($key);
    if ($v === false || $v === '') $v = $_SERVER[$key] ?? $_ENV[$key] ?? null;
    return ($v === null || $v === '' || $v === false) ? null : (string)$v;
}

function occuaid_driver(): string
{
    if (occuaid_env('OCCUAID_DB') !== null) return 'sqlite';
    if (occuaid_env('DB_HOST') !== null) return 'mysql';
    if (occuaid_env('VERCEL') === null) return 'sqlite';
    throw new DatabaseNotConfigured('database_not_configured');
}

/** Row-lock suffix. SQLite has no row locks; BEGIN IMMEDIATE serialises writers. */
function occuaid_lock_clause(): string
{
    return occuaid_driver() === 'mysql' ? ' FOR UPDATE' : '';
}

/** Current Asia/Manila time as 'Y-m-d H:i:s'. Business timestamps always come from here. */
function occuaid_now_dt(): DateTimeImmutable
{
    $now = occuaid_clock_override(false) ?? new DateTimeImmutable('now', new DateTimeZone('Asia/Manila'));
    // Test-only clock: OCCUAID_CLOCK_OFFSET_FILE names a file holding a number of seconds to add,
    // so a suite can move past the 30 second sign-in lock without sleeping. Unset in production.
    $file = occuaid_env('OCCUAID_CLOCK_OFFSET_FILE');
    if ($file !== null && is_readable($file)) {
        $offset = (int)trim((string)file_get_contents($file));
        if ($offset !== 0) $now = $now->modify(($offset > 0 ? '+' : '') . $offset . ' seconds');
    }
    return $now;
}

/**
 * Fixed instant used only while the demo dataset is built (php/demo.php), so the real rule
 * functions stamp seeded rows in the past. set = true stores $at (null clears it).
 */
function occuaid_clock_override(bool $set, ?DateTimeImmutable $at = null): ?DateTimeImmutable
{
    static $fixed = null;
    if ($set) $fixed = $at;
    return $fixed;
}

function occuaid_now(): string
{
    return occuaid_now_dt()->format('Y-m-d H:i:s');
}

/**
 * Resolve DB_SSL_CA to a file path. A value holding PEM text (the CA certificate
 * pasted into an environment variable) is written to a temp file; any other
 * value is treated as a path. Returns null when unset.
 */
function occuaid_ssl_ca_file(?string $value): ?string
{
    if ($value === null) return null;
    if (strpos($value, '-----BEGIN CERTIFICATE-----') === false) return $value;
    $pem = str_replace(['\\n', "\r"], ["\n", ''], $value);
    $path = rtrim(sys_get_temp_dir(), '/\\') . '/occuaid-ca-' . sha1($pem) . '.pem';
    if (!is_file($path)) {
        $tmp = $path . '.' . bin2hex(random_bytes(4));
        file_put_contents($tmp, $pem);
        chmod($tmp, 0600);
        rename($tmp, $path);
    }
    return $path;
}

function occuaid_db(): PDO
{
    static $pdo = null;
    if ($pdo !== null) return $pdo;

    $driver = occuaid_driver();
    if ($driver === 'mysql') {
        $port = occuaid_env('DB_PORT') ?? '3306';
        $dsn = 'mysql:host=' . occuaid_env('DB_HOST') . ';port=' . $port
            . ';dbname=' . (occuaid_env('DB_NAME') ?? 'occuaid') . ';charset=utf8mb4';
        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ];
        $ca = occuaid_ssl_ca_file(occuaid_env('DB_SSL_CA'));
        if ($ca !== null) {
            $options[PDO::MYSQL_ATTR_SSL_CA] = $ca;
            $options[PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT] = true;
        }
        try {
            $conn = new PDO($dsn, occuaid_env('DB_USER') ?? '', occuaid_env('DB_PASS') ?? '', $options);
        } catch (PDOException $e) {
            // Unreachable host, bad credentials or failed TLS: report as not configured (503), log the cause.
            error_log('Database connection failed: ' . $e->getMessage());
            throw new DatabaseNotConfigured('database_not_configured');
        }
        $conn->exec("SET time_zone = '+08:00'");
    } else {
        $path = occuaid_env('OCCUAID_DB') ?? __DIR__ . '/../hospital.db';
        $conn = new PDO('sqlite:' . $path, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_TIMEOUT => 10,
        ]);
        $conn->exec('PRAGMA busy_timeout = 10000');
        $conn->exec('PRAGMA foreign_keys = ON');
        try {
            $conn->query('PRAGMA journal_mode = WAL')->fetchAll();
        } catch (Throwable $e) {
            // WAL is an optimisation only.
        }
    }
    require_once __DIR__ . '/bootstrap.php';
    occuaid_bootstrap($conn, $driver);
    $pdo = $conn;
    return $pdo;
}

/** While true, occuaid_audit() writes nothing. Used by the sample-data loader, which writes one summary row instead. */
function occuaid_audit_mute(?bool $set = null): bool
{
    static $muted = false;
    if ($set !== null) $muted = $set;
    return $muted;
}

/**
 * Append one audit_log row. Call it inside the transaction of the change it records, so both commit or
 * neither does. $type is the action_type code (ROOM_ADD, ADMIT_PATIENT, ...), $target names the thing acted on
 * ("Room ICU-S1", "Patient P-000123"). $action keeps the older lowercase code and defaults to lower($type).
 * $at defaults to occuaid_now() (Asia/Manila). $detail is a short text: patient codes and room/bed numbers only,
 * never patient names, passwords or a full government ID.
 * $user needs id and username. role and employee_id are read from the account when missing.
 */
function occuaid_audit(PDO $db, array $user, string $type, string $target, string $detail, ?string $action = null, ?string $at = null): void
{
    if (occuaid_audit_mute()) return;
    $role = $user['role'] ?? null;
    $emp = $user['employee_id'] ?? null;
    if (!empty($user['id']) && ($role === null || !array_key_exists('employee_id', $user))) {
        $row = q($db, 'SELECT role, employee_id FROM users WHERE id = ?', [$user['id']])->fetch();
        if ($row) {
            $role = $role ?? $row['role'];
            $emp = $row['employee_id'];
        }
    }
    q($db, 'INSERT INTO audit_log (action, user_id, username, detail, created_at, actor_role, employee_id, action_type, target_entity)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [$action ?? strtolower($type), $user['id'] ?? null, $user['username'], mb_substr($detail, 0, 255), $at ?? occuaid_now(),
            $role, $emp, $type, mb_substr($target, 0, 80)]);
}

function occuaid_begin(PDO $db): void
{
    // IMMEDIATE takes the SQLite write lock up front so checks and writes agree.
    $db->exec(occuaid_driver() === 'mysql' ? 'START TRANSACTION' : 'BEGIN IMMEDIATE');
}

function occuaid_commit(PDO $db): void
{
    $db->exec('COMMIT');
}

function occuaid_rollback(PDO $db): void
{
    try {
        $db->exec('ROLLBACK');
    } catch (Throwable $e) {
        // No transaction left to roll back.
    }
}

function occuaid_is_duplicate(Throwable $e): bool
{
    if (!$e instanceof PDOException) return false;
    return (($e->errorInfo[1] ?? 0) === 1062) || strpos($e->getMessage(), 'UNIQUE constraint failed') !== false;
}

function occuaid_is_retryable(Throwable $e): bool
{
    if (!$e instanceof PDOException) return false;
    $code = $e->errorInfo[1] ?? 0;
    return $code === 1213 || $code === 1205 || stripos($e->getMessage(), 'database is locked') !== false;
}

/** Run $fn in a transaction. Rolls back on any throwable; retries deadlocks twice. */
function occuaid_tx(PDO $db, callable $fn)
{
    // Nested call (the demo seeder runs the rule functions inside the reset transaction): join the outer one.
    static $depth = 0;
    if ($depth > 0) return $fn();
    for ($attempt = 1;; $attempt++) {
        occuaid_begin($db);
        $depth++;
        try {
            $result = $fn();
            occuaid_commit($db);
            return $result;
        } catch (Throwable $e) {
            occuaid_rollback($db);
            if ($attempt < 3 && occuaid_is_retryable($e)) continue;
            throw $e;
        } finally {
            $depth--;
        }
    }
}
