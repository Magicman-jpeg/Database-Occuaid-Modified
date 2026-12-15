<?php
// Database-backed authentication, sessions and role checks.
require_once __DIR__ . '/db.php';

const ROLE_ADMITTING = 'admitting_staff';
const ROLE_NURSE = 'supervisor_nurse';
const ROLE_ADMIN = 'hospital_admin';
const ALL_ROLES = [ROLE_ADMITTING, ROLE_NURSE, ROLE_ADMIN];

const SESSION_COOKIE = 'occuaid_session';
const SESSION_SECONDS = 8 * 3600;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_SECONDS = 30;
const LOGIN_WINDOW_SECONDS = 900;

function auth_session_user(PDO $db): ?array
{
    $token = $_COOKIE[SESSION_COOKIE] ?? '';
    if (!is_string($token) || !preg_match('/^[0-9a-f]{64}$/', $token)) return null;
    $row = q($db, 'SELECT u.id, u.username, u.email, u.full_name, u.role, u.employee_id
                     FROM sessions s JOIN users u ON u.id = s.user_id
                    WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1',
        [hash('sha256', $token), occuaid_now()])->fetch();
    if (!$row) return null;
    $row['id'] = (int)$row['id'];
    return $row;
}

/** 401 when not signed in, 403 when the role is not allowed. Called by the dispatcher before every protected handler. */
function require_role(PDO $db, array $roles): array
{
    $user = auth_session_user($db);
    if (!$user) throw new HttpError(401, 'Sign in required.');
    if (!in_array($user['role'], $roles, true)) {
        throw new HttpError(403, 'Your role is not allowed to do this.');
    }
    return $user;
}

function auth_public_user(array $u): array
{
    return ['id' => (int)$u['id'], 'username' => $u['username'], 'email' => $u['email'],
        'full_name' => $u['full_name'], 'role' => $u['role'], 'employee_id' => $u['employee_id'] ?? null];
}

function auth_set_cookie(string $value, int $expires): void
{
    setcookie(SESSION_COOKIE, $value, [
        'expires' => $expires,
        'path' => '/',
        'secure' => request_is_https(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

/** Client address. On Vercel the platform sets X-Forwarded-For; elsewhere use the socket address. */
function auth_client_ip(): string
{
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    if (occuaid_env('VERCEL') !== null) {
        $fwd = trim(explode(',', request_header('X-Forwarded-For'))[0]);
        if ($fwd !== '' && filter_var($fwd, FILTER_VALIDATE_IP)) $ip = $fwd;
    }
    return $ip;
}

function auth_throttle_key(?int $userId, string $ident): string
{
    $who = $userId !== null ? 'u' . $userId : 'n' . sha1($ident);
    return substr($who . '|' . auth_client_ip(), 0, 120);
}

/** Resolve the account behind a username or email, or null. */
function auth_find_user(PDO $db, string $ident): array|false
{
    return q($db, 'SELECT id, username, email, password_hash, full_name, role, is_active, employee_id, status
                     FROM users WHERE username = ? OR email = ?', [$ident, $ident])->fetch();
}

function auth_ident(mixed $raw): string
{
    return is_string($raw) ? mb_strtolower(trim($raw)) : '';
}

/**
 * Seconds left on the lock for this key, 0 when not locked. Read-only. Only failures from the last
 * LOGIN_WINDOW_SECONDS count, so old isolated failures age out. 5 of them lock for LOGIN_LOCK_SECONDS
 * from the latest one; once that has run out the count starts again (see auth_record_failure).
 */
function auth_lock_remaining(PDO $db, string $key, DateTimeImmutable $now): int
{
    $cutoff = $now->modify('-' . LOGIN_WINDOW_SECONDS . ' seconds')->format('Y-m-d H:i:s');
    $row = q($db, 'SELECT COUNT(*) AS n, MAX(attempted_at) AS last_at FROM login_attempts WHERE username = ? AND attempted_at >= ?', [$key, $cutoff])->fetch();
    if ((int)$row['n'] < LOGIN_MAX_FAILURES) return 0;
    $lastAt = new DateTimeImmutable((string)$row['last_at'], new DateTimeZone('Asia/Manila'));
    $remaining = $lastAt->getTimestamp() + LOGIN_LOCK_SECONDS - $now->getTimestamp();
    return $remaining > 0 ? min($remaining, LOGIN_LOCK_SECONDS) : 0;
}

/** Writes one failure. Purges rows past the window for every key, and this key's rows when its lock has run out. */
function auth_record_failure(PDO $db, string $key, DateTimeImmutable $now): void
{
    $cutoff = $now->modify('-' . LOGIN_WINDOW_SECONDS . ' seconds')->format('Y-m-d H:i:s');
    q($db, 'DELETE FROM login_attempts WHERE attempted_at < ?', [$cutoff]);
    $n = (int)q($db, 'SELECT COUNT(*) FROM login_attempts WHERE username = ?', [$key])->fetchColumn();
    if ($n >= LOGIN_MAX_FAILURES && auth_lock_remaining($db, $key, $now) === 0) {
        q($db, 'DELETE FROM login_attempts WHERE username = ?', [$key]);
    }
    q($db, 'INSERT INTO login_attempts (username, attempted_at) VALUES (?, ?)', [$key, $now->format('Y-m-d H:i:s')]);
}

function auth_locked_error(int $seconds): HttpError
{
    return new HttpError(429, 'Too many failed sign-in attempts. Try again in ' . $seconds . ' second' . ($seconds === 1 ? '' : 's') . '.',
        ['retry_after_seconds' => $seconds], ['Retry-After' => (string)$seconds]);
}

/** Public: lets the sign-in page restore the countdown after a reload. */
function auth_lockout_status(PDO $db, array $query): array
{
    $ident = auth_ident($query['username'] ?? null);
    if ($ident === '' || mb_strlen($ident) > 120) return ['locked' => false, 'retry_after_seconds' => 0];
    $user = auth_find_user($db, $ident);
    $remaining = auth_lock_remaining($db, auth_throttle_key($user ? (int)$user['id'] : null, $ident), occuaid_now_dt());
    return ['locked' => $remaining > 0, 'retry_after_seconds' => $remaining];
}

function auth_login(PDO $db, array $body): array
{
    $ident = auth_ident($body['username'] ?? null);
    $password = is_string($body['password'] ?? null) ? $body['password'] : '';
    $generic = new HttpError(401, 'Invalid username or password.');
    if ($ident === '' || $password === '' || mb_strlen($ident) > 120 || strlen($password) > 200) throw $generic;

    $now = occuaid_now_dt();
    $user = auth_find_user($db, $ident);
    // Throttle per resolved account and client address, so the username and email forms
    // share one budget and a remote attacker cannot lock an account out for everyone else.
    $throttleKey = auth_throttle_key($user ? (int)$user['id'] : null, $ident);
    $remaining = auth_lock_remaining($db, $throttleKey, $now);
    if ($remaining > 0) throw auth_locked_error($remaining);

    static $dummy = null;
    if ($user === false && $dummy === null) $dummy = password_hash('occuaid-timing-pad', PASSWORD_DEFAULT);
    $valid = password_verify($password, $user ? $user['password_hash'] : $dummy);

    if (!$user || !$valid || (int)$user['is_active'] !== 1) {
        auth_record_failure($db, $throttleKey, $now);
        $remaining = auth_lock_remaining($db, $throttleKey, $now);
        throw $remaining > 0 ? auth_locked_error($remaining) : $generic;
    }

    // A pending registration has is_active 0, so it failed above with the same message and counted toward the lock.
    $token = bin2hex(random_bytes(32));
    $expires = $now->modify('+' . SESSION_SECONDS . ' seconds');
    occuaid_tx($db, function () use ($db, $user, $now, $throttleKey, $token, $expires) {
        q($db, 'DELETE FROM login_attempts WHERE username = ?', [$throttleKey]);
        q($db, 'DELETE FROM sessions WHERE expires_at < ?', [$now->format('Y-m-d H:i:s')]);
        q($db, 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
            [hash('sha256', $token), (int)$user['id'], $now->format('Y-m-d H:i:s'), $expires->format('Y-m-d H:i:s')]);
        occuaid_audit($db, $user, 'LOGIN', 'Session', 'Signed in.', null, $now->format('Y-m-d H:i:s'));
    });
    auth_set_cookie($token, $expires->getTimestamp());
    return ['user' => auth_public_user($user)];
}

function auth_logout(PDO $db, array $user): array
{
    $token = $_COOKIE[SESSION_COOKIE] ?? '';
    if (is_string($token) && preg_match('/^[0-9a-f]{64}$/', $token)) {
        occuaid_tx($db, function () use ($db, $user, $token) {
            q($db, 'DELETE FROM sessions WHERE token_hash = ?', [hash('sha256', $token)]);
            occuaid_audit($db, $user, 'LOGOUT', 'Session', 'Signed out.');
        });
    }
    auth_set_cookie('', time() - 3600);
    return ['ok' => true];
}
