// Room-first allocation checks. Works against either backend.
// Needs a freshly seeded database.
// Usage: BASE=http://localhost:8001 node tests/room-first.test.mjs
const BASE = process.env.BASE || 'http://localhost:8001';
let failed = 0;

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
}

const rooms = (await call('GET', '/api/rooms')).data;
const id = (n) => rooms.find((r) => r.room_number === n).room_id;
const names = (list) => list.map((r) => r.room_number).sort().join(',');

// ---- Step 1: eligible rooms ----
let r = await call('GET', '/api/rooms/eligible?contagious=1');
check('contagious: only empty single-bed Isolation rooms are eligible', names(r.data) === 'ISO-502', names(r.data));

r = await call('GET', '/api/rooms/eligible');
const regular = names(r.data);
check('non-contagious: full, maintenance and contagious rooms are excluded',
  !regular.includes('ISO-501') && !regular.includes('PRIV-202') && regular.includes('ICU-101'), regular);

r = await call('GET', '/api/rooms/eligible?aircon=1&bathroom=1');
check('amenity filters apply to eligible rooms',
  r.data.length > 0 && r.data.every((x) => x.has_aircon === 1 && x.has_private_bathroom === 1), names(r.data));

// ---- Step 2: beds inside the chosen room ----
r = await call('GET', `/api/rooms/${id('ICU-101')}/beds`);
check('beds for ICU-101: 5 beds, 2 occupied',
  r.status === 200 && r.data.beds.length === 5 && r.data.beds.filter((b) => !b.available).length === 2,
  `${r.status} ${JSON.stringify(r.data.beds?.map((b) => b.available))}`);
const icuFree = r.data.beds.find((b) => b.available);
const icuTaken = r.data.beds.find((b) => !b.available);

r = await call('GET', `/api/rooms/${id('ICU-102')}/beds?contagious=1`);
check('beds are refused for a room the patient cannot enter (contagious -> ICU)', r.status === 409, `${r.status} ${r.data.error}`);

r = await call('GET', `/api/rooms/${id('PRIV-202')}/beds`);
check('beds are refused for a room under maintenance', r.status === 409, `${r.status} ${r.data.error}`);

r = await call('GET', '/api/rooms/9999/beds');
check('beds for an unknown room return 404', r.status === 404, `${r.status}`);

// ---- Step 3: allocation ----
r = await call('POST', '/api/admissions', { first_name: 'R', last_name: 'A', bed_id: icuFree.bed_id });
check('bed without a room is rejected with 400', r.status === 400 && /room before/i.test(r.data.error), `${r.status} ${r.data.error}`);

const isoBeds = (await call('GET', `/api/rooms/${id('ISO-502')}/beds?contagious=1`)).data.beds;
r = await call('POST', '/api/admissions', { first_name: 'R', last_name: 'B', room_id: id('ICU-101'), bed_id: isoBeds[0].bed_id });
check('bed from a different room is rejected with 409', r.status === 409 && /not in room/i.test(r.data.error), `${r.status} ${r.data.error}`);

r = await call('POST', '/api/admissions', { first_name: 'R', last_name: 'C', room_id: id('ICU-101'), bed_id: icuTaken.bed_id });
check('occupied bed is rejected with 409', r.status === 409 && /occupied/i.test(r.data.error), `${r.status} ${r.data.error}`);

r = await call('POST', '/api/admissions', { first_name: 'R', last_name: 'D', room_id: id('ICU-101'), bed_id: 'abc' });
check('non-numeric bed_id is rejected with 400', r.status === 400, `${r.status} ${r.data.error}`);

r = await call('POST', '/api/admissions', { first_name: 'R', last_name: 'E', room_id: id('ICU-101'), bed_id: icuFree.bed_id });
check('free bed in the chosen room is accepted with 201',
  r.status === 201 && r.data.bed_id === icuFree.bed_id, `${r.status} ${JSON.stringify(r.data)}`);
const icuAdmission = r.data.admission_id;

r = await call('GET', `/api/rooms/${id('ICU-101')}/beds`);
check('the allocated bed now shows as occupied', r.data.beds.find((b) => b.bed_id === icuFree.bed_id).available === false);

r = await call('POST', '/api/admissions', { first_name: 'R', last_name: 'F', is_contagious: true, room_id: id('ISO-502'), bed_id: isoBeds[0].bed_id });
check('contagious patient into an Isolation bed is accepted with 201', r.status === 201, `${r.status} ${r.data.error || ''}`);

r = await call('GET', '/api/rooms/eligible?contagious=1');
check('no Isolation room is eligible once both are occupied', r.data.length === 0, names(r.data));

r = await call('POST', '/api/admissions', { first_name: 'R', last_name: 'G', room_id: id('SEMI-301') });
check('omitting bed_id assigns the lowest free bed', r.status === 201 && r.data.bed_number === 1, `${r.status} ${JSON.stringify(r.data)}`);

const active = (await call('GET', '/api/admissions')).data;
check('admissions list includes the bed number',
  active.find((a) => a.admission_id === icuAdmission)?.bed_number === icuFree.bed_number);

r = await call('PATCH', `/api/admissions/${icuAdmission}/discharge`);
r = await call('GET', `/api/rooms/${id('ICU-101')}/beds`);
check('discharge frees the bed', r.data.beds.find((b) => b.bed_id === icuFree.bed_id).available === true);

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll room-first checks passed');
process.exit(failed ? 1 : 0);
