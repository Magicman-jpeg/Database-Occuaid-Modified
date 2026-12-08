<?php
// Input validation. The same rules are mirrored in the browser (public/app.js).

function v_name($value, string $label, array &$errors, string $field): string
{
    $s = is_string($value) ? trim(preg_replace('/\s+/u', ' ', $value)) : '';
    if ($s === '') {
        $errors[$field] = $label . ' is required.';
    } elseif (mb_strlen($s) > 60) {
        $errors[$field] = $label . ' must be 60 characters or fewer.';
    } elseif (!preg_match('/^[\p{L}\p{M}][\p{L}\p{M}\' \x{2019}.\-]*$/u', $s)) {
        $errors[$field] = $label . ' may contain letters, spaces, periods, hyphens and apostrophes only.';
    }
    return $s;
}

/** Normalise a Philippine mobile number to 09XXXXXXXXX, or null when invalid. */
function v_contact($value): ?string
{
    if (!is_string($value) && !is_int($value)) return null;
    $s = preg_replace('/[\s\-().]/', '', trim((string)$value));
    if ($s === '' || !preg_match('/^\+?\d+$/', $s)) return null;
    if (preg_match('/^09(\d{9})$/', $s, $m)) return '09' . $m[1];
    if (preg_match('/^\+?639(\d{9})$/', $s, $m)) return '09' . $m[1];
    return null;
}

function v_birth_date($value, array &$errors): string
{
    $s = is_string($value) ? trim($value) : '';
    if ($s === '') {
        $errors['birth_date'] = 'Birth date is required.';
        return '';
    }
    $tz = new DateTimeZone('Asia/Manila');
    $d = DateTimeImmutable::createFromFormat('!Y-m-d', $s, $tz);
    $bad = DateTimeImmutable::getLastErrors();
    if (!$d || ($bad && ($bad['warning_count'] || $bad['error_count'])) || $d->format('Y-m-d') !== $s) {
        $errors['birth_date'] = 'Enter a valid birth date (YYYY-MM-DD).';
    } elseif ($s > occuaid_now_dt()->format('Y-m-d')) {
        $errors['birth_date'] = 'Birth date cannot be in the future.';
    } elseif ($s < '1900-01-01') {
        $errors['birth_date'] = 'Birth date cannot be before 1900.';
    }
    return $s;
}

function v_flag(array $body, string $key, array &$errors): int
{
    if (!array_key_exists($key, $body) || $body[$key] === null) return 0;
    $v = $body[$key];
    if ($v === true || $v === 1 || $v === '1' || $v === 'true') return 1;
    if ($v === false || $v === 0 || $v === '0' || $v === 'false' || $v === '') return 0;
    $errors[$key] = 'Must be true or false.';
    return 0;
}

/** Validate a registration body. Returns [clean values, errors by field]. */
function validate_registration(array $body): array
{
    $errors = [];
    $clean = [
        'first_name' => v_name($body['first_name'] ?? null, 'First name', $errors, 'first_name'),
        'last_name' => v_name($body['last_name'] ?? null, 'Last name', $errors, 'last_name'),
        'birth_date' => v_birth_date($body['birth_date'] ?? null, $errors),
    ];

    $sex = $body['sex'] ?? null;
    $sexNorm = is_string($sex) ? strtolower(trim($sex)) : '';
    if (in_array($sexNorm, ['male', 'm'], true)) {
        $clean['sex'] = 'M';
    } elseif (in_array($sexNorm, ['female', 'f'], true)) {
        $clean['sex'] = 'F';
    } else {
        $clean['sex'] = '';
        $errors['sex'] = 'Select Male or Female.';
    }

    $raw = $body['contact_number'] ?? null;
    if ($raw === null || (is_string($raw) && trim($raw) === '')) {
        $clean['contact_number'] = '';
        $errors['contact_number'] = 'Contact number is required.';
    } else {
        $contact = v_contact($raw);
        $clean['contact_number'] = $contact ?? '';
        if ($contact === null) {
            $errors['contact_number'] = 'Enter a valid mobile number, for example 09171234567. Digits only.';
        }
    }

    $clean['is_contagious'] = v_flag($body, 'is_contagious', $errors);
    $clean['is_critical'] = v_flag($body, 'is_critical', $errors);
    return [$clean, $errors];
}

function v_positive_int($value): ?int
{
    if (is_int($value)) return $value > 0 ? $value : null;
    if (is_string($value) && preg_match('/^[1-9]\d{0,9}$/', $value)) return (int)$value;
    return null;
}

function v_amenities($value, array &$errors, string $field = 'amenities'): string
{
    $s = is_string($value) ? trim(preg_replace('/\s+/u', ' ', $value)) : '';
    if (!is_string($value)) {
        $errors[$field] = 'Amenities must be text.';
    } elseif (mb_strlen($s) > 255) {
        $errors[$field] = 'Amenities must be 255 characters or fewer.';
    }
    return $s;
}
