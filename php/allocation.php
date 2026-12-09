<?php
// Placement rules. Room first: the nurse picks an eligible room, then a vacant
// bed inside it. Hard blocks can never be overridden. Warnings need an
// explicit confirmation that carries the exact warning codes.

// A stable patient aged 18 or younger uses only the sex-matched Pediatric Ward (or Private/Semi-Private); 19 and older never use a pediatric ward.
const KID_MAX_AGE = 18;

/** Whole years of age today in Asia/Manila calendar terms (the birthday itself counts as the new age). */
function alloc_age(string $birthDate): int
{
    $tz = new DateTimeZone('Asia/Manila');
    $b = new DateTimeImmutable($birthDate, $tz);
    return (int)$b->diff(occuaid_now_dt())->y;
}

const ALLOC_WARD_NAMES = ['MALE' => 'Male Ward', 'FEMALE' => 'Female Ward', 'GIRL_KID' => 'Female Pediatric Ward', 'BOY_KID' => 'Male Pediatric Ward'];

/**
 * ICU kind from the room type configuration, never from the room's own bed count:
 * category ICU with room_types.default_beds 1 is the single-bed ICU, 3 is the three-bed ICU.
 * Returns 'SINGLE', 'THREE' or null (not an ICU, or an ICU type the policy does not know).
 */
function alloc_icu_kind(array $room): ?string
{
    if ($room['category'] !== 'ICU') return null;
    $beds = (int)($room['type_default_beds'] ?? 0);
    return $beds === 1 ? 'SINGLE' : ($beds === 3 ? 'THREE' : null);
}

/**
 * Hard blocks: reasons this patient may never be placed in $room. Empty means permitted.
 * $patient needs sex, birth_date, is_contagious, is_critical (the candidate condition on a move).
 *   Stable (neither flag): Private, Semi-Private, and the sex-matched ward: the sex-matched Pediatric
 *     Ward up to age 18, the adult ward of that sex from age 19. Never the other.
 *   The rule keys on room_types.ward_kind (MALE, FEMALE, GIRL_KID, BOY_KID), never on display names.
 *   Critical only: ICU three-bed and Private.
 *   Contagious only: Isolation and Private.
 *   Both: ICU single-bed and Private.
 * Wards must always match the patient's sex.
 */
function alloc_blocks(array $patient, array $room): array
{
    $cat = $room['category'];
    $contagious = (int)$patient['is_contagious'] === 1;
    $critical = (int)$patient['is_critical'] === 1;
    $label = $room['room_number'] . ' (' . $room['type_name'] . ')';
    $b = [];

    if ($contagious && $critical) {
        $ok = $cat === 'PRIVATE' || alloc_icu_kind($room) === 'SINGLE';
        $need = 'ICU single-bed or Private rooms only';
        $what = 'contagious and critical';
    } elseif ($critical) {
        $ok = $cat === 'PRIVATE' || alloc_icu_kind($room) === 'THREE';
        $need = 'ICU three-bed or Private rooms only';
        $what = 'critical';
    } elseif ($contagious) {
        $ok = $cat === 'PRIVATE' || $cat === 'ISOLATION';
        $need = 'Isolation or Private rooms only';
        $what = 'contagious';
    } else {
        $ok = in_array($cat, ['PRIVATE', 'SEMI_PRIVATE', 'WARD'], true);
        $need = 'Private, Semi-Private or ward rooms only';
        $what = 'stable';
    }
    if (!$ok) $b[] = 'This patient is ' . $what . ' (' . $need . '), so ' . $label . ' is not permitted.';

    if ($cat === 'WARD' && $room['ward_kind'] !== null) {
        $wardSex = in_array($room['ward_kind'], ['FEMALE', 'GIRL_KID'], true) ? 'F' : 'M';
        if ($wardSex !== $patient['sex']) {
            $b[] = $label . ' is a ' . strtolower(ALLOC_WARD_NAMES[$room['ward_kind']]) . ' and this patient is '
                . ($patient['sex'] === 'F' ? 'female' : 'male') . '. Wards must match the patient\'s sex.';
        } else {
            $age = alloc_age($patient['birth_date']);
            $pediatricWard = in_array($room['ward_kind'], ['GIRL_KID', 'BOY_KID'], true);
            if ($pediatricWard && $age > KID_MAX_AGE) {
                $b[] = $label . ' is a pediatric ward for patients aged ' . KID_MAX_AGE . ' and under, and this patient is ' . $age . '.';
            } elseif (!$pediatricWard && !$contagious && !$critical && $age <= KID_MAX_AGE) {
                $own = $patient['sex'] === 'F' ? ALLOC_WARD_NAMES['GIRL_KID'] : ALLOC_WARD_NAMES['BOY_KID'];
                $b[] = $label . ' is an adult ward. Patients aged ' . KID_MAX_AGE . ' and under use the ' . $own . ', Private or Semi-Private rooms, and this patient is ' . $age . '.';
            }
        }
    }
    return $b;
}

/**
 * Warnings (judgment calls) for putting $patient in a room that is not blocked.
 * $room needs room_number. $occupants are the other
 * patients now in the room. Returns [['code'=>..., 'message'=>...], ...] sorted by code.
 */
function alloc_warnings(array $patient, array $room, array $occupants): array
{
    $w = [];
    $contagious = (int)$patient['is_contagious'] === 1;

    if ($contagious) {
        foreach ($occupants as $o) {
            if ((int)$o['is_contagious'] !== 1) {
                $w['CONTAGIOUS_WITH_NON_CONTAGIOUS'] = 'Room ' . $room['room_number'] . ' already has a non-contagious patient.';
                break;
            }
        }
    } else {
        foreach ($occupants as $o) {
            if ((int)$o['is_contagious'] === 1) {
                $w['NON_CONTAGIOUS_WITH_CONTAGIOUS'] = 'Room ' . $room['room_number'] . ' holds a contagious patient.';
                break;
            }
        }
    }

    ksort($w);
    $out = [];
    foreach ($w as $code => $message) $out[] = ['code' => $code, 'message' => $message];
    return $out;
}

/** Throw 409 placement_blocked when a hard block applies. Nothing is changed. */
function alloc_require_permitted(array $patient, array $room): void
{
    $blocks = alloc_blocks($patient, $room);
    if ($blocks) {
        throw new HttpError(409, implode(' ', $blocks), ['code' => 'placement_blocked', 'blocked' => true, 'reasons' => $blocks]);
    }
}

/** Throw 409 requires_confirmation unless the body confirms exactly these warnings. */
function alloc_require_confirmation(array $warnings, array $body): void
{
    if (!$warnings) return;
    $codes = array_column($warnings, 'code');
    $given = $body['warning_codes'] ?? null;
    if (($body['confirm_warnings'] ?? false) === true && is_array($given)) {
        $given = array_values(array_unique(array_filter($given, 'is_string')));
        sort($given);
        if ($given === $codes) return;
    }
    throw new HttpError(409, 'confirmation_required', [
        'message' => 'Review the warnings and confirm to continue.',
        'requires_confirmation' => true,
        'warnings' => $warnings,
    ]);
}

/**
 * Lock and validate the target room and bed. Hard blocks throw 409/404.
 * Returns [room, bed, occupants]. Must run inside a transaction.
 * $exceptAdmission is the admission being placed (its own old bed is ignored).
 */
function alloc_lock_target(PDO $db, int $roomId, int $bedId, int $exceptAdmission): array
{
    $lock = occuaid_lock_clause();
    $room = q($db, 'SELECT id, room_number, room_type_id, is_maintenance, is_active FROM rooms WHERE id = ?' . $lock, [$roomId])->fetch();
    if (!$room) throw new HttpError(404, 'Room not found.');
    if ((int)$room['is_active'] !== 1) throw new HttpError(409, 'Room ' . $room['room_number'] . ' has been removed and cannot accept patients.');
    if ((int)$room['is_maintenance'] === 1) {
        throw new HttpError(409, 'Room ' . $room['room_number'] . ' is under maintenance and cannot accept patients. Choose another room.');
    }
    $type = q($db, 'SELECT name AS type_name, category, ward_kind, default_beds AS type_default_beds FROM room_types WHERE id = ?', [$room['room_type_id']])->fetch();
    $room = array_merge($room, $type);

    $bed = q($db, 'SELECT id, room_id, bed_number FROM beds WHERE id = ?' . $lock, [$bedId])->fetch();
    if (!$bed) throw new HttpError(404, 'Bed not found.');
    if ((int)$bed['room_id'] !== $roomId) {
        throw new HttpError(409, 'That bed is not in room ' . $room['room_number'] . '. Select a bed from the selected room.');
    }
    $taken = q($db, "SELECT id FROM placements WHERE bed_id = ? AND status = 'ACTIVE'" . $lock, [$bedId])->fetch();
    if ($taken) {
        throw new HttpError(409, 'Bed ' . $bed['bed_number'] . ' in room ' . $room['room_number'] . ' is already occupied. Choose another bed.');
    }

    $occupants = q($db, "SELECT p.id, p.birth_date, p.sex, p.is_contagious, p.is_critical
                           FROM placements pl
                           JOIN admissions a ON a.id = pl.admission_id
                           JOIN patients p ON p.id = a.patient_id
                          WHERE pl.room_id = ? AND pl.status = 'ACTIVE' AND pl.admission_id <> ?" . $lock,
        [$roomId, $exceptAdmission])->fetchAll();
    return [$room, $bed, $occupants];
}
