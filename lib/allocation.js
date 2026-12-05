// =============================================================
//  Room-first allocation rules (Node backend).
//  Step 1: a room must be eligible for the patient.
//  Step 2: a bed is chosen only inside that room.
//  php/allocation.php implements the same rules and messages.
// =============================================================

export const httpError = (status, message) =>
  Object.assign(new Error(message), { statusCode: status });

/** Room + type + occupant breakdown used by every eligibility check. */
const ROOM_SELECT = `
  SELECT  r.room_id, r.room_number, r.current_occupancy, r.status,
          rt.type_id, rt.type_name, rt.is_isolation_unit,
          rt.has_aircon, rt.has_tv, rt.has_private_bathroom, rt.bed_capacity,
          (rt.bed_capacity - r.current_occupancy) AS beds_available,
          (SELECT COUNT(*) FROM admissions a JOIN patients p ON p.patient_id = a.patient_id
            WHERE a.room_id = r.room_id AND a.status = 'Active' AND p.is_contagious = 1) AS contagious_occupants,
          (SELECT COUNT(*) FROM admissions a JOIN patients p ON p.patient_id = a.patient_id
            WHERE a.room_id = r.room_id AND a.status = 'Active' AND p.is_contagious = 0) AS other_occupants
    FROM  rooms r
    JOIN  room_types rt ON rt.type_id = r.type_id`;

export function parseContagious(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

export function getRoom(db, roomId) {
  return db.prepare(`${ROOM_SELECT} WHERE r.room_id = ?`).get(roomId);
}

/**
 * Why a room cannot take this patient, as [status, message], or null if it can.
 * Order matters: availability first, then the isolation and no-mixing rules.
 */
export function roomProblem(room, contagious) {
  if (!room) return [404, 'Room not found.'];
  if (room.status === 'Maintenance') {
    return [409, 'Room is under maintenance and cannot accept patients. Choose another room.'];
  }
  if (room.current_occupancy >= room.bed_capacity) {
    return [409, 'Room is already full. Choose another room.'];
  }
  if (contagious) {
    if (!room.is_isolation_unit) {
      return [409, 'Contagious patients can only be assigned to Isolation units. ' +
        `"${room.type_name}" is not an isolation room.`];
    }
    if (room.bed_capacity !== 1) {
      return [409, 'Contagious patients require a single-occupancy room (bed_capacity = 1). ' +
        `This room has bed_capacity = ${room.bed_capacity}.`];
    }
    if (room.other_occupants > 0) {
      return [409, `Room ${room.room_number} already has non-contagious patients. Choose an empty Isolation room.`];
    }
  } else if (room.contagious_occupants > 0) {
    return [409, `Room ${room.room_number} has a contagious patient. Choose another room.`];
  }
  return null;
}

/** Throw the room's problem as an HTTP error, if it has one. */
export function assertRoomEligible(room, contagious) {
  const problem = roomProblem(room, contagious);
  if (problem) throw httpError(...problem);
}

/** Step 1: rooms this patient may be placed in, with the dashboard filters applied. */
export function eligibleRooms(db, query) {
  const contagious = parseContagious(query.contagious);
  const where = [];
  const params = [];
  if (query.type) { where.push('rt.type_name = ?'); params.push(String(query.type)); }
  if (query.aircon === '1')   where.push('rt.has_aircon = 1');
  if (query.tv === '1')       where.push('rt.has_tv = 1');
  if (query.bathroom === '1') where.push('rt.has_private_bathroom = 1');

  const sql = `${ROOM_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY rt.type_name, r.room_number`;
  return db.prepare(sql).all(...params).filter(room => !roomProblem(room, contagious));
}

/** Step 2: every bed in a room, flagged available or occupied. */
export function listBeds(db, roomId) {
  return db.prepare(`
    SELECT  b.bed_id, b.bed_number, (a.admission_id IS NULL) AS available
      FROM  beds b
      LEFT JOIN admissions a ON a.bed_id = b.bed_id AND a.status = 'Active'
     WHERE  b.room_id = ?
     ORDER BY b.bed_number`).all(roomId)
    .map(b => ({ bed_id: b.bed_id, bed_number: b.bed_number, label: `Bed ${b.bed_number}`, available: b.available === 1 }));
}

/**
 * Resolve the bed for an admission inside an already-validated room.
 * No bed_id: the lowest free bed is assigned (keeps older clients working).
 */
export function pickBed(db, room, bedIdRaw) {
  const beds = listBeds(db, room.room_id);
  if (bedIdRaw === undefined || bedIdRaw === null || bedIdRaw === '') {
    const free = beds.find(b => b.available);
    if (!free) throw httpError(409, 'Room is already full. Choose another room.');
    return free;
  }

  const bedId = Number(bedIdRaw);
  if (!Number.isInteger(bedId) || bedId <= 0) throw httpError(400, 'bed_id must be a positive integer.');
  const owner = db.prepare('SELECT room_id FROM beds WHERE bed_id = ?').get(bedId);
  if (!owner) throw httpError(404, 'Bed not found.');
  if (owner.room_id !== room.room_id) {
    throw httpError(409, `That bed is not in room ${room.room_number}. Select a bed from the selected room.`);
  }
  const bed = beds.find(b => b.bed_id === bedId);
  if (!bed.available) {
    throw httpError(409, `Bed ${bed.bed_number} in room ${room.room_number} is already occupied. Choose another bed.`);
  }
  return bed;
}

/** Public shape of a room in the beds response. */
export function roomSummary(room) {
  const { contagious_occupants, other_occupants, ...rest } = room;
  return rest;
}
