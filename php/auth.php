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
const LOGIN_WINDOW_SECONDS = 900;

/** Set by require_role(); the dispatcher refuses to answer a protected route without it. */
$GLOBALS['occuaid_authz_done'] = false;

function auth_session_user(PDO $db): ?array
{
    $token = $_COOKIE[SESSION_COOKIE] ?? '';
    if (!is_string($token) || !preg_match('/^[0-9a-f]{64}$/', $token)) return null;
    $row = q($db, 'SELECT u.id, u.username, u.email, u.full_name, u.role
                     FROM sessions s JOIN users u ON u.id = s.user_id
                    WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1',
        [hash('sha256', $token), occuaid_now()])->fetch();
    if (!$row) return null;
    $row['id'] = (int)$row['id'];
    return $row;
}

/** 401 when not signed in, 403 when the role is not allowed. Call first in every endpoint. */
function require_role(PDO $db, array $roles): array
{
    $GLOBALS['occuaid_authz_done'] = true;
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
        'full_name' => $u['full_name'], 'role' => $u['role']];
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

function auth_login(PDO $db, array $body): array
{
    $ident = is_string($body['username'] ?? null) ? mb_strtolower(trim($body['username'])) : '';
    $password = is_string($body['password'] ?? null) ? $body['password'] : '';
    $generic = new HttpError(401, 'Invalid username or password.');
    if ($ident === '' || $password === '' || mb_strlen($ident) > 120 || strlen($password) > 200) throw $generic;

    $now = occuaid_now_dt();
    $since = $now->modify('-' . LOGIN_WINDOW_SECONDS . ' seconds')->format('Y-m-d H:i:s');
    $failures = (int)q($db, 'SELECT COUNT(*) FROM login_attempts WHERE username = ? AND attempted_at > ?',
        [$ident, $since])->fetchColumn();
    if ($failures >= LOGIN_MAX_FAILURES) {
        throw new HttpError(429, 'Too many failed sign-in attempts. Try again in a few minutes.');
    }

    $user = q($db, 'SELECT id, username, email, password_hash, full_name, role, is_active
                      FROM users WHERE username = ? OR email = ?', [$ident, $ident])->fetch();
    static $dummy = null;
    if ($user === false && $dummy === null) $dummy = password_hash('occuaid-timing-pad', PASSWORD_DEFAULT);
    $valid = password_verify($password, $user ? $user['password_hash'] : $dummy);

    if (!$user || !$valid || (int)$user['is_active'] !== 1) {
        q($db, 'DELETE FROM login_attempts WHERE attempted_at < ?', [$since]);
        q($db, 'INSERT INTO login_attempts (username, attempted_at) VALUES (?, ?)', [$ident, $now->format('Y-m-d H:i:s')]);
        throw $generic;
    }

    q($db, 'DELETE FROM login_attempts WHERE username = ?', [$ident]);
    q($db, 'DELETE FROM sessions WHERE expires_at < ?', [$now->format('Y-m-d H:i:s')]);
    $token = bin2hex(random_bytes(32));
    $expires = $now->modify('+' . SESSION_SECONDS . ' seconds');
    q($db, 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
        [hash('sha256', $token), (int)$user['id'], $now->format('Y-m-d H:i:s'), $expires->format('Y-m-d H:i:s')]);
    auth_set_cookie($token, $expires->getTimestamp());
    return ['user' => auth_public_user($user)];
}

function auth_logout(PDO $db): array
{
    $token = $_COOKIE[SESSION_COOKIE] ?? '';
    if (is_string($token) && preg_match('/^[0-9a-f]{64}$/', $token)) {
        q($db, 'DELETE FROM sessions WHERE token_hash = ?', [hash('sha256', $token)]);
    }
    auth_set_cookie('', time() - 3600);
    return ['ok' => true];
}
