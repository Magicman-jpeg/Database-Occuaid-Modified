<?php
// Room-first allocation rules (PHP backend). Same rules and messages as
// lib/allocation.js. Step 1: the room must be eligible for the patient.
// Step 2: a bed is chosen only inside that room.

const ROOM_SELECT = "
    SELECT  r.room_id, r.room_number, r.current_occupancy, r.status,
            rt.type_id, rt.type_name, rt.is_isolation_unit,
            rt.has_aircon, rt.has_tv, rt.has_private_bathroom, rt.bed_capacity,
            (rt.bed_capacity - r.current_occupancy) AS beds_available,
            (SELECT COUNT(*) FROM admissions a JOIN patients p ON p.patient_id = a.patient_id
              WHERE a.room_id = r.room_id AND a.status = 'Active' AND p.is_contagious = 1) AS contagious_occupants,
            (SELECT COUNT(*) FROM admissions a JOIN patients p ON p.patient_id = a.patient_id
              WHERE a.room_id = r.room_id AND a.status = 'Active' AND p.is_contagious = 0) AS other_occupants
      FROM  rooms r
      JOIN  room_types rt ON rt.type_id = r.type_id";

function alloc_parse_contagious($v): bool
{
    return $v === true || $v === 1 || $v === '1' || $v === 'true';
}

function alloc_get_room(PDO $db, int $roomId)
{
    $st = $db->prepare(ROOM_SELECT . ' WHERE r.room_id = ?');
    $st->execute([$roomId]);
    return $st->fetch();
}

/** Why a room cannot take this patient, as [status, message], or null if it can. */
function alloc_room_problem($room, bool $contagious): ?array
{
    if (!$room) return [404, 'Room not found.'];
    if ($room['status'] === 'Maintenance') {
        return [409, 'Room is under maintenance and cannot accept patients. Choose another room.'];
    }
    if ($room['current_occupancy'] >= $room['bed_capacity']) {
        return [409, 'Room is already full. Choose another room.'];
    }
    if ($contagious) {
        if (!$room['is_isolation_unit']) {
            return [409, 'Contagious patients can only be assigned to Isolation units. '
                . '"' . $room['type_name'] . '" is not an isolation room.'];
        }
        if ((int)$room['bed_capacity'] !== 1) {
            return [409, 'Contagious patients require a single-occupancy room (bed_capacity = 1). '
                . 'This room has bed_capacity = ' . $room['bed_capacity'] . '.'];
        }
        if ($room['other_occupants'] > 0) {
            return [409, 'Room ' . $room['room_number'] . ' already has non-contagious patients. Choose an empty Isolation room.'];
        }
    } elseif ($room['contagious_occupants'] > 0) {
        return [409, 'Room ' . $room['room_number'] . ' has a contagious patient. Choose another room.'];
    }
    return null;
}

function alloc_assert_room_eligible($room, bool $contagious): void
{
    $problem = alloc_room_problem($room, $contagious);
    if ($problem) throw new HttpError($problem[0], $problem[1]);
}

/** Step 1: rooms this patient may be placed in, with the dashboard filters applied. */
function alloc_eligible_rooms(PDO $db, array $query): array
{
    $contagious = alloc_parse_contagious($query['contagious'] ?? null);
    $where = [];
    $params = [];
    if (!empty($query['type'])) { $where[] = 'rt.type_name = ?'; $params[] = (string)$query['type']; }
    if (($query['aircon'] ?? null) === '1')   $where[] = 'rt.has_aircon = 1';
    if (($query['tv'] ?? null) === '1')       $where[] = 'rt.has_tv = 1';
    if (($query['bathroom'] ?? null) === '1') $where[] = 'rt.has_private_bathroom = 1';

    $st = $db->prepare(ROOM_SELECT . ' ' . ($where ? 'WHERE ' . implode(' AND ', $where) : '')
        . ' ORDER BY rt.type_name, r.room_number');
    $st->execute($params);
    $rooms = array_filter($st->fetchAll(), fn($r) => alloc_room_problem($r, $contagious) === null);
    return array_values(array_map('alloc_room_summary', $rooms));
}

/** Step 2: every bed in a room, flagged available or occupied. */
function alloc_list_beds(PDO $db, int $roomId): array
{
    $st = $db->prepare("
        SELECT  b.bed_id, b.bed_number, (a.admission_id IS NULL) AS available
          FROM  beds b
          LEFT JOIN admissions a ON a.bed_id = b.bed_id AND a.status = 'Active'
         WHERE  b.room_id = ?
         ORDER BY b.bed_number");
    $st->execute([$roomId]);
    return array_map(fn($b) => [
        'bed_id' => (int)$b['bed_id'],
        'bed_number' => (int)$b['bed_number'],
        'label' => 'Bed ' . $b['bed_number'],
        'available' => (int)$b['available'] === 1,
    ], $st->fetchAll());
}

/** Resolve the bed inside an already-validated room. No bed_id: lowest free bed. */
function alloc_pick_bed(PDO $db, array $room, $bedIdRaw): array
{
    $beds = alloc_list_beds($db, (int)$room['room_id']);
    if ($bedIdRaw === null || $bedIdRaw === '') {
        foreach ($beds as $b) {
            if ($b['available']) return $b;
        }
        throw new HttpError(409, 'Room is already full. Choose another room.');
    }

    $bedId = filter_var($bedIdRaw, FILTER_VALIDATE_INT);
    if ($bedId === false || $bedId <= 0) throw new HttpError(400, 'bed_id must be a positive integer.');
    $st = $db->prepare('SELECT room_id FROM beds WHERE bed_id = ?');
    $st->execute([$bedId]);
    $owner = $st->fetch();
    if (!$owner) throw new HttpError(404, 'Bed not found.');
    if ((int)$owner['room_id'] !== (int)$room['room_id']) {
        throw new HttpError(409, 'That bed is not in room ' . $room['room_number']
            . '. Select a bed from the selected room.');
    }
    foreach ($beds as $b) {
        if ($b['bed_id'] === $bedId) {
            if (!$b['available']) {
                throw new HttpError(409, 'Bed ' . $b['bed_number'] . ' in room ' . $room['room_number']
                    . ' is already occupied. Choose another bed.');
            }
            return $b;
        }
    }
    throw new HttpError(404, 'Bed not found.');
}

/** Public shape of a room (drops the internal occupant counts). */
function alloc_room_summary(array $room): array
{
    unset($room['contagious_occupants'], $room['other_occupants']);
    return $room;
}
