<?php
// Staff self-registration with administrator approval, the staff list, and the demo badge lookup.
// Mirrors the staff section of docs/store.js. Accounts created here are PENDING (status 'pending',
// is_active 0): they cannot sign in until an Administrative Officer (hospital_admin) approves them.

const STAFF_EMAIL_DOMAIN = '@occuaid-hospital.ph';
const STAFF_GOV_ID_TYPES = ['PhilHealth', 'SSS', 'Pag-IBIG', 'TIN', 'National ID', 'Passport', "Driver's License"];
const STAFF_REGISTER_MAX = 10;      // registrations per client address per STAFF_REGISTER_WINDOW seconds
const STAFF_REGISTER_WINDOW = 900;
const STAFF_REGISTERED_MESSAGE = 'Your registration was submitted. An Administrative Officer must approve it before you can sign in.';

/** Last four characters behind asterisks: "********1234". Empty input gives an empty string. Never returns the full number. */
function staff_mask_gov_id(?string $number): string
{
    $n = (string)$number;
    if ($n === '') return '';
    $tail = strlen($n) > 4 ? substr($n, -4) : '';
    return str_repeat('*', max(strlen($n) - strlen($tail), 4)) . $tail;
}

/**
 * Normalise and validate a government ID. Returns [number, error]. Spaces and hyphens are dropped.
 * PhilHealth 12 digits, SSS 10, Pag-IBIG 12, TIN 9 or 12; National ID, Passport and Driver's License: 6 to 20 letters or digits.
 */
function staff_clean_gov_id(string $type, $raw): array
{
    $s = is_string($raw) ? strtoupper(preg_replace('/[\s\-]/', '', $raw)) : '';
    if ($s === '') return ['', 'Government ID number is required.'];
    $digits = ['PhilHealth' => [12], 'SSS' => [10], 'Pag-IBIG' => [12], 'TIN' => [9, 12]];
    if (isset($digits[$type])) {
        if (!preg_match('/^\d+$/', $s) || !in_array(strlen($s), $digits[$type], true)) {
            return [$s, "$type number must be " . implode(' or ', $digits[$type]) . ' digits.'];
        }
        return [$s, null];
    }
    if (!preg_match('/^[A-Z0-9]{6,20}$/', $s)) return [$s, "$type number must be 6 to 20 letters or digits."];
    return [$s, null];
}

/** Password rule for new accounts: 10 to 100 characters with a lower case letter, an upper case letter, a digit and a symbol. */
function staff_password_error($password): ?string
{
    if (!is_string($password) || $password === '') return 'Password is required.';
    if (strlen($password) < 10 || strlen($password) > 100) return 'Password must be 10 to 100 characters.';
    if (!preg_match('/[a-z]/', $password) || !preg_match('/[A-Z]/', $password) || !preg_match('/\d/', $password) || !preg_match('/[^A-Za-z0-9]/', $password)) {
        return 'Password needs an upper case letter, a lower case letter, a digit and a symbol.';
    }
    return null;
}

/** Validate a registration body. Returns [clean values, errors by field]. Uniqueness is checked separately, inside the transaction. */
function staff_validate_registration(array $body): array
{
    $errors = [];
    $c = [];
    $c['full_name'] = v_name($body['full_name'] ?? null, 'Full name', $errors, 'full_name');
    $c['username'] = is_string($body['username'] ?? null) ? strtolower(trim($body['username'])) : '';
    if (!preg_match('/^[a-z0-9][a-z0-9._-]{2,29}$/', $c['username'])) {
        $errors['username'] = 'Username must be 3 to 30 characters: lower case letters, digits, dot, underscore or hyphen.';
    }
    $c['email'] = is_string($body['email'] ?? null) ? strtolower(trim($body['email'])) : '';
    if (strlen($c['email']) > 120 || !preg_match('/^[a-z0-9][a-z0-9._+-]*@occuaid-hospital\.ph$/', $c['email'])) {
        $errors['email'] = 'Use your hospital work email, which ends with ' . STAFF_EMAIL_DOMAIN . '.';
    }
    $c['employee_id'] = is_string($body['employee_id'] ?? null) ? strtoupper(trim($body['employee_id'])) : '';
    if (!preg_match('/^EMP-20\d{2}-\d{4}$/', $c['employee_id'])) {
        $errors['employee_id'] = 'Employee ID must look like EMP-2026-0001.';
    }
    $c['password'] = is_string($body['password'] ?? null) ? $body['password'] : '';
    if ($err = staff_password_error($body['password'] ?? null)) $errors['password'] = $err;

    $role = $body['role'] ?? ROLE_ADMITTING;
    $c['role'] = is_string($role) ? $role : '';
    if (!in_array($c['role'], ALL_ROLES, true)) $errors['role'] = 'Select a valid role.';

    $prc = $body['prc_license_no'] ?? null;
    $prc = is_string($prc) || is_int($prc) ? trim((string)$prc) : '';
    $exp = is_string($body['prc_expiry_date'] ?? null) ? trim($body['prc_expiry_date']) : '';
    $c['prc_license_no'] = $prc === '' ? null : $prc;
    $c['prc_expiry_date'] = $exp === '' ? null : $exp;
    $needsPrc = $c['role'] === ROLE_NURSE;
    if ($prc === '' && $needsPrc) $errors['prc_license_no'] = 'A Supervisor Nurse needs a PRC license number.';
    elseif ($prc !== '' && !preg_match('/^\d{7}$/', $prc)) $errors['prc_license_no'] = 'PRC license number must be 7 digits.';
    if ($exp === '' && ($needsPrc || $prc !== '')) {
        $errors['prc_expiry_date'] = 'PRC license expiry date is required.';
    } elseif ($exp !== '') {
        $d = DateTimeImmutable::createFromFormat('!Y-m-d', $exp, new DateTimeZone('Asia/Manila'));
        $bad = DateTimeImmutable::getLastErrors();
        if (!$d || ($bad && ($bad['warning_count'] || $bad['error_count'])) || $d->format('Y-m-d') !== $exp) {
            $errors['prc_expiry_date'] = 'Enter a valid expiry date (YYYY-MM-DD).';
        } elseif ($exp < occuaid_now_dt()->format('Y-m-d')) {
            $errors['prc_expiry_date'] = 'The PRC license has expired. Renew it before registering.';
        }
    }

    $type = $body['gov_id_type'] ?? null;
    $c['gov_id_type'] = is_string($type) ? trim($type) : '';
    if (!in_array($c['gov_id_type'], STAFF_GOV_ID_TYPES, true)) {
        $errors['gov_id_type'] = 'Select a government ID type.';
        $c['gov_id_number'] = '';
    } else {
        [$c['gov_id_number'], $err] = staff_clean_gov_id($c['gov_id_type'], $body['gov_id_number'] ?? null);
        if ($err) $errors['gov_id_number'] = $err;
    }

    $badge = $body['badge_rfid_uid'] ?? null;
    $badge = is_string($badge) ? strtoupper(preg_replace('/[\s:\-]/', '', $badge)) : '';
    if ($badge !== '' && !preg_match('/^[0-9A-F]{8,20}$/', $badge)) $errors['badge_rfid_uid'] = 'Badge UID must be 8 to 20 hex characters.';
    $c['badge_rfid_uid'] = $badge === '' ? null : $badge;
    $c['two_factor_enabled'] = !empty($body['two_factor_enabled']) && $body['two_factor_enabled'] !== 'false' && $body['two_factor_enabled'] !== '0' ? 1 : 0;
    return [$c, $errors];
}

/** Public staff row: gov ID masked, no password. */
function staff_public(array $u): array
{
    return [
        'id' => (int)$u['id'], 'employee_id' => $u['employee_id'], 'username' => $u['username'], 'full_name' => $u['full_name'],
        'email' => $u['email'], 'role' => $u['role'], 'status' => $u['status'], 'is_active' => (int)$u['is_active'] === 1,
        'prc_license_no' => $u['prc_license_no'], 'prc_expiry_date' => $u['prc_expiry_date'],
        'gov_id_type' => $u['gov_id_type'], 'gov_id_masked' => staff_mask_gov_id($u['gov_id_number']),
        'badge_rfid_uid' => $u['badge_rfid_uid'], 'two_factor_enabled' => (int)$u['two_factor_enabled'] === 1,
        'created_at' => $u['created_at'],
    ];
}

const STAFF_SELECT = 'SELECT id, employee_id, username, full_name, email, role, status, is_active, prc_license_no, prc_expiry_date,
                             gov_id_type, gov_id_number, badge_rfid_uid, two_factor_enabled, created_at FROM users';

function staff_register_key(): string
{
    return 'reg|' . auth_client_ip();
}

/** POST /api/register (public). Creates a pending account. */
function staff_register(PDO $db, array $body): array
{
    $now = occuaid_now_dt();
    $key = staff_register_key();
    $cutoff = $now->modify('-' . STAFF_REGISTER_WINDOW . ' seconds')->format('Y-m-d H:i:s');
    if ((int)q($db, 'SELECT COUNT(*) FROM login_attempts WHERE username = ? AND attempted_at >= ?', [$key, $cutoff])->fetchColumn() >= STAFF_REGISTER_MAX) {
        throw new HttpError(429, 'Too many registrations from this device. Try again later.', ['retry_after_seconds' => STAFF_REGISTER_WINDOW],
            ['Retry-After' => (string)STAFF_REGISTER_WINDOW]);
    }
    [$c, $errors] = staff_validate_registration($body);
    if ($errors) throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => $errors]);
    $hash = password_hash($c['password'], PASSWORD_DEFAULT);
    $stamp = $now->format('Y-m-d H:i:s');
    occuaid_tx($db, function () use ($db, $c, $hash, $stamp, $key, $cutoff) {
        $dups = [];
        if (q($db, 'SELECT id FROM users WHERE LOWER(username) = ?', [$c['username']])->fetch()) $dups['username'] = 'That username is already taken.';
        if (q($db, 'SELECT id FROM users WHERE LOWER(email) = ?', [$c['email']])->fetch()) $dups['email'] = 'That email is already registered.';
        if (q($db, 'SELECT id FROM users WHERE employee_id = ?', [$c['employee_id']])->fetch()) $dups['employee_id'] = 'That employee ID is already registered.';
        if ($c['badge_rfid_uid'] !== null && q($db, 'SELECT id FROM users WHERE badge_rfid_uid = ?', [$c['badge_rfid_uid']])->fetch()) {
            $dups['badge_rfid_uid'] = 'That badge is already registered.';
        }
        if ($dups) throw new HttpError(409, 'Some details are already registered.', ['errors' => $dups]);
        try {
            q($db, "INSERT INTO users (username, email, password_hash, full_name, role, is_active, created_at, employee_id, prc_license_no,
                                      prc_expiry_date, gov_id_type, gov_id_number, badge_rfid_uid, two_factor_enabled, status)
                    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')",
                [$c['username'], $c['email'], $hash, $c['full_name'], $c['role'], $stamp, $c['employee_id'], $c['prc_license_no'],
                    $c['prc_expiry_date'], $c['gov_id_type'], $c['gov_id_number'], $c['badge_rfid_uid'], $c['two_factor_enabled']]);
        } catch (PDOException $e) {
            if (occuaid_is_duplicate($e)) throw new HttpError(409, 'Some details are already registered.', ['errors' => ['username' => 'Those details are already registered.']]);
            throw $e;
        }
        $id = (int)$db->lastInsertId();
        q($db, 'INSERT INTO login_attempts (username, attempted_at) VALUES (?, ?)', [$key, $stamp]);
        q($db, 'DELETE FROM login_attempts WHERE username = ? AND attempted_at < ?', [$key, $cutoff]);
        occuaid_audit($db, ['id' => $id, 'username' => $c['username'], 'role' => $c['role'], 'employee_id' => $c['employee_id']],
            'REGISTER_STAFF', 'Staff ' . $c['employee_id'],
            'Registration submitted for ' . $c['employee_id'] . ' (requested role ' . $c['role'] . '). Gov ID ' . $c['gov_id_type'] . ' ' . staff_mask_gov_id($c['gov_id_number']) . '.',
            null, $stamp);
    });
    return ['ok' => true, 'status' => 'pending', 'message' => STAFF_REGISTERED_MESSAGE];
}

/** GET /api/admin/staff. Pending accounts first. Optional ?status=pending|active. */
function staff_list(PDO $db, array $query): array
{
    $status = is_string($query['status'] ?? null) ? trim($query['status']) : '';
    if ($status !== '' && !in_array($status, ['pending', 'active'], true)) {
        throw new HttpError(422, 'Unknown status filter.', ['errors' => ['status' => 'Use pending or active.']]);
    }
    $sql = STAFF_SELECT . ($status !== '' ? ' WHERE status = ?' : '') . " ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id";
    return array_map('staff_public', q($db, $sql, $status !== '' ? [$status] : [])->fetchAll());
}

function staff_pending_locked(PDO $db, int $id): array
{
    $u = q($db, STAFF_SELECT . ' WHERE id = ?' . occuaid_lock_clause(), [$id])->fetch();
    if (!$u) throw new HttpError(404, 'Staff account not found.');
    if ($u['status'] !== 'pending') throw new HttpError(409, 'Only pending registrations can be approved or rejected.');
    return $u;
}

function staff_approve(PDO $db, array $admin, int $id): array
{
    occuaid_tx($db, function () use ($db, $admin, $id) {
        $u = staff_pending_locked($db, $id);
        q($db, "UPDATE users SET status = 'active', is_active = 1 WHERE id = ?", [$id]);
        occuaid_audit($db, $admin, 'APPROVE_STAFF', 'Staff ' . $u['employee_id'], 'Approved ' . $u['employee_id'] . ' as ' . $u['role'] . '.');
    });
    return staff_public(q($db, STAFF_SELECT . ' WHERE id = ?', [$id])->fetch());
}

/** Rejecting deletes the pending account, so the employee ID and email can be used again. The audit rows stay. */
function staff_reject(PDO $db, array $admin, int $id): array
{
    occuaid_tx($db, function () use ($db, $admin, $id) {
        $u = staff_pending_locked($db, $id);
        q($db, 'DELETE FROM users WHERE id = ?', [$id]);
        occuaid_audit($db, $admin, 'REJECT_STAFF', 'Staff ' . $u['employee_id'], 'Rejected the registration of ' . $u['employee_id'] . '.');
    });
    return ['ok' => true, 'result' => 'rejected'];
}

/**
 * POST /api/auth/badge (public, demo environment only). Quick Tap helper: resolves a badge UID to a username so the
 * sign-in form can pre-fill it. It never signs anyone in and never returns a password or session.
 */
function staff_badge_lookup(PDO $db, array $body): array
{
    if (!demo_env_is_demo()) throw new HttpError(403, 'Quick Tap is available in the demo environment only.');
    $uid = is_string($body['uid'] ?? null) ? strtoupper(preg_replace('/[\s:\-]/', '', $body['uid'])) : '';
    $u = $uid === '' || !preg_match('/^[0-9A-F]{8,20}$/', $uid) ? false
        : q($db, "SELECT username FROM users WHERE badge_rfid_uid = ? AND status = 'active' AND is_active = 1", [$uid])->fetch();
    if (!$u) throw new HttpError(404, 'Badge not recognised.');
    return ['username' => $u['username']];
}
