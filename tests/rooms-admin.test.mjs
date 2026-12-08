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
r = await admin.patch(`/api/rooms/${tst1.id}/status`, { status: 'maintenance' });
check('maintenance allowed once the room is empty', r.status === 200 && r.data.status === 'Under Maintenance' && r.data.free === 0, show(r));
sum = (await admit.get('/api/summary')).data;
check('summary: maintenance beds counted', sum.maintenance_beds === 3 && sum.occupied_beds + sum.available_beds + sum.maintenance_beds === sum.total_beds, JSON.stringify(sum));
r = await admin.patch(`/api/rooms/${tst1.id}/status`, { status: 'available' });
check('room returns to Available', r.status === 200 && r.data.status === 'Available', show(r));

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

finish();
