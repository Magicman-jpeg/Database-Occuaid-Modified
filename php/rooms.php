<?php
// Room reads (derived status, summary, eligibility) and admin room management.

/**
 * Under Maintenance: flagged. Full: no open beds. Near Full: some beds taken and at least one open.
 * Available: no occupied beds.
 */
function rooms_status(int $capacity, int $occupied, bool $maintenance): string
{
    if ($maintenance) return 'Under Maintenance';
    if ($occupied >= $capacity) return 'Full';
    if ($occupied > 0) return 'Near Full';
    return 'Available';
}

const ROOM_DUPLICATE_MESSAGE = 'This room number already exists. Please enter a unique room number.';

/** Normalised uniqueness key: trimmed, lower-case. The same value the database indexes. */
function rooms_key(string $number): string
{
    return mb_strtolower(trim($number));
}

/** Room type name A to Z, then natural room number (ICU-2 before ICU-10), then id. */
function rooms_compare(array $a, array $b): int
{
    return [strcasecmp($a['type_name'], $b['type_name']), strnatcasecmp($a['room_number'], $b['room_number']), (int)$a['id']]
        <=> [0, 0, (int)$b['id']];
}

/** Validated, whitespace-normalised room number or a 422. */
function rooms_clean_number(array $body, array &$errors): string
{
    $number = is_string($body['room_number'] ?? null) ? trim(preg_replace('/\s+/', ' ', $body['room_number'])) : '';
    if ($number === '') {
        $errors['room_number'] = 'Room number is required.';
    } elseif (mb_strlen($number) > 20 || !preg_match('/^[A-Za-z0-9][A-Za-z0-9 \-]*$/', $number)) {
        $errors['room_number'] = 'Use up to 20 letters, digits, spaces or hyphens.';
    }
    return $number;
}

/**
 * Reject a number whose normalised key belongs to another room. Removed rooms and rooms that
 * only exist in history still hold their number, so it is never reused.
 */
function rooms_assert_unique(PDO $db, string $number, ?int $exceptId): void
{
    $row = q($db, 'SELECT id FROM rooms WHERE LOWER(TRIM(room_number)) = ?' . ($exceptId ? ' AND id <> ' . (int)$exceptId : ''),
        [rooms_key($number)])->fetch();
    if ($row) throw rooms_duplicate_error();
}

function rooms_duplicate_error(): HttpError
{
    return new HttpError(409, ROOM_DUPLICATE_MESSAGE, ['errors' => ['room_number' => ROOM_DUPLICATE_MESSAGE]]);
}

/**
 * Active rooms with beds. With $withOccupants each bed carries the patient
 * in it (nurse only). Also returns raw occupant rows per room for rules.
 */
function rooms_load(PDO $db, bool $withOccupants, ?int $onlyId = null): array
{
    $rooms = q($db, 'SELECT r.id, r.room_number, r.room_type_id, r.bed_capacity, r.amenities, r.is_maintenance,
                             rt.name AS type_name, rt.category, rt.ward_kind, rt.is_isolation_unit, rt.default_beds AS type_default_beds
                        FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id
                       WHERE r.is_active = 1' . ($onlyId ? ' AND r.id = ' . (int)$onlyId : '') . '
                       ORDER BY r.id')->fetchAll();
    usort($rooms, 'rooms_compare');
    $beds = q($db, 'SELECT b.id, b.room_id, b.bed_number FROM beds b JOIN rooms r ON r.id = b.room_id
                     WHERE r.is_active = 1 ORDER BY b.room_id, b.bed_number')->fetchAll();
    $occ = q($db, "SELECT pl.bed_id, pl.room_id, pl.admission_id, p.id AS patient_id, p.first_name, p.last_name,
                          p.birth_date, p.sex, p.is_contagious, p.is_critical
                     FROM placements pl
                     JOIN admissions a ON a.id = pl.admission_id
                     JOIN patients p ON p.id = a.patient_id
                    WHERE pl.status = 'ACTIVE'")->fetchAll();

    $byBed = [];
    $byRoom = [];
    foreach ($occ as $o) {
        $byBed[(int)$o['bed_id']] = $o;
        $byRoom[(int)$o['room_id']][] = $o;
    }
    $bedsByRoom = [];
    foreach ($beds as $b) {
        $o = $byBed[(int)$b['id']] ?? null;
        $bed = ['id' => (int)$b['id'], 'bed_number' => (int)$b['bed_number'], 'occupied' => $o !== null];
        if ($withOccupants && $o) {
            $bed['occupant'] = [
                'admission_id' => (int)$o['admission_id'],
                'patient_id' => (int)$o['patient_id'],
                'name' => $o['first_name'] . ' ' . $o['last_name'],
                'sex' => $o['sex'] === 'F' ? 'Female' : 'Male',
                'age' => alloc_age($o['birth_date']),
                'is_contagious' => (bool)(int)$o['is_contagious'],
                'is_critical' => (bool)(int)$o['is_critical'],
            ];
        }
        $bedsByRoom[(int)$b['room_id']][] = $bed;
    }

    $out = [];
    foreach ($rooms as $r) {
        $id = (int)$r['id'];
        $roomBeds = $bedsByRoom[$id] ?? [];
        $occupied = count(array_filter($roomBeds, fn($b) => $b['occupied']));
        $capacity = count($roomBeds);
        $maintenance = (int)$r['is_maintenance'] === 1;
        $out[] = [
            'id' => $id,
            'room_number' => $r['room_number'],
            'room_type_id' => (int)$r['room_type_id'],
            'type_name' => $r['type_name'],
            'category' => $r['category'],
            'ward_kind' => $r['ward_kind'],
            'is_isolation_unit' => (bool)(int)$r['is_isolation_unit'],
            'type_default_beds' => (int)$r['type_default_beds'],
            'bed_capacity' => $capacity,
            'amenities' => $r['amenities'],
            'is_maintenance' => $maintenance,
            'occupied' => $occupied,
            'free' => $maintenance ? 0 : $capacity - $occupied,
            'status' => rooms_status($capacity, $occupied, $maintenance),
            'beds' => $roomBeds,
            '_occupants' => $byRoom[$id] ?? [],
        ];
    }
    return $out;
}

function rooms_strip(array $room): array
{
    unset($room['_occupants']);
    return $room;
}

function rooms_list(PDO $db, bool $withOccupants, array $query): array
{
    $type = isset($query['type']) && is_string($query['type']) ? trim($query['type']) : '';
    $status = isset($query['status']) && is_string($query['status']) ? trim($query['status']) : '';
    $rooms = rooms_load($db, $withOccupants);
    $rooms = array_filter($rooms, function ($r) use ($type, $status) {
        if ($type !== '' && $type !== (string)$r['room_type_id'] && strcasecmp($type, $r['type_name']) !== 0
            && strcasecmp($type, $r['category']) !== 0) return false;
        return $status === '' || strcasecmp($status, $r['status']) === 0;
    });
    return array_values(array_map('rooms_strip', $rooms));
}

function rooms_summary(PDO $db): array
{
    $rooms = rooms_load($db, false);
    $s = ['total_rooms' => count($rooms), 'total_beds' => 0, 'occupied_beds' => 0, 'available_beds' => 0, 'maintenance_rooms' => 0];
    foreach ($rooms as $r) {
        $s['total_beds'] += $r['bed_capacity'];
        $s['occupied_beds'] += $r['occupied'];
        // Under Maintenance counts rooms, not beds. Toggling never changes bed capacity or bed rows.
        if ($r['is_maintenance']) {
            $s['maintenance_rooms']++;
        } else {
            $s['available_beds'] += $r['free'];
        }
    }
    $s['awaiting_placement'] = (int)q($db, "SELECT COUNT(*) FROM admissions WHERE status = 'AWAITING_PLACEMENT'")->fetchColumn();
    return $s;
}

/** Rooms with a vacant bed that a hard block does not rule out, each with its warnings for this patient. */
function rooms_eligible(PDO $db, array $query): array
{
    $admissionId = v_positive_int($query['admission_id'] ?? null);
    $patientId = v_positive_int($query['patient_id'] ?? null);
    if ($admissionId) {
        $patient = q($db, 'SELECT p.* FROM admissions a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?', [$admissionId])->fetch();
    } elseif ($patientId) {
        $patient = q($db, "SELECT p.* FROM patients p JOIN admissions a ON a.patient_id = p.id
                            WHERE p.id = ? AND a.status <> 'DISCHARGED'", [$patientId])->fetch();
    } else {
        throw new HttpError(422, 'Validation failed.', ['errors' => ['patient_id' => 'patient_id or admission_id is required.']]);
    }
    if (!$patient) throw new HttpError(404, 'Patient has no open admission.');

    // A move reassessment sends the candidate condition. It is validated like registration and
    // replaces the stored flags for this request only. Without it the saved condition applies.
    if (array_key_exists('is_stable', $query) || array_key_exists('is_contagious', $query) || array_key_exists('is_critical', $query)) {
        $errors = [];
        [$patient['is_contagious'], $patient['is_critical']] = v_condition($query, $errors);
        if ($errors) throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => $errors]);
    }

    $out = [];
    foreach (rooms_load($db, false) as $room) {
        if ($room['is_maintenance'] || $room['free'] < 1) continue;
        if (alloc_blocks($patient, $room)) continue;
        $warnings = alloc_warnings($patient, $room, $room['_occupants']);
        $row = rooms_strip($room);
        $row['warnings'] = $warnings;
        $row['recommended'] = !$warnings;
        $out[] = $row;
    }
    usort($out, fn($a, $b) => ($a['recommended'] ? 0 : 1) <=> ($b['recommended'] ? 0 : 1) ?: rooms_compare($a, $b));
    return $out;
}

function room_types_list(PDO $db): array
{
    $rows = q($db, 'SELECT id, name, category, ward_kind, default_beds, default_amenities, is_isolation_unit FROM room_types ORDER BY id')->fetchAll();
    return array_map(fn($t) => [
        'id' => (int)$t['id'], 'name' => $t['name'], 'category' => $t['category'], 'ward_kind' => $t['ward_kind'],
        'default_beds' => (int)$t['default_beds'], 'default_amenities' => $t['default_amenities'],
        'is_isolation_unit' => (bool)(int)$t['is_isolation_unit'],
    ], $rows);
}

// ---------------------------------------------------------------- admin writes

function room_lock(PDO $db, int $id): array
{
    $room = q($db, 'SELECT id, room_number, is_maintenance, is_active FROM rooms WHERE id = ?' . occuaid_lock_clause(), [$id])->fetch();
    if (!$room) throw new HttpError(404, 'Room not found.');
    return $room;
}

function room_active_occupants(PDO $db, int $roomId): int
{
    return (int)q($db, "SELECT COUNT(*) FROM placements WHERE room_id = ? AND status = 'ACTIVE'" . occuaid_lock_clause(), [$roomId])->fetchColumn();
}

function room_by_id(PDO $db, int $id): array
{
    $rows = rooms_load($db, false, $id);
    if (!$rows) throw new HttpError(404, 'Room not found.');
    return rooms_strip($rows[0]);
}

function rooms_create(PDO $db, array $user, array $body): array
{
    $errors = [];
    $number = rooms_clean_number($body, $errors);
    $typeId = v_positive_int($body['room_type_id'] ?? null);
    if (!$typeId) $errors['room_type_id'] = 'Select a room type.';
    $capacity = null;
    if (array_key_exists('bed_capacity', $body) && $body['bed_capacity'] !== null && $body['bed_capacity'] !== '') {
        $capacity = v_positive_int($body['bed_capacity']);
        if (!$capacity || $capacity > 8) $errors['bed_capacity'] = 'Bed capacity must be a whole number from 1 to 8.';
    }
    $amenities = null;
    if (array_key_exists('amenities', $body) && $body['amenities'] !== null) {
        $amenities = v_amenities($body['amenities'], $errors);
    }
    if ($errors) throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => $errors]);

    $id = occuaid_tx($db, function () use ($db, $user, $number, $typeId, $capacity, $amenities) {
        $type = q($db, 'SELECT default_beds, default_amenities FROM room_types WHERE id = ?', [$typeId])->fetch();
        if (!$type) throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => ['room_type_id' => 'Unknown room type.']]);
        $beds = $capacity ?? (int)$type['default_beds'];
        // Single-occupancy types (Isolation, Private, ICU Single) keep their one bed.
        if ((int)$type['default_beds'] === 1 && $beds !== 1) {
            throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => ['bed_capacity' => 'This room type has exactly 1 bed.']]);
        }
        rooms_assert_unique($db, $number, null);
        try {
            q($db, 'INSERT INTO rooms (room_number, room_type_id, bed_capacity, amenities, is_maintenance, is_active, created_at)
                    VALUES (?, ?, ?, ?, 0, 1, ?)',
                [$number, $typeId, $beds, ($amenities === null || $amenities === '') ? $type['default_amenities'] : $amenities, occuaid_now()]);
        } catch (PDOException $e) {
            if (occuaid_is_duplicate($e)) throw rooms_duplicate_error();
            throw $e;
        }
        $roomId = (int)$db->lastInsertId();
        for ($b = 1; $b <= $beds; $b++) {
            q($db, 'INSERT INTO beds (room_id, bed_number) VALUES (?, ?)', [$roomId, $b]);
        }
        occuaid_audit($db, $user, 'ROOM_ADD', "Room $number", "Added room $number with $beds bed" . ($beds === 1 ? '' : 's') . '.', 'room_added');
        return $roomId;
    });
    return room_by_id($db, $id);
}

function rooms_rename(PDO $db, array $user, int $id, array $body): array
{
    $errors = [];
    $number = rooms_clean_number($body, $errors);
    if ($errors) throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => $errors]);
    occuaid_tx($db, function () use ($db, $user, $id, $number) {
        $room = room_lock($db, $id);
        if ((int)$room['is_active'] !== 1) throw new HttpError(409, 'Room has been removed.');
        rooms_assert_unique($db, $number, $id);
        try {
            q($db, 'UPDATE rooms SET room_number = ? WHERE id = ?', [$number, $id]);
        } catch (PDOException $e) {
            if (occuaid_is_duplicate($e)) throw rooms_duplicate_error();
            throw $e;
        }
        occuaid_audit($db, $user, 'ROOM_UPDATE', "Room $number", 'Renamed room ' . $room['room_number'] . " to $number.", 'room_renamed');
    });
    return room_by_id($db, $id);
}

function rooms_set_amenities(PDO $db, array $user, int $id, array $body): array
{
    $errors = [];
    if (!is_string($body['amenities'] ?? null)) {
        $errors['amenities'] = 'Amenities are required.';
        $text = '';
    } else {
        $text = v_amenities($body['amenities'], $errors);
        if ($text === '' && !$errors) $errors['amenities'] = 'Amenities are required.';
    }
    if ($errors) throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => $errors]);
    occuaid_tx($db, function () use ($db, $user, $id, $text) {
        $room = room_lock($db, $id);
        if ((int)$room['is_active'] !== 1) throw new HttpError(409, 'Room has been removed.');
        q($db, 'UPDATE rooms SET amenities = ? WHERE id = ?', [$text, $id]);
        occuaid_audit($db, $user, 'ROOM_UPDATE', 'Room ' . $room['room_number'], 'Updated amenities of room ' . $room['room_number'] . '.', 'room_amenities_updated');
    });
    return room_by_id($db, $id);
}

function rooms_set_status(PDO $db, array $user, int $id, array $body): array
{
    $status = is_string($body['status'] ?? null) ? strtolower(trim($body['status'])) : '';
    if (!in_array($status, ['available', 'maintenance'], true)) {
        throw new HttpError(422, 'Please correct the highlighted fields.', ['errors' => ['status' => "Status must be 'available' or 'maintenance'."]]);
    }
    occuaid_tx($db, function () use ($db, $user, $id, $status) {
        $room = room_lock($db, $id);
        if ((int)$room['is_active'] !== 1) throw new HttpError(409, 'Room has been removed.');
        if ($status === 'maintenance' && room_active_occupants($db, $id) > 0) {
            throw new HttpError(409, 'Room ' . $room['room_number'] . ' has patients in it. Move or discharge them before maintenance.');
        }
        q($db, 'UPDATE rooms SET is_maintenance = ? WHERE id = ?', [$status === 'maintenance' ? 1 : 0, $id]);
        occuaid_audit($db, $user, 'ROOM_MAINTENANCE', 'Room ' . $room['room_number'], 'Room ' . $room['room_number'] . ' set to ' . $status . '.', 'room_status_changed');
    });
    return room_by_id($db, $id);
}

/** Hard delete when the room never held anyone, otherwise deactivate it. */
function rooms_remove(PDO $db, array $user, int $id): array
{
    return occuaid_tx($db, function () use ($db, $user, $id) {
        $room = room_lock($db, $id);
        if ((int)$room['is_active'] !== 1) throw new HttpError(409, 'Room has already been removed.');
        if (room_active_occupants($db, $id) > 0) {
            throw new HttpError(409, 'Room ' . $room['room_number'] . ' has patients in it. Move or discharge them first.');
        }
        $history = (int)q($db, 'SELECT COUNT(*) FROM placements WHERE room_id = ?' . occuaid_lock_clause(), [$id])->fetchColumn();
        if ($history === 0) {
            q($db, 'DELETE FROM beds WHERE room_id = ?', [$id]);
            q($db, 'DELETE FROM rooms WHERE id = ?', [$id]);
            occuaid_audit($db, $user, 'ROOM_REMOVE', 'Room ' . $room['room_number'], 'Deleted room ' . $room['room_number'] . ' (never held a patient).', 'room_deleted');
            return ['ok' => true, 'result' => 'deleted'];
        }
        q($db, 'UPDATE rooms SET is_active = 0 WHERE id = ?', [$id]);
        occuaid_audit($db, $user, 'ROOM_REMOVE', 'Room ' . $room['room_number'], 'Deactivated room ' . $room['room_number'] . ' (kept for patient history).', 'room_deactivated');
        return ['ok' => true, 'result' => 'deactivated'];
    });
}

/** Display id of an audit row: AUD-000123. */
function audit_display_id(int $id): string
{
    return 'AUD-' . str_pad((string)$id, 6, '0', STR_PAD_LEFT);
}

/**
 * Newest audit entries first (default 50, at most 200). Read-only: there is no route that edits or deletes a row.
 * Allowed roles are set by the route (hospital_admin and supervisor_nurse). Entries hold patient codes and room/bed
 * numbers, never patient names or a full government ID.
 * Filters: action_type (exact), actor_role (exact), since_id (rows newer than that id, for live polling),
 * q (text in detail, actor, employee id or target).
 */
function audit_log_list(PDO $db, array $query): array
{
    $n = $query['limit'] ?? 50;
    $limit = min(200, max(1, is_numeric($n) ? (int)$n : 50));
    $where = [];
    $params = [];
    foreach (['action_type', 'actor_role'] as $col) {
        $v = $query[$col] ?? '';
        if (is_string($v) && trim($v) !== '') {
            $where[] = "a.$col = ?";
            $params[] = trim($v);
        }
    }
    $since = v_positive_int($query['since_id'] ?? null);
    if ($since) {
        $where[] = 'a.id > ?';
        $params[] = $since;
    }
    $text = $query['q'] ?? '';
    if (is_string($text) && trim($text) !== '') {
        $like = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], mb_strtolower(trim($text))) . '%';
        $where[] = "(LOWER(COALESCE(a.detail, '')) LIKE ? ESCAPE '!' OR LOWER(a.username) LIKE ? ESCAPE '!' OR LOWER(COALESCE(a.employee_id, '')) LIKE ? ESCAPE '!' OR LOWER(COALESCE(a.target_entity, '')) LIKE ? ESCAPE '!')";
        array_push($params, $like, $like, $like, $like);
    }
    $rows = q($db, 'SELECT a.id, a.action, a.username, a.detail, a.created_at, a.actor_role, a.employee_id, a.action_type, a.target_entity,
                           u.full_name AS actor_name, u.role AS user_role, u.employee_id AS user_employee_id
                      FROM audit_log a LEFT JOIN users u ON u.id = a.user_id'
        . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY a.id DESC LIMIT ' . $limit, $params)->fetchAll();
    return array_map(function ($r) {
        $id = (int)$r['id'];
        return ['id' => $id, 'log_id' => audit_display_id($id), 'action' => $r['action'], 'username' => $r['username'],
            'actor_name' => $r['actor_name'] ?? $r['username'], 'actor_role' => $r['actor_role'] ?? $r['user_role'],
            'employee_id' => $r['employee_id'] ?? $r['user_employee_id'],
            'action_type' => $r['action_type'] ?? strtoupper((string)$r['action']), 'target_entity' => $r['target_entity'],
            'detail' => $r['detail'], 'created_at' => $r['created_at'], 'timestamp' => $r['created_at']];
    }, $rows);
}
