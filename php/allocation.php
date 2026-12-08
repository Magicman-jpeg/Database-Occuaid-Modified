<?php
// Placement rules. Room first: the nurse picks an eligible room, then a vacant
// bed inside it. Hard blocks can never be overridden. Warnings need an
// explicit confirmation that carries the exact warning codes.

const KID_AGE_CUTOFF = 13;

function alloc_age(string $birthDate): int
{
    $tz = new DateTimeZone('Asia/Manila');
    $b = new DateTimeImmutable($birthDate, $tz);
    return (int)$b->diff(occuaid_now_dt())->y;
}

/** The ward kind that matches this patient's sex and age. */
function alloc_expected_ward(array $patient): string
{
    $kid = alloc_age($patient['birth_date']) < KID_AGE_CUTOFF;
    if ($patient['sex'] === 'F') return $kid ? 'GIRL_KID' : 'FEMALE';
    return $kid ? 'BOY_KID' : 'MALE';
}

/**
 * Warnings for putting $patient in $room. $room needs category, ward_kind,
 * room_number, type_name. $occupants are the other patients now in the room.
 * Returns [['code'=>..., 'message'=>...], ...] sorted by code.
 */
function alloc_warnings(array $patient, array $room, array $occupants): array
{
    $w = [];
    $cat = $room['category'];
    $contagious = (int)$patient['is_contagious'] === 1;
    $critical = (int)$patient['is_critical'] === 1;
    $label = $room['room_number'] . ' (' . $room['type_name'] . ')';

    if ($contagious) {
        if ($cat !== 'ISOLATION' && $cat !== 'PRIVATE') {
            $w['CONTAGIOUS_NOT_ISOLATED'] = 'Patient is contagious. Isolation or Private rooms are advised, and ' . $label . ' is neither.';
        }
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
        if ($cat === 'ISOLATION') {
            $w['NOT_CONTAGIOUS_IN_ISOLATION'] = 'Patient is not contagious. Isolation rooms are kept for contagious patients.';
        }
    }

    if ($critical && $cat !== 'ICU') {
        $w['CRITICAL_NOT_ICU'] = 'Patient is critical. An ICU room is advised, and ' . $label . ' is not an ICU.';
    }
    if (!$critical && $cat === 'ICU') {
        $w['NON_CRITICAL_IN_ICU'] = 'Patient is not critical. ICU rooms are reserved for critical patients.';
    }

    if ($cat === 'WARD' && $room['ward_kind'] !== null) {
        $expected = alloc_expected_ward($patient);
        if ($room['ward_kind'] !== $expected) {
            $names = ['MALE' => 'Male Ward', 'FEMALE' => 'Female Ward', 'GIRL_KID' => 'Girl Kid Ward', 'BOY_KID' => 'Boy Kid Ward'];
            $w['WARD_MISMATCH'] = 'Patient (' . ($patient['sex'] === 'F' ? 'female' : 'male') . ', age ' . alloc_age($patient['birth_date'])
                . ') belongs in a ' . $names[$expected] . ', and ' . $room['room_number'] . ' is a ' . $names[$room['ward_kind']] . '.';
        }
    }

    ksort($w);
    $out = [];
    foreach ($w as $code => $message) $out[] = ['code' => $code, 'message' => $message];
    return $out;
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
    $type = q($db, 'SELECT name AS type_name, category, ward_kind FROM room_types WHERE id = ?', [$room['room_type_id']])->fetch();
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
