<?php
// Patient registration and the admission workflow:
// register -> AWAITING_PLACEMENT -> assign -> (move)* -> discharge.

function patient_public(array $p): array
{
    return [
        'id' => (int)$p['id'],
        'patient_code' => patient_code((int)$p['id']),
        'first_name' => $p['first_name'],
        'last_name' => $p['last_name'],
        'birth_date' => $p['birth_date'],
        'age' => alloc_age($p['birth_date']),
        'sex' => $p['sex'] === 'F' ? 'Female' : 'Male',
        'contact_number' => $p['contact_number'],
        'is_contagious' => (bool)(int)$p['is_contagious'],
        'is_critical' => (bool)(int)$p['is_critical'],
    ];
}

/** Display Patient ID: the numeric id, zero-padded to six digits ("P-000123"). */
function patient_code(int $id): string
{
    return 'P-' . str_pad((string)$id, 6, '0', STR_PAD_LEFT);
}

const DUPLICATE_WARNING = 'A patient with the same name and date of birth already exists. Please verify whether this is an existing patient or a different individual.';

function patients_register(PDO $db, array $user, array $body): array
{
    [$c, $errors] = validate_registration($body);
    $resolution = $body['resolution'] ?? null;
    $existingId = null;
    if ($resolution !== null && $resolution !== 'existing' && $resolution !== 'new') {
        $errors['resolution'] = 'Resolution must be "existing" or "new".';
    } elseif ($resolution === 'existing') {
        $existingId = v_positive_int($body['existing_patient_id'] ?? null);
        if (!$existingId) $errors['existing_patient_id'] = 'Select the existing patient.';
    } elseif ($resolution === 'new' && ($body['existing_patient_id'] ?? null) !== null && $body['existing_patient_id'] !== '') {
        // A new patient never carries an existing patient id: reject the contradiction instead of guessing.
        $errors['existing_patient_id'] = 'Registering as a new patient cannot include an existing patient ID.';
    }
    if ($errors) throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => $errors]);
    $lock = occuaid_lock_clause();

    // A brand-new patient has no row to lock, so serialise registrations of the same
    // identity (first name, last name, birth date) with a named lock on MySQL (SQLite writers are already serialised).
    $name = 'occuaid-reg-' . sha1(mb_strtolower($c['first_name'] . '|' . $c['last_name']) . '|' . $c['birth_date']);
    $locked = false;
    if (occuaid_driver() === 'mysql') {
        $locked = (int)q($db, 'SELECT GET_LOCK(?, 10)', [$name])->fetchColumn() === 1;
        if (!$locked) throw new HttpError(503, 'Registration is busy. Try again.');
    }
    try {
        return patients_register_locked($db, $user, $c, $resolution, $existingId, $lock);
    } finally {
        if ($locked) q($db, 'SELECT RELEASE_LOCK(?)', [$name])->fetch();
    }
}

/** Patients with the same first name, last name and birth date (trimmed, case-insensitive). Contact number is ignored. */
function patients_find_matches(PDO $db, array $c): array
{
    $first = mb_strtolower(trim($c['first_name']));
    $last = mb_strtolower(trim($c['last_name']));
    $out = [];
    foreach (q($db, 'SELECT * FROM patients WHERE birth_date = ? ORDER BY id', [$c['birth_date']])->fetchAll() as $cand) {
        if (mb_strtolower(trim($cand['first_name'])) === $first && mb_strtolower(trim($cand['last_name'])) === $last) $out[] = $cand;
    }
    return $out;
}

function patients_match_public(PDO $db, array $p): array
{
    $open = q($db, "SELECT COUNT(*) FROM admissions WHERE patient_id = ? AND status <> 'DISCHARGED'", [(int)$p['id']])->fetchColumn();
    return [
        'patient_id' => patient_code((int)$p['id']),
        'id' => (int)$p['id'],
        'first_name' => $p['first_name'],
        'last_name' => $p['last_name'],
        'birth_date' => $p['birth_date'],
        'contact_number' => $p['contact_number'],
        'has_open_admission' => (int)$open > 0,
    ];
}

function patients_register_locked(PDO $db, array $user, array $c, ?string $resolution, ?int $existingId, string $lock): array
{
    return occuaid_tx($db, function () use ($db, $user, $c, $resolution, $existingId, $lock) {
        $now = occuaid_now();
        $matches = patients_find_matches($db, $c);

        if ($matches && $resolution === null) {
            throw new HttpError(409, DUPLICATE_WARNING, [
                'code' => 'duplicate_patient',
                'requires_resolution' => true,
                'warning' => DUPLICATE_WARNING,
                'matches' => array_map(fn($m) => patients_match_public($db, $m), $matches),
            ]);
        }

        $existing = false;
        if ($resolution === 'existing') {
            // The id must be one of the matches for this exact name and birth date. Anything else is a forged request.
            $match = null;
            foreach ($matches as $m) if ((int)$m['id'] === $existingId) $match = $m;
            if (!$match) {
                throw new HttpError(422, 'The selected patient does not match this name and date of birth.', ['errors' => ['existing_patient_id' => 'Select one of the listed patients.']]);
            }
            $patientId = (int)$match['id'];
            q($db, 'SELECT id FROM patients WHERE id = ?' . $lock, [$patientId])->fetch();
            $open = q($db, "SELECT id FROM admissions WHERE patient_id = ? AND status <> 'DISCHARGED'" . $lock, [$patientId])->fetch();
            if ($open) {
                throw new HttpError(409, 'duplicate_active', [
                    'code' => 'duplicate_active',
                    'message' => $match['first_name'] . ' ' . $match['last_name'] . ' (' . patient_code($patientId) . ') already has an open admission. Discharge it before admitting this patient again.',
                    'patient' => patient_public($match),
                    'admission_id' => (int)$open['id'],
                ]);
            }
            // Name and birth date never change. Contact, sex and the condition flags come from this form.
            q($db, 'UPDATE patients SET contact_number = ?, sex = ?, is_contagious = ?, is_critical = ? WHERE id = ?',
                [$c['contact_number'], $c['sex'], $c['is_contagious'], $c['is_critical'], $patientId]);
            $existing = true;
        } else {
            q($db, 'INSERT INTO patients (first_name, last_name, birth_date, sex, contact_number, is_contagious, is_critical, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [$c['first_name'], $c['last_name'], $c['birth_date'], $c['sex'], $c['contact_number'],
                    $c['is_contagious'], $c['is_critical'], $now]);
            $patientId = (int)$db->lastInsertId();
        }

        try {
            q($db, "INSERT INTO admissions (patient_id, admitted_at, status, discharged_at, created_by)
                    VALUES (?, ?, 'AWAITING_PLACEMENT', NULL, ?)", [$patientId, $now, $user['id']]);
            $admissionId = (int)$db->lastInsertId();
            q($db, "INSERT INTO placements (admission_id, bed_id, room_id, status, placed_at, ended_at, created_by)
                    VALUES (?, NULL, NULL, 'AWAITING_PLACEMENT', ?, NULL, ?)", [$admissionId, $now, $user['id']]);
        } catch (PDOException $e) {
            if (occuaid_is_duplicate($e)) {
                throw new HttpError(409, 'duplicate_active', ['code' => 'duplicate_active', 'message' => 'This patient already has an open admission.']);
            }
            throw $e;
        }
        $code = patient_code($patientId);
        occuaid_audit($db, $user, 'ADMIT_PATIENT', "Patient $code",
            ($existing ? "Readmitted $code" : "Admitted $code") . ' (awaiting placement).', null, $now);
        $patient = q($db, 'SELECT * FROM patients WHERE id = ?', [$patientId])->fetch();
        return [
            'patient' => patient_public($patient),
            'patient_id' => $patientId,
            'patient_code' => patient_code($patientId),
            'admission_id' => $admissionId,
            'status' => 'AWAITING_PLACEMENT',
            'admitted_at' => $now,
            'admissions_count' => (int)q($db, 'SELECT COUNT(*) FROM admissions WHERE patient_id = ?', [$patientId])->fetchColumn(),
            'existing_patient' => $existing,
        ];
    });
}

const ADMISSION_SELECT = "
    SELECT a.id AS admission_id, a.patient_id, a.status, a.admitted_at, a.discharged_at,
           p.id, p.first_name, p.last_name, p.birth_date, p.sex, p.contact_number, p.is_contagious, p.is_critical,
           (SELECT COUNT(*) FROM admissions x WHERE x.patient_id = p.id) AS admissions_count,
           pl.room_id, pl.bed_id, pl.placed_at, r.room_number, b.bed_number, rt.name AS room_type,
           (SELECT COUNT(*) FROM placements m WHERE m.admission_id = a.id AND m.status = 'MOVED') AS moved_count,
           (SELECT MAX(y.placed_at) FROM placements y WHERE y.admission_id = a.id) AS last_placed,
           (SELECT MAX(y.ended_at) FROM placements y WHERE y.admission_id = a.id) AS last_ended
      FROM admissions a
      JOIN patients p ON p.id = a.patient_id
      LEFT JOIN placements pl ON pl.admission_id = a.id AND pl.status = 'ACTIVE'
      LEFT JOIN rooms r ON r.id = pl.room_id
      LEFT JOIN beds b ON b.id = pl.bed_id
      LEFT JOIN room_types rt ON rt.id = r.room_type_id";

function admission_public(array $row): array
{
    return [
        'id' => (int)$row['admission_id'],
        'status' => $row['status'],
        'admitted_at' => $row['admitted_at'],
        'discharged_at' => $row['discharged_at'],
        'admissions_count' => (int)$row['admissions_count'],
        'patient' => patient_public($row),
        'room_id' => $row['room_id'] === null ? null : (int)$row['room_id'],
        'bed_id' => $row['bed_id'] === null ? null : (int)$row['bed_id'],
        'room_number' => $row['room_number'],
        'bed_number' => $row['bed_number'] === null ? null : (int)$row['bed_number'],
        'room_type' => $row['room_type'],
        'placed_at' => $row['room_id'] === null ? null : $row['placed_at'],
        'moved_count' => (int)$row['moved_count'],
        'last_activity' => max($row['admitted_at'], (string)$row['discharged_at'], (string)$row['last_placed'], (string)$row['last_ended']),
    ];
}

function admissions_list(PDO $db, array $query): array
{
    $status = isset($query['status']) && is_string($query['status']) ? strtoupper(trim($query['status'])) : '';
    $params = [];
    $where = '';
    if ($status !== '') {
        if (!in_array($status, ['AWAITING_PLACEMENT', 'ADMITTED', 'DISCHARGED'], true)) {
            throw new HttpError(422, 'Unknown status filter.', ['errors' => ['status' => 'Use AWAITING_PLACEMENT, ADMITTED or DISCHARGED.']]);
        }
        $where = ' WHERE a.status = ?';
        $params[] = $status;
    }
    $rows = array_map('admission_public', q($db, ADMISSION_SELECT . $where, $params)->fetchAll());
    usort($rows, fn($a, $b) => [$b['last_activity'], $b['id']] <=> [$a['last_activity'], $a['id']]);
    return $rows;
}

function patients_list(PDO $db, array $query): array
{
    $rows = [];
    foreach (q($db, ADMISSION_SELECT . ' WHERE a.id = (SELECT MAX(z.id) FROM admissions z WHERE z.patient_id = p.id)')->fetchAll() as $r) {
        $adm = admission_public($r);
        $p = $adm['patient'];
        $p['admissions_count'] = $adm['admissions_count'];
        $p['status'] = $adm['status'];
        $p['admission_id'] = $adm['id'];
        $p['admitted_at'] = $adm['admitted_at'];
        $p['discharged_at'] = $adm['discharged_at'];
        $p['room_number'] = $adm['room_number'];
        $p['bed_number'] = $adm['bed_number'];
        $p['last_activity'] = $adm['last_activity'];
        $rows[] = $p;
    }
    $needle = isset($query['q']) && is_string($query['q']) ? mb_strtolower(trim($query['q'])) : '';
    $status = isset($query['status']) && is_string($query['status']) ? strtoupper(trim($query['status'])) : '';
    $rows = array_filter($rows, function ($p) use ($needle, $status) {
        if ($status !== '' && $p['status'] !== $status) return false;
        if ($needle === '') return true;
        $hay = mb_strtolower($p['first_name'] . ' ' . $p['last_name'] . ' ' . $p['contact_number']);
        return mb_strpos($hay, $needle) !== false;
    });
    usort($rows, fn($a, $b) => [$b['last_activity'], $b['id']] <=> [$a['last_activity'], $a['id']]);
    return array_values($rows);
}

// ------------------------------------------------------------ nurse workflow

function parse_target(array $body): array
{
    $errors = [];
    $roomId = v_positive_int($body['room_id'] ?? null);
    $bedId = v_positive_int($body['bed_id'] ?? null);
    if (!$roomId) $errors['room_id'] = 'Select a room first.';
    if (!$bedId) $errors['bed_id'] = ($roomId ? 'Select a vacant bed in the room.' : 'Select a room before selecting a bed.');
    if ($errors) throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => $errors]);
    return [$roomId, $bedId];
}

function admission_lock(PDO $db, int $id): array
{
    $adm = q($db, 'SELECT id, patient_id, status FROM admissions WHERE id = ?' . occuaid_lock_clause(), [$id])->fetch();
    if (!$adm) throw new HttpError(404, 'Admission not found.');
    return $adm;
}

function admission_result(PDO $db, int $id): array
{
    $row = q($db, ADMISSION_SELECT . ' WHERE a.id = ?', [$id])->fetch();
    return admission_public($row);
}

function race_lost(PDOException $e): HttpError
{
    return new HttpError(409, 'That bed was just taken by another request. Choose another bed.');
}

function admissions_assign(PDO $db, array $user, int $id, array $body): array
{
    [$roomId, $bedId] = parse_target($body);
    occuaid_tx($db, function () use ($db, $user, $id, $roomId, $bedId, $body) {
        $adm = admission_lock($db, $id);
        if ($adm['status'] !== 'AWAITING_PLACEMENT') {
            throw new HttpError(409, 'Only admissions awaiting placement can be assigned. Use move for admitted patients.');
        }
        $patient = q($db, 'SELECT * FROM patients WHERE id = ?', [$adm['patient_id']])->fetch();
        [$room, $bed, $occupants] = alloc_lock_target($db, $roomId, $bedId, $id);
        alloc_require_permitted($patient, $room);
        alloc_require_confirmation(alloc_warnings($patient, $room, $occupants), $body);
        $now = occuaid_now();
        try {
            $n = q($db, "UPDATE placements SET bed_id = ?, room_id = ?, status = 'ACTIVE', placed_at = ?, created_by = ?, is_contagious = ?, is_critical = ?
                          WHERE admission_id = ? AND status = 'AWAITING_PLACEMENT'",
                [$bedId, $roomId, $now, $user['id'], (int)$patient['is_contagious'], (int)$patient['is_critical'], $id])->rowCount();
            if ($n !== 1) throw new HttpError(409, 'Admission is no longer awaiting placement.');
            q($db, "UPDATE admissions SET status = 'ADMITTED' WHERE id = ?", [$id]);
        } catch (PDOException $e) {
            if (occuaid_is_duplicate($e)) throw race_lost($e);
            throw $e;
        }
        $code = patient_code((int)$adm['patient_id']);
        occuaid_audit($db, $user, 'ASSIGN_ROOM', "Patient $code", "Assigned $code to room " . $room['room_number'] . ' bed ' . $bed['bed_number'] . '.', null, $now);
    });
    return admission_result($db, $id);
}

function admissions_move(PDO $db, array $user, int $id, array $body): array
{
    [$roomId, $bedId] = parse_target($body);
    // Reassessment: the move carries the patient's condition, validated like registration.
    $errors = [];
    [$contagious, $critical] = v_condition($body, $errors);
    if ($errors) throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => $errors]);
    occuaid_tx($db, function () use ($db, $user, $id, $roomId, $bedId, $body, $contagious, $critical) {
        $adm = admission_lock($db, $id);
        if ($adm['status'] !== 'ADMITTED') {
            throw new HttpError(409, 'Only admitted patients can be moved.');
        }
        $cur = q($db, "SELECT id, bed_id FROM placements WHERE admission_id = ? AND status = 'ACTIVE'" . occuaid_lock_clause(), [$id])->fetch();
        if (!$cur) throw new HttpError(409, 'Admission has no active placement.');
        $from = q($db, 'SELECT r.room_number, b.bed_number FROM beds b JOIN rooms r ON r.id = b.room_id WHERE b.id = ?', [$cur['bed_id']])->fetch();
        if ((int)$cur['bed_id'] === $bedId) throw new HttpError(409, 'The patient is already in that bed.');
        $patient = q($db, 'SELECT * FROM patients WHERE id = ?', [$adm['patient_id']])->fetch();
        // Validate against the candidate condition, then save it. A rejected move changes nothing.
        $patient['is_contagious'] = $contagious;
        $patient['is_critical'] = $critical;
        [$room, $bed, $occupants] = alloc_lock_target($db, $roomId, $bedId, $id);
        alloc_require_permitted($patient, $room);
        alloc_require_confirmation(alloc_warnings($patient, $room, $occupants), $body);
        $now = occuaid_now();
        try {
            q($db, 'UPDATE patients SET is_contagious = ?, is_critical = ? WHERE id = ?', [$contagious, $critical, $adm['patient_id']]);
            q($db, "UPDATE placements SET status = 'MOVED', ended_at = ? WHERE id = ?", [$now, $cur['id']]);
            q($db, "INSERT INTO placements (admission_id, bed_id, room_id, status, placed_at, ended_at, created_by, is_contagious, is_critical)
                    VALUES (?, ?, ?, 'ACTIVE', ?, NULL, ?, ?, ?)", [$id, $bedId, $roomId, $now, $user['id'], $contagious, $critical]);
        } catch (PDOException $e) {
            if (occuaid_is_duplicate($e)) throw race_lost($e);
            throw $e;
        }
        $code = patient_code((int)$adm['patient_id']);
        occuaid_audit($db, $user, 'MOVE_PATIENT', "Patient $code",
            "Moved $code from room " . $from['room_number'] . ' bed ' . $from['bed_number'] . ' to room ' . $room['room_number'] . ' bed ' . $bed['bed_number'] . '.', null, $now);
    });
    return admission_result($db, $id);
}

function admissions_discharge(PDO $db, array $user, int $id): array
{
    occuaid_tx($db, function () use ($db, $user, $id) {
        $adm = admission_lock($db, $id);
        if ($adm['status'] !== 'ADMITTED') {
            throw new HttpError(409, 'Only admitted patients can be discharged.');
        }
        $where = q($db, "SELECT r.room_number, b.bed_number FROM placements pl JOIN beds b ON b.id = pl.bed_id JOIN rooms r ON r.id = b.room_id
                          WHERE pl.admission_id = ? AND pl.status = 'ACTIVE'", [$id])->fetch();
        $now = occuaid_now();
        $n = q($db, "UPDATE placements SET status = 'DISCHARGED', ended_at = ? WHERE admission_id = ? AND status = 'ACTIVE'",
            [$now, $id])->rowCount();
        if ($n !== 1) throw new HttpError(409, 'Admission has no active placement.');
        q($db, "UPDATE admissions SET status = 'DISCHARGED', discharged_at = ? WHERE id = ?", [$now, $id]);
        $code = patient_code((int)$adm['patient_id']);
        occuaid_audit($db, $user, 'DISCHARGE', "Patient $code",
            "Discharged $code from room " . $where['room_number'] . ' bed ' . $where['bed_number'] . '.', null, $now);
    });
    return admission_result($db, $id);
}

/** Placement history of one admission, oldest first. */
function admission_placements(PDO $db, int $id): array
{
    if (!q($db, 'SELECT id FROM admissions WHERE id = ?', [$id])->fetch()) throw new HttpError(404, 'Admission not found.');
    $rows = q($db, 'SELECT pl.id, pl.admission_id, pl.status, pl.placed_at, pl.ended_at, pl.room_id, pl.bed_id, pl.is_contagious, pl.is_critical, r.room_number, b.bed_number, rt.name AS room_type
                       FROM placements pl
                       LEFT JOIN rooms r ON r.id = pl.room_id
                       LEFT JOIN beds b ON b.id = pl.bed_id
                       LEFT JOIN room_types rt ON rt.id = r.room_type_id
                      WHERE pl.admission_id = ? ORDER BY pl.id', [$id])->fetchAll();
    return array_map(fn($r) => [
        'id' => (int)$r['id'], 'admission_id' => (int)$r['admission_id'], 'status' => $r['status'],
        'placed_at' => $r['placed_at'], 'ended_at' => $r['ended_at'],
        'room_id' => $r['room_id'] === null ? null : (int)$r['room_id'], 'room_number' => $r['room_number'], 'room_type' => $r['room_type'],
        'bed_id' => $r['bed_id'] === null ? null : (int)$r['bed_id'], 'bed_number' => $r['bed_number'] === null ? null : (int)$r['bed_number'],
        'is_contagious' => $r['is_contagious'] === null ? null : (int)$r['is_contagious'] === 1,
        'is_critical' => $r['is_critical'] === null ? null : (int)$r['is_critical'] === 1,
        'condition' => v_condition_label($r['is_contagious'], $r['is_critical']),
    ], $rows);
}

/** Every admission episode of one patient, oldest first, with its placement trail. */
function patient_history(PDO $db, int $patientId): array
{
    $p = q($db, 'SELECT * FROM patients WHERE id = ?', [$patientId])->fetch();
    if (!$p) throw new HttpError(404, 'Patient not found.');
    $out = [];
    $n = 0;
    foreach (q($db, 'SELECT id, admitted_at, status, discharged_at FROM admissions WHERE patient_id = ? ORDER BY id', [$patientId])->fetchAll() as $a) {
        $n++;
        $placed = array_values(array_filter(admission_placements($db, (int)$a['id']), fn($pl) => $pl['room_id'] !== null));
        $cur = $placed ? $placed[count($placed) - 1] : null;
        $out[] = [
            'episode_number' => $n, 'admission_id' => (int)$a['id'], 'patient_id' => $patientId,
            'patient_name' => $p['first_name'] . ' ' . $p['last_name'],
            'admitted_at' => $a['admitted_at'], 'status' => $a['status'], 'discharged_at' => $a['discharged_at'],
            'room_type' => $cur['room_type'] ?? null, 'room_number' => $cur['room_number'] ?? null, 'bed_number' => $cur['bed_number'] ?? null,
            'placed_at' => $cur['placed_at'] ?? null,
            'is_contagious' => $cur['is_contagious'] ?? null, 'is_critical' => $cur['is_critical'] ?? null, 'condition' => $cur['condition'] ?? null,
            'previous_placements' => array_slice($placed, 0, -1),
            'move_count' => count(array_filter($placed, fn($pl) => $pl['status'] === 'MOVED')),
        ];
    }
    return $out;
}
