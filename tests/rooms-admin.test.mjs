// Admin room management, derived status, patient privacy for admins, shared state.
import { check, finish, login, person, register, roomByNumber, show } from './helpers.mjs';

const admit = await login('admitting');
const nurse = await login('supervisor');
const nurse2 = await login('supervisor');
const admin = await login('admin');

const types = (await admin.get('/api/room-types')).data;
const semi = types.find((t) => t.name === 'Semi-Private');
const countsOf = async () => ({
  patients: (await nurse.get('/api/patients')).data.length,
  admissions: (await nurse.get('/api/admissions')).data.length,
});
const base = await countsOf();

let r = await admin.post('/api/rooms', { room_number: 'TST-1', room_type_id: semi.id, bed_capacity: 3, amenities: 'Couch, extra fan' });
check('admin adds a room with 3 beds', r.status === 201 && r.data.beds.length === 3 && r.data.amenities === 'Couch, extra fan' && r.data.status === 'Available', show(r));
const tst1 = r.data;
let sum = (await admit.get('/api/summary')).data;
check('summary reflects the new room (33 rooms, 71 beds)', sum.total_rooms === 33 && sum.total_beds === 71 && sum.available_beds === 71, JSON.stringify(sum));
r = await admin.post('/api/rooms', { room_number: 'TST-1', room_type_id: semi.id });
check('duplicate room number is 409', r.status === 409, show(r));
r = await admin.post('/api/rooms', { room_number: 'bad;drop', room_type_id: semi.id, bed_capacity: 99 });
check('invalid room fields are 422', r.status === 422 && 'room_number' in r.data.errors && 'bed_capacity' in r.data.errors, show(r));
r = await admin.post('/api/rooms', { room_number: 'TST-2', room_type_id: semi.id });
check('capacity and amenities default from the room type', r.status === 201 && r.data.beds.length === 2 && r.data.amenities === semi.default_amenities, show(r));
const tst2 = r.data;

r = await admin.patch(`/api/rooms/${tst1.id}/amenities`, { amenities: 'Couch, Television' });
check('admin edits amenities', r.status === 200 && r.data.amenities === 'Couch, Television', show(r));
r = await admin.patch(`/api/rooms/${tst1.id}/amenities`, { amenities: '' });
check('empty amenities is 422', r.status === 422, show(r));
r = await admin.patch(`/api/rooms/${tst1.id}/status`, { status: 'broken' });
check('unknown status is 422', r.status === 422, show(r));

// remove a room with no history: hard delete
r = await admin.del(`/api/rooms/${tst2.id}`);
check('room with no history is deleted', r.status === 200 && r.data.result === 'deleted', show(r));
check('deleted room is gone', !(await admin.get('/api/rooms')).data.some((x) => x.id === tst2.id));

// derived status with occupants
const placed = [];
for (let i = 0; i < 3; i++) {
  const p = await register(admit);
  const room = await roomByNumber(nurse, 'TST-1');
  const rr = await nurse.post(`/api/admissions/${p.admission_id}/assign`, { room_id: room.id, bed_id: room.beds.find((b) => !b.occupied).id });
  if (rr.status !== 200) throw new Error('assign failed ' + show(rr));
  placed.push(p);
  const want = ['Near Full', 'Near Full', 'Full'][i];
  const room2 = await roomByNumber(nurse, 'TST-1');
  check(`TST-1 with ${i + 1}/3 beds taken is ${want}`, room2.status === want, room2.status);
}
// shared state: a second session sees the first session's change at once
const seen = await roomByNumber(nurse2, 'TST-1');
check('a second session sees the placements made by the first', seen.occupied === 3 && seen.beds.every((b) => b.occupant && b.occupant.name));

// admin sees rooms but never patient identities
const adminView = await roomByNumber(admin, 'TST-1');
check('admin room view carries no occupant details', adminView.occupied === 3 && adminView.beds.every((b) => b.occupied && !('occupant' in b)), JSON.stringify(adminView.beds[0]));
const admitView = await roomByNumber(admit, 'TST-1');
check('admitting staff room view carries no occupant details', admitView.beds.every((b) => !('occupant' in b)));
check('admin cannot read patients or admissions', (await admin.get('/api/patients')).status === 403 && (await admin.get('/api/admissions')).status === 403);

// blocked while occupied
r = await admin.patch(`/api/rooms/${tst1.id}/status`, { status: 'maintenance' });
check('maintenance is blocked while patients are in the room', r.status === 409, show(r));
r = await admin.del(`/api/rooms/${tst1.id}`);
check('removal is blocked while patients are in the room', r.status === 409, show(r));

// admin work never changed patients or admissions
const mid = await countsOf();
check('admin room actions did not change patient or admission counts', mid.patients === base.patients + 3 && mid.admissions === base.admissions + 3, JSON.stringify({ base, mid }));

for (const p of placed) await nurse.post(`/api/admissions/${p.admission_id}/discharge`);
const sumBefore = (await admit.get('/api/summary')).data;
r = await admin.patch(`/api/rooms/${tst1.id}/status`, { status: 'maintenance' });
check('maintenance allowed once the room is empty', r.status === 200 && r.data.status === 'Under Maintenance' && r.data.free === 0, show(r));
sum = (await admit.get('/api/summary')).data;
check('summary: Under Maintenance counts rooms (a 3-bed room counts 1), not beds', sum.maintenance_rooms === 1 && !('maintenance_beds' in sum), JSON.stringify(sum));
check('maintenance did not change bed capacity or bed rows', sum.total_beds === sumBefore.total_beds && sum.occupied_beds === 0
  && (await roomByNumber(admin, 'TST-1')).beds.length === 3 && (await roomByNumber(admin, 'TST-1')).bed_capacity === 3, JSON.stringify({ sum, sumBefore }));
r = await admin.patch(`/api/rooms/${tst1.id}/status`, { status: 'available' });
check('room returns to Available', r.status === 200 && r.data.status === 'Available', show(r));
sum = (await admit.get('/api/summary')).data;
check('restoring the room returns the maintenance count to 0 and the bed totals to what they were', sum.maintenance_rooms === 0 && sum.total_beds === sumBefore.total_beds && sum.available_beds === sumBefore.available_beds, JSON.stringify(sum));

r = await admin.del(`/api/rooms/${tst1.id}`);
check('room with placement history is deactivated, not deleted', r.status === 200 && r.data.result === 'deactivated', show(r));
check('inactive room is hidden from the room list', !(await admin.get('/api/rooms')).data.some((x) => x.id === tst1.id));
sum = (await admit.get('/api/summary')).data;
check('summary excludes the removed room (32 rooms, 68 beds)', sum.total_rooms === 32 && sum.total_beds === 68, JSON.stringify(sum));
const history = (await nurse.get('/api/admissions?status=DISCHARGED')).data.filter((x) => x.room_id === null && placed.some((p) => p.admission_id === x.id));
check('discharged history survives the room removal', history.length === 3, String(history.length));
r = await nurse.post(`/api/admissions/${placed[0].admission_id}/assign`, { room_id: tst1.id, bed_id: tst1.beds[0].id });
check('a removed room cannot be assigned', r.status === 409, show(r));
r = await admin.del(`/api/rooms/${tst1.id}`);
check('removing it twice is 409', r.status === 409, show(r));
r = await admin.post('/api/rooms', { room_number: 'TST-1', room_type_id: semi.id });
check('a removed room number stays reserved (409)', r.status === 409, show(r));

const iso = types.find((t) => t.name === 'Isolation');
r = await admin.post('/api/rooms', { room_number: 'TST-ISO', room_type_id: iso.id, bed_capacity: 3 });
check('multi-bed Isolation room is rejected', r.status === 422 && 'bed_capacity' in r.data.errors, show(r));
r = await admin.post('/api/rooms', { room_number: 'TST-ISO', room_type_id: iso.id, bed_capacity: 1 });
check('single-bed Isolation room is accepted', r.status === 201 && r.data.beds.length === 1, show(r));

// concurrent registration of the same new patient yields one patient and one admission
const same = person();
const both = await Promise.all([admit.post('/api/patients', same), admit.post('/api/patients', same)]);
const codes = both.map((x) => x.status).sort();
check('parallel identical registrations: one 201, one 409', codes[0] === 201 && codes[1] === 409, JSON.stringify(codes));
const dup = (await nurse.get('/api/patients')).data.filter((p) => p.first_name === same.first_name);
check('parallel registrations leave one patient row', dup.length === 1, String(dup.length));

// ---- natural sorting: type name A to Z, then natural room number
const icu = types.find((t) => t.name === 'ICU Single');
const priv = types.find((t) => t.name === 'Private');
await admin.post('/api/rooms', { room_number: 'ICU-104', room_type_id: icu.id });
await admin.post('/api/rooms', { room_number: 'ICU-103', room_type_id: icu.id });
await admin.post('/api/rooms', { room_number: 'Room 10', room_type_id: priv.id });
await admin.post('/api/rooms', { room_number: 'Room 2', room_type_id: priv.id });
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
const sortedOk = (list) => list.every((x, i) => i === 0 || natural(list[i - 1].type_name, x.type_name) < 0
  || (list[i - 1].type_name === x.type_name && natural(list[i - 1].room_number, x.room_number) <= 0));
for (const [label, c] of [['nurse', nurse], ['admin', admin], ['admitting', admit]]) {
  const list = (await c.get('/api/rooms')).data;
  const nums = list.map((x) => x.room_number);
  check(`${label}: ICU-104 is listed after ICU-103 although created first`, nums.indexOf('ICU-103') < nums.indexOf('ICU-104'));
  check(`${label}: Room 2 is listed before Room 10`, nums.indexOf('Room 2') < nums.indexOf('Room 10'));
  check(`${label}: whole room list is in type then natural order`, sortedOk(list));
}
const withIcu = (await nurse.get('/api/rooms')).data;
const typeNames = [...new Set(withIcu.map((x) => x.type_name))];
check('types are in alphabetical order', typeNames.every((n, i) => i === 0 || natural(typeNames[i - 1], n) < 0), typeNames.join(','));
const eligPatient = await register(admit, { is_contagious: true, is_critical: true });
const elig = (await nurse.get(`/api/rooms/eligible?admission_id=${eligPatient.admission_id}`)).data;
const eligNums = elig.map((x) => x.room_number);
const firstOther = elig.findIndex((x) => !x.recommended);
check('assign list: recommended rooms first', firstOther === -1 || elig.slice(firstOther).every((x) => !x.recommended));
check('assign list: Room 2 before Room 10 and ICU-103 before ICU-104', eligNums.indexOf('Room 2') < eligNums.indexOf('Room 10') && eligNums.indexOf('ICU-103') < eligNums.indexOf('ICU-104'));
check('assign list: within a group rooms are in type then natural order', [true, false].every((g) => sortedOk(elig.filter((x) => x.recommended === g))));
await admin.del(`/api/rooms/${(await roomByNumber(admin, 'ICU-104')).id}`);
await admin.del(`/api/rooms/${(await roomByNumber(admin, 'ICU-103')).id}`);
await admin.del(`/api/rooms/${(await roomByNumber(admin, 'Room 10')).id}`);
await admin.del(`/api/rooms/${(await roomByNumber(admin, 'Room 2')).id}`);

// ---- uniqueness: trimmed, case-insensitive; edits too; reserved when inactive
const DUP = 'This room number already exists. Please enter a unique room number.';
const mk = (n) => admin.post('/api/rooms', { room_number: n, room_type_id: semi.id });
const uniq = (await mk('UQ-1')).data;
for (const variant of ['UQ-1', 'uq-1', 'Uq-1', ' UQ-1 ', 'UQ-1  ']) {
  r = await mk(variant);
  check(`create '${variant}' is rejected with the exact message`, r.status === 409 && r.data.error === DUP && r.data.errors.room_number === DUP, show(r));
}
const other = (await mk('UQ-2')).data;
r = await admin.patch(`/api/rooms/${other.id}`, { room_number: ' uq-1 ' });
check('edit to another room\'s number (case, spaces) is rejected with the exact message', r.status === 409 && r.data.error === DUP, show(r));
r = await admin.patch(`/api/rooms/${other.id}`, { room_number: 'UQ-2' });
check('edit keeping the room\'s own number is allowed', r.status === 200 && r.data.room_number === 'UQ-2', show(r));
r = await admin.patch(`/api/rooms/${other.id}`, { room_number: 'uq-2' });
check('edit changing only the case of its own number is allowed', r.status === 200 && r.data.room_number === 'uq-2', show(r));
r = await admin.patch(`/api/rooms/${other.id}`, { room_number: 'UQ-3' });
check('edit to a new unique number works', r.status === 200 && r.data.room_number === 'UQ-3', show(r));
r = await admin.patch(`/api/rooms/${other.id}`, { room_number: '' });
check('edit with an empty number is 422', r.status === 422 && 'room_number' in r.data.errors, show(r));
// a room that held a patient is deactivated, and its number stays reserved
const uqPatient = await register(admit);
await nurse.post(`/api/admissions/${uqPatient.admission_id}/assign`, { room_id: uniq.id, bed_id: uniq.beds[0].id });
await nurse.post(`/api/admissions/${uqPatient.admission_id}/discharge`);
r = await admin.del(`/api/rooms/${uniq.id}`);
check('room with history is deactivated, not deleted', r.status === 200 && r.data.result === 'deactivated', show(r));
r = await mk('uq-1');
check('inactive room with history keeps its number reserved', r.status === 409 && r.data.error === DUP, show(r));
r = await admin.patch(`/api/rooms/${other.id}`, { room_number: 'UQ-1' });
check('editing onto an inactive room number is rejected', r.status === 409 && r.data.error === DUP, show(r));
r = await admin.del(`/api/rooms/${other.id}`);
check('room without history is deleted', r.status === 200 && r.data.result === 'deleted', show(r));
r = await mk('uq-3');
check('a hard-deleted room frees its number', r.status === 201, show(r));

finish();
