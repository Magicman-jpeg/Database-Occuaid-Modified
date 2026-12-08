// Runs the route contract and rules of the in-browser store (docs/store.js) in Node
// with in-memory localStorage and sessionStorage. No server needed: node tests/store.test.mjs
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';

const mem = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
  };
};
const local = mem();
Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true, writable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: mem(), configurable: true, writable: true });
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
const store = createRequire(import.meta.url)('../docs/store.js');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  (' + detail + ')' : ''}`);
};
const show = (r) => `${r.status} ${JSON.stringify(r.data).slice(0, 160)}`;

const ACCOUNTS = {
  admitting: ['admitting', 'Admitting2025!'],
  supervisor: ['supervisor', 'Supervisor2025!'],
  admin: ['admin', 'Admin2025!'],
};

/** A client is one browser tab: its own sessionStorage, the shared localStorage. */
function client() {
  const session = mem();
  const call = (method, path, body) => {
    globalThis.sessionStorage = session;
    return store.request(method, path, body);
  };
  return {
    call,
    get: (p) => call('GET', p),
    post: (p, b = {}) => call('POST', p, b),
    patch: (p, b = {}) => call('PATCH', p, b),
    del: (p) => call('DELETE', p),
  };
}
async function login(role) {
  const c = client();
  const [username, password] = ACCOUNTS[role];
  const r = await c.post('/api/auth/login', { username, password });
  if (r.status !== 200) throw new Error('login failed ' + show(r));
  return c;
}

let seq = 0;
const person = (over = {}) => {
  seq++;
  return {
    first_name: 'Test' + String.fromCharCode(97 + (seq % 26)) + String.fromCharCode(97 + Math.floor(seq / 26) % 26),
    last_name: 'Patient', birth_date: '1990-05-17', sex: 'Male',
    contact_number: '09' + String(100000000 + seq).padStart(9, '0'),
    is_contagious: false, is_critical: false, ...over,
  };
};
const register = async (adm, over) => {
  const r = await adm.post('/api/patients', person(over));
  if (r.status !== 201) throw new Error('register failed ' + show(r));
  return r.data;
};
const roomByNumber = async (c, n) => (await c.get('/api/rooms')).data.find((r) => r.room_number === n);
const freeBed = (room) => room.beds.find((b) => !b.occupied);
const assignTo = async (nurse, admissionId, roomNumber, extra = {}) => {
  const room = await roomByNumber(nurse, roomNumber);
  return nurse.post(`/api/admissions/${admissionId}/assign`, { room_id: room.id, bed_id: freeBed(room).id, ...extra });
};
const codes = (r) => (r.data.warnings || []).map((w) => w.code);
const dateAgo = (years) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - 30);
  return d.toISOString().slice(0, 10);
};

// ---------------------------------------------------------------- auth and RBAC
const anon = client();
let r = await anon.get('/api/health');
check('health is public', r.status === 200 && r.data.ok === true);
check('unauthenticated /me is 401', (await anon.get('/api/auth/me')).status === 401);
check('unknown route is 404', (await anon.get('/api/nothing')).status === 404);
r = await anon.post('/api/auth/login', { username: 'admin', password: 'wrong' });
check('wrong password: 401 generic', r.status === 401 && r.data.error === 'Invalid username or password.', show(r));
r = await anon.post('/api/auth/login', { username: 'nobody', password: 'x' });
check('unknown user: same generic 401', r.status === 401 && r.data.error === 'Invalid username or password.', show(r));
r = await anon.post('/api/auth/login', {});
check('empty login body is 401', r.status === 401);
r = await anon.post('/api/auth/login', { username: 'ADMIN@Occuaid.local', password: 'Admin2025!' });
check('login by email works', r.status === 200 && r.data.user.role === 'hospital_admin' && !JSON.stringify(r.data).includes('hash'), show(r));
check('/me returns the user after login', (await anon.get('/api/auth/me')).data.user.username === 'admin');
const stored = JSON.parse(local.getItem(store.STATE_KEY));
check('passwords are stored as SHA-256 hex, not plain text', stored.users.every((u) => /^[0-9a-f]{64}$/.test(u.password_hash)) && !local.getItem(store.STATE_KEY).includes('Admin2025!'));
await anon.post('/api/auth/logout');
check('after logout /me is 401', (await anon.get('/api/auth/me')).status === 401);

const adm = await login('admitting');
const nurse = await login('supervisor');
const admin = await login('admin');

const matrix = [
  ['GET', '/api/summary', ['admitting', 'supervisor', 'admin']],
  ['GET', '/api/rooms', ['admitting', 'supervisor', 'admin']],
  ['GET', '/api/room-types', ['admitting', 'supervisor', 'admin']],
  ['GET', '/api/rooms/eligible?admission_id=1', ['supervisor']],
  ['GET', '/api/patients', ['admitting', 'supervisor']],
  ['GET', '/api/admissions', ['admitting', 'supervisor']],
  ['POST', '/api/patients', ['admitting']],
  ['POST', '/api/admissions/1/assign', ['supervisor']],
  ['POST', '/api/admissions/1/move', ['supervisor']],
  ['POST', '/api/admissions/1/discharge', ['supervisor']],
  ['POST', '/api/rooms', ['admin']],
  ['PATCH', '/api/rooms/1', ['admin']],
  ['PATCH', '/api/rooms/1/status', ['admin']],
  ['PATCH', '/api/rooms/1/amenities', ['admin']],
  ['DELETE', '/api/rooms/999999', ['admin']],
];
const roleClient = { admitting: adm, supervisor: nurse, admin };
for (const [method, path, allowed] of matrix) {
  const un = await anon.call(method, path, {});
  check(`${method} ${path}: signed out is 401`, un.status === 401, show(un));
  for (const [role, c] of Object.entries(roleClient)) {
    const res = await c.call(method, path, {});
    if (allowed.includes(role)) check(`${method} ${path}: ${role} passes the gate`, res.status !== 401 && res.status !== 403, show(res));
    else check(`${method} ${path}: ${role} is 403`, res.status === 403, show(res));
  }
}

// login lockout: 5 consecutive failures lock for 30 seconds (injected clock, no waiting)
let offset = 0;
store.setClock(() => Date.now() + offset);
const t = client();
let last;
for (let i = 0; i < 4; i++) {
  last = await t.post('/api/auth/login', { username: 'ghost', password: 'bad' + i });
  check(`failure ${i + 1} of 5 is the generic 401`, last.status === 401 && last.data.error === 'Invalid username or password.', show(last));
}
last = await t.post('/api/auth/login', { username: 'ghost', password: 'bad4' });
check('5th failure returns 429 with retry_after_seconds <= 30', last.status === 429 && last.data.retry_after_seconds >= 1 && last.data.retry_after_seconds <= 30, show(last));
const th = client();
for (let i = 0; i < 4; i++) await th.post('/api/auth/login', { username: 'admitting', password: 'bad' + i });
r = await th.post('/api/auth/login', { username: 'admitting@occuaid.local', password: 'bad' });
check('username and email share one lockout budget', r.status === 429, show(r));
r = await th.post('/api/auth/login', { username: 'supervisor', password: 'Supervisor2025!' });
check('locking one account does not lock another', r.status === 200, show(r));
offset += 31000;
r = await client().post('/api/auth/login', { username: 'admitting', password: 'Admitting2025!' });
check('account signs in once the lock has run out', r.status === 200, show(r));
for (const role of Object.keys(ACCOUNTS)) {
  const [username, password] = ACCOUNTS[role];
  let x;
  for (let i = 0; i < 5; i++) x = await client().post('/api/auth/login', { username, password: 'wrong' + i });
  check(`${role}: 5th failure locks (429)`, x.status === 429 && x.data.retry_after_seconds === 30, show(x));
  const reload = client(); // new tab or reload: nothing but stored data survives
  x = await reload.post('/api/auth/login', { username, password });
  check(`${role}: correct password during the lock is 429 with the seconds left`, x.status === 429 && x.data.retry_after_seconds === 30, show(x));
  offset += 12000;
  x = await reload.get(`/api/auth/lockout?username=${username}`);
  check(`${role}: lockout status restores the exact countdown`, x.status === 200 && x.data.locked === true && x.data.retry_after_seconds === 18, show(x));
  x = await reload.post('/api/auth/login', { username, password });
  check(`${role}: attempt during the lock reports the remaining seconds`, x.status === 429 && x.data.retry_after_seconds === 18 && /18 seconds/.test(x.data.error), show(x));
  offset += 18000;
  x = await reload.get(`/api/auth/lockout?username=${username}`);
  check(`${role}: status is clear after 30 seconds`, x.data.locked === false && x.data.retry_after_seconds === 0, show(x));
  x = await reload.post('/api/auth/login', { username, password });
  check(`${role}: signs in after the lock`, x.status === 200, show(x));
  for (let i = 0; i < 4; i++) x = await client().post('/api/auth/login', { username, password: 'again' + i });
  check(`${role}: success reset the count (4 more failures stay 401)`, x.status === 401, show(x));
  x = await client().post('/api/auth/login', { username, password });
  check(`${role}: correct password clears the count again`, x.status === 200, show(x));
}
r = await anon.get('/api/auth/lockout?username=nobody');
check('lockout status is public and clear for an unknown name', r.status === 200 && r.data.locked === false, show(r));

// ---------------------------------------------------------------- seed
let rooms = (await nurse.get('/api/rooms')).data;
check('seed: 32 rooms and 68 beds', rooms.length === 32 && rooms.reduce((n, x) => n + x.beds.length, 0) === 68);
const typeCount = {};
for (const x of rooms) typeCount[x.type_name] = (typeCount[x.type_name] || 0) + 1;
check('seed: room mix', typeCount['ICU Single'] === 3 && typeCount['ICU Three-Bed'] === 3 && typeCount.Isolation === 2 && typeCount.Private === 10
  && typeCount['Male Ward'] === 2 && typeCount['Female Ward'] === 2 && typeCount['Girl Kid Ward'] === 2 && typeCount['Boy Kid Ward'] === 2 && typeCount['Semi-Private'] === 6, JSON.stringify(typeCount));
let sum = (await admin.get('/api/summary')).data;
check('summary at start', sum.total_rooms === 32 && sum.total_beds === 68 && sum.occupied_beds === 0 && sum.available_beds === 68 && sum.maintenance_beds === 0 && sum.awaiting_placement === 0, JSON.stringify(sum));
check('occupant details only for nurses', rooms.every((x) => x.beds.every((b) => !('occupant' in b))) && (await adm.get('/api/rooms')).data.every((x) => x.beds.every((b) => !('occupant' in b))));

// ---------------------------------------------------------------- validation
const bad = async (name, over, field) => {
  const res = await adm.post('/api/patients', person(over));
  check(name, res.status === 422 && res.data.errors && field in res.data.errors, show(res));
};
r = await adm.post('/api/patients', {});
check('empty body reports every required field', r.status === 422 && ['first_name', 'last_name', 'birth_date', 'sex', 'contact_number'].every((f) => f in r.data.errors), show(r));
await bad('digits in a name rejected', { first_name: 'R2D2' }, 'first_name');
await bad('overlong name rejected', { last_name: 'a'.repeat(61) }, 'last_name');
await bad('future birth date rejected', { birth_date: '2999-01-01' }, 'birth_date');
await bad('impossible birth date rejected', { birth_date: '2020-02-30' }, 'birth_date');
await bad('birth date before 1900 rejected', { birth_date: '1899-12-31' }, 'birth_date');
await bad('short contact rejected', { contact_number: '0917123' }, 'contact_number');
await bad('letters in contact rejected', { contact_number: '0917abc4567' }, 'contact_number');
await bad('unknown sex rejected', { sex: 'Other' }, 'sex');
await bad('non-boolean flag rejected', { is_critical: 'maybe' }, 'is_critical');
r = await adm.post('/api/patients', person({ first_name: '  Maria   Cruz ', contact_number: '+63 917 123 4567', sex: 'f', is_critical: true }));
check('names trimmed, +63 contact normalised, sex case-insensitive', r.status === 201 && r.data.patient.first_name === 'Maria Cruz'
  && r.data.patient.contact_number === '09171234567' && r.data.patient.sex === 'Female' && r.data.patient.is_critical === true, show(r));
check('timestamp is Y-m-d H:i:s', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(r.data.admitted_at), r.data.admitted_at);
const manila = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
check('timestamp is Asia/Manila time (UTC+8)', r.data.admitted_at.slice(0, 16) === manila || Math.abs(Date.parse(r.data.admitted_at.replace(' ', 'T') + 'Z') - (Date.now() + 8 * 3600e3)) < 90e3, r.data.admitted_at);
const mariaAdm = r.data.admission_id;
r = await adm.post('/api/patients', person({ first_name: 'Maria Cruz', contact_number: '09171234567' }));
check('registered person is shown with AWAITING_PLACEMENT and no room', (await adm.get('/api/admissions')).data.some((x) => x.id === mariaAdm && x.status === 'AWAITING_PLACEMENT' && x.room_number === null && x.bed_id === null));
// invalid room-first input
r = await nurse.post(`/api/admissions/${mariaAdm}/assign`, {});
check('assign without room is 422 (room first)', r.status === 422 && 'room_id' in r.data.errors && 'bed_id' in r.data.errors, show(r));
check('move on an awaiting admission is 409', (await nurse.post(`/api/admissions/${mariaAdm}/move`, { room_id: 1, bed_id: 1 })).status === 409);
check('discharge on an awaiting admission is 409', (await nurse.post(`/api/admissions/${mariaAdm}/discharge`)).status === 409);
check('bad id is 400', (await nurse.post('/api/admissions/abc/discharge')).status === 400);

// ---------------------------------------------------------------- duplicates and episodes
const dupBase = person();
r = await adm.post('/api/patients', dupBase);
const first = r.data;
check('first registration 201, count 1', r.status === 201 && first.admissions_count === 1, show(r));
r = await adm.post('/api/patients', { ...dupBase, first_name: dupBase.first_name.toUpperCase() });
check('open admission duplicate (case-insensitive): 409 duplicate_active', r.status === 409 && r.data.error === 'duplicate_active', show(r));
r = await adm.post('/api/patients', { ...dupBase, confirm_duplicate: true });
check('duplicate_active cannot be overridden', r.status === 409 && r.data.error === 'duplicate_active', show(r));
r = await adm.post('/api/patients', { ...dupBase, birth_date: '1991-05-17' });
check('same name, different birth date registers normally', r.status === 201 && r.data.patient_id !== first.patient_id);
r = await assignTo(nurse, first.admission_id, 'PVT-101');
check('assign the first episode', r.status === 200 && r.data.status === 'ADMITTED', show(r));
r = await adm.post('/api/patients', dupBase);
check('still blocked while admitted', r.status === 409 && r.data.error === 'duplicate_active', show(r));
r = await nurse.post(`/api/admissions/${first.admission_id}/discharge`);
check('discharge the first episode', r.status === 200 && r.data.status === 'DISCHARGED' && r.data.discharged_at, show(r));
r = await adm.post('/api/patients', dupBase);
check('discharged match: 409 possible_duplicate warning', r.status === 409 && r.data.warning === 'possible_duplicate' && r.data.requires_confirmation === true, show(r));
let list = (await adm.get('/api/admissions')).data.filter((x) => x.patient.id === first.patient_id);
check('warning alone does not add an admission', list.length === 1 && list[0].admissions_count === 1);
r = await adm.post('/api/patients', { ...dupBase, is_critical: true, confirm_duplicate: true });
check('confirmed: new admission under the same patient, count 2', r.status === 201 && r.data.patient_id === first.patient_id && r.data.admission_id !== first.admission_id && r.data.admissions_count === 2 && r.data.existing_patient === true && r.data.patient.is_critical === true, show(r));
const pats = (await adm.get('/api/patients')).data.filter((x) => x.id === first.patient_id);
check('patient row not duplicated, status Awaiting again', pats.length === 1 && pats[0].admissions_count === 2 && pats[0].status === 'AWAITING_PLACEMENT', JSON.stringify(pats));

// ---------------------------------------------------------------- placement
const reg1 = await register(adm);
r = await assignTo(nurse, reg1.admission_id, 'PVT-101');
check('assign to a vacant private bed succeeds, no warnings', r.status === 200 && r.data.room_number === 'PVT-101' && r.data.bed_number === 1 && r.data.admissions_count === 1, show(r));
check('room status derives to Full', (await roomByNumber(nurse, 'PVT-101')).status === 'Full');
const reg2 = await register(adm);
const pvt1 = await roomByNumber(nurse, 'PVT-101');
r = await nurse.post(`/api/admissions/${reg2.admission_id}/assign`, { room_id: pvt1.id, bed_id: pvt1.beds[0].id });
check('occupied bed is a hard block (409)', r.status === 409 && /occupied/.test(r.data.error), show(r));
r = await nurse.post(`/api/admissions/${reg2.admission_id}/assign`, { room_id: pvt1.id, bed_id: pvt1.beds[0].id, confirm_warnings: true, warning_codes: [] });
check('confirmation cannot override an occupied bed', r.status === 409 && /occupied/.test(r.data.error), show(r));
const other = await roomByNumber(nurse, 'PVT-102');
r = await nurse.post(`/api/admissions/${reg2.admission_id}/assign`, { room_id: pvt1.id, bed_id: other.beds[0].id });
check('bed from another room is a hard block', r.status === 409 && /not in room/.test(r.data.error), show(r));
check('unknown room is 404', (await nurse.post(`/api/admissions/${reg2.admission_id}/assign`, { room_id: 99999, bed_id: 1 })).status === 404);
check('unknown admission is 404', (await nurse.post('/api/admissions/99999/assign', { room_id: 1, bed_id: 1 })).status === 404);
r = await admin.patch(`/api/rooms/${(await roomByNumber(nurse, 'SP-1')).id}/status`, { status: 'maintenance' });
check('admin sets SP-1 to maintenance', r.status === 200 && r.data.status === 'Under Maintenance', show(r));
sum = (await nurse.get('/api/summary')).data;
check('summary arithmetic holds with maintenance', sum.maintenance_beds === 2 && sum.occupied_beds + sum.available_beds + sum.maintenance_beds === sum.total_beds && sum.awaiting_placement >= 1, JSON.stringify(sum));
r = await assignTo(nurse, reg2.admission_id, 'SP-1', { confirm_warnings: true, warning_codes: [] });
check('maintenance room blocked even when confirmed', r.status === 409 && /maintenance/.test(r.data.error), show(r));
let elig = (await nurse.get(`/api/rooms/eligible?admission_id=${reg2.admission_id}`)).data;
check('eligible rooms exclude maintenance and full rooms, carry warnings', !elig.some((x) => ['SP-1', 'PVT-101'].includes(x.room_number)) && elig.length > 20 && elig.every((x) => Array.isArray(x.warnings) && typeof x.recommended === 'boolean') && elig[0].recommended);
check('eligible needs an id (422)', (await nurse.get('/api/rooms/eligible')).status === 422);
await admin.patch(`/api/rooms/${(await roomByNumber(nurse, 'SP-1')).id}/status`, { status: 'available' });

// warnings
const crit = await register(adm, { is_critical: true });
r = await assignTo(nurse, crit.admission_id, 'PVT-102');
check('critical patient in a non-ICU room warns CRITICAL_NOT_ICU', r.status === 409 && r.data.requires_confirmation === true && codes(r).join() === 'CRITICAL_NOT_ICU', show(r));
r = await assignTo(nurse, crit.admission_id, 'PVT-102', { confirm_warnings: true });
check('confirm without warning codes is rejected', r.status === 409 && r.data.requires_confirmation === true);
r = await assignTo(nurse, crit.admission_id, 'PVT-102', { confirm_warnings: true, warning_codes: ['WARD_MISMATCH'] });
check('confirm with the wrong codes is rejected', r.status === 409 && r.data.requires_confirmation === true);
check('nothing placed by rejected confirms', (await roomByNumber(nurse, 'PVT-102')).occupied === 0);
r = await assignTo(nurse, crit.admission_id, 'ICU-S1');
check('critical patient in ICU accepted with no warnings', r.status === 200, show(r));
r = await assignTo(nurse, (await register(adm)).admission_id, 'ICU-S2');
check('non-critical patient in ICU warns', r.status === 409 && codes(r).join() === 'NON_CRITICAL_IN_ICU', show(r));
r = await assignTo(nurse, (await register(adm)).admission_id, 'ISO-1');
check('non-contagious patient in Isolation warns', r.status === 409 && codes(r).join() === 'NOT_CONTAGIOUS_IN_ISOLATION', show(r));
const contagious = await register(adm, { is_contagious: true });
r = await assignTo(nurse, contagious.admission_id, 'SP-2');
check('contagious in a semi-private room warns CONTAGIOUS_NOT_ISOLATED', r.status === 409 && codes(r).join() === 'CONTAGIOUS_NOT_ISOLATED', show(r));
r = await assignTo(nurse, contagious.admission_id, 'SP-2', { confirm_warnings: true, warning_codes: ['CONTAGIOUS_NOT_ISOLATED'] });
check('exact confirmation succeeds', r.status === 200 && r.data.status === 'ADMITTED', show(r));
r = await assignTo(nurse, (await register(adm)).admission_id, 'SP-2');
check('non-contagious next to contagious warns', r.status === 409 && codes(r).join() === 'NON_CONTAGIOUS_WITH_CONTAGIOUS', show(r));
r = await assignTo(nurse, (await register(adm, { is_contagious: true })).admission_id, 'ISO-1');
check('contagious in Isolation has no warnings', r.status === 200, show(r));
r = await assignTo(nurse, (await register(adm, { sex: 'Female', birth_date: '1985-01-01' })).admission_id, 'MW-1');
check('adult woman in the Male Ward warns WARD_MISMATCH', r.status === 409 && codes(r).join() === 'WARD_MISMATCH', show(r));
r = await assignTo(nurse, (await register(adm, { sex: 'Female', birth_date: '1985-01-01' })).admission_id, 'FW-1');
check('adult woman in the Female Ward accepted', r.status === 200, show(r));
r = await assignTo(nurse, (await register(adm, { sex: 'Female', birth_date: dateAgo(5) })).admission_id, 'FW-1');
check('girl in an adult ward warns WARD_MISMATCH', r.status === 409 && codes(r).join() === 'WARD_MISMATCH', show(r));
r = await assignTo(nurse, (await register(adm, { sex: 'Female', birth_date: dateAgo(5) })).admission_id, 'GW-1');
check('girl in the Girl Kid Ward accepted', r.status === 200, show(r));
r = await assignTo(nurse, (await register(adm, { sex: 'Male', birth_date: dateAgo(5) })).admission_id, 'BW-1');
check('boy in the Boy Kid Ward accepted', r.status === 200, show(r));
r = await assignTo(nurse, (await register(adm, { is_critical: true, sex: 'Female', birth_date: dateAgo(30) })).admission_id, 'MW-2');
check('two warnings reported together, sorted', r.status === 409 && codes(r).join() === 'CRITICAL_NOT_ICU,WARD_MISMATCH', show(r));
r = await assignTo(nurse, (await register(adm, { is_critical: true, sex: 'Female', birth_date: dateAgo(30) })).admission_id, 'MW-2', { confirm_warnings: true, warning_codes: ['CRITICAL_NOT_ICU'] });
check('stale confirm missing a warning cannot bypass it', r.status === 409 && codes(r).length === 2, show(r));

// move and history
const mover = await register(adm);
await assignTo(nurse, mover.admission_id, 'PVT-103');
const before = (await nurse.get('/api/admissions')).data.find((x) => x.id === mover.admission_id);
const target = await roomByNumber(nurse, 'PVT-104');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: target.id, bed_id: target.beds[0].id });
check('move to a vacant bed succeeds', r.status === 200 && r.data.id === mover.admission_id, show(r));
const after = (await nurse.get('/api/admissions')).data.find((x) => x.id === mover.admission_id);
check('move lands in PVT-104, no new admission, moved_count 1', after.room_number === 'PVT-104' && after.moved_count === 1 && after.admissions_count === before.admissions_count && after.status === 'ADMITTED', JSON.stringify(after));
const p104 = await roomByNumber(nurse, 'PVT-104');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: p104.id, bed_id: p104.beds[0].id });
check('moving to the bed it is already in is 409', r.status === 409, show(r));
const hist = (await adm.get(`/api/admissions/${mover.admission_id}/placements`)).data;
check('history: MOVED with ended_at then ACTIVE', hist.length === 2 && hist[0].status === 'MOVED' && hist[0].ended_at && hist[1].status === 'ACTIVE' && hist[1].ended_at === null, JSON.stringify(hist));
const oldRoom = await roomByNumber(nurse, 'PVT-103');
check('old bed freed after the move', oldRoom.occupied === 0 && oldRoom.status === 'Available');
r = await nurse.post(`/api/admissions/${crit.admission_id}/move`, { room_id: (await roomByNumber(nurse, 'SP-3')).id, bed_id: (await roomByNumber(nurse, 'SP-3')).beds[0].id });
check('move out of ICU of a critical patient warns first', r.status === 409 && r.data.requires_confirmation === true, show(r));
r = await nurse.post(`/api/admissions/${mover.admission_id}/discharge`);
check('discharge succeeds, bed freed', r.status === 200 && r.data.status === 'DISCHARGED' && (await roomByNumber(nurse, 'PVT-104')).occupied === 0, show(r));
const hist2 = (await adm.get(`/api/admissions/${mover.admission_id}/placements`)).data;
check('history keeps MOVED and DISCHARGED', hist2.map((h) => h.status).join() === 'MOVED,DISCHARGED' && hist2[1].ended_at, JSON.stringify(hist2));
check('second discharge is 409', (await nurse.post(`/api/admissions/${mover.admission_id}/discharge`)).status === 409);
r = await assignTo(nurse, mover.admission_id, 'PVT-105');
check('discharged admission cannot be assigned', r.status === 409, show(r));
const all = (await adm.get('/api/admissions')).data;
const keys = all.map((x) => x.last_activity);
check('admissions newest activity first', keys.every((k, i) => i === 0 || keys[i - 1] >= k));
check('status filter works and unknown filter is 422', (await adm.get('/api/admissions?status=DISCHARGED')).data.every((x) => x.status === 'DISCHARGED') && (await adm.get('/api/admissions?status=BOGUS')).status === 422);
check('patient search filters by name and contact', (await adm.get('/api/patients?q=maria%20cruz')).data.length === 1 && (await adm.get('/api/patients?q=09171234567')).data.length === 1);
check('patient status filter', (await adm.get('/api/patients?status=ADMITTED')).data.every((x) => x.status === 'ADMITTED'));
check('nurse view shows occupants', (await roomByNumber(nurse, 'PVT-101')).beds[0].occupant.name.length > 0);

// ---------------------------------------------------------------- room administration
const types = (await admin.get('/api/room-types')).data;
const semi = types.find((x) => x.name === 'Semi-Private');
const ward = types.find((x) => x.name === 'Male Ward');
const iso = types.find((x) => x.name === 'Isolation');
sum = (await admin.get('/api/summary')).data;
const baseRooms = sum.total_rooms;
const baseBeds = sum.total_beds;
r = await admin.post('/api/rooms', { room_number: 'TST-1', room_type_id: ward.id, bed_capacity: 3, amenities: 'Couch, extra fan' });
const tst1 = r.data;
check('admin adds a room with 3 beds', r.status === 201 && tst1.beds.length === 3 && tst1.amenities === 'Couch, extra fan' && tst1.status === 'Available', show(r));
sum = (await admin.get('/api/summary')).data;
check('summary reflects the new room', sum.total_rooms === baseRooms + 1 && sum.total_beds === baseBeds + 3);
check('duplicate room number (any case) is 409', (await admin.post('/api/rooms', { room_number: 'tst-1', room_type_id: ward.id })).status === 409);
r = await admin.post('/api/rooms', { room_number: '', room_type_id: 0, bed_capacity: 9 });
check('invalid room fields are 422', r.status === 422 && 'room_number' in r.data.errors && 'bed_capacity' in r.data.errors && 'room_type_id' in r.data.errors, show(r));
r = await admin.post('/api/rooms', { room_number: 'TST-2', room_type_id: semi.id });
check('capacity and amenities default from the room type', r.status === 201 && r.data.beds.length === 2 && r.data.amenities === semi.default_amenities, show(r));
const tst2 = r.data;
r = await admin.post('/api/rooms', { room_number: 'TST-3', room_type_id: iso.id, bed_capacity: 2 });
check('multi-bed Isolation room is rejected', r.status === 422 && 'bed_capacity' in r.data.errors, show(r));
r = await admin.patch(`/api/rooms/${tst2.id}/amenities`, { amenities: 'Couch, Television' });
check('admin edits amenities', r.status === 200 && r.data.amenities === 'Couch, Television', show(r));
check('empty amenities is 422', (await admin.patch(`/api/rooms/${tst2.id}/amenities`, { amenities: '  ' })).status === 422);
check('unknown status is 422', (await admin.patch(`/api/rooms/${tst2.id}/status`, { status: 'broken' })).status === 422);
r = await admin.del(`/api/rooms/${tst2.id}`);
check('room with no history is deleted', r.status === 200 && r.data.result === 'deleted', show(r));
check('deleted room is gone', !(await admin.get('/api/rooms')).data.some((x) => x.id === tst2.id) && (await admin.del(`/api/rooms/${tst2.id}`)).status === 404);
// occupy TST-1 then test blocks
const occ = [];
for (let i = 0; i < 2; i++) {
  const reg = await register(adm);
  const room = await roomByNumber(nurse, 'TST-1');
  const res = await nurse.post(`/api/admissions/${reg.admission_id}/assign`, { room_id: room.id, bed_id: freeBed(room).id, confirm_warnings: true, warning_codes: ['WARD_MISMATCH'] });
  if (res.status === 409) {
    const w = codes(res);
    const again = await nurse.post(`/api/admissions/${reg.admission_id}/assign`, { room_id: room.id, bed_id: freeBed(room).id, confirm_warnings: true, warning_codes: w });
    occ.push(again.data);
  } else occ.push(res.data);
}
check('TST-1 holds two patients, status Near Full', (await roomByNumber(nurse, 'TST-1')).status === 'Near Full' && occ.every((o) => o.status === 'ADMITTED'));
check('maintenance blocked while patients are in the room', (await admin.patch(`/api/rooms/${tst1.id}/status`, { status: 'maintenance' })).status === 409);
check('removal blocked while patients are in the room', (await admin.del(`/api/rooms/${tst1.id}`)).status === 409);
check('admin room view carries no occupant details', (await admin.get('/api/rooms')).data.find((x) => x.id === tst1.id).beds.every((b) => !('occupant' in b)));
check('admin cannot read patients or admissions', (await admin.get('/api/patients')).status === 403 && (await admin.get('/api/admissions')).status === 403);
for (const o of occ) await nurse.post(`/api/admissions/${o.id}/discharge`);
r = await admin.patch(`/api/rooms/${tst1.id}/status`, { status: 'maintenance' });
check('maintenance allowed once the room is empty', r.status === 200 && r.data.status === 'Under Maintenance' && r.data.free === 0, show(r));
r = await admin.patch(`/api/rooms/${tst1.id}/status`, { status: 'available' });
check('room returns to Available', r.status === 200 && r.data.status === 'Available', show(r));
r = await admin.del(`/api/rooms/${tst1.id}`);
check('room with placement history is deactivated, not deleted', r.status === 200 && r.data.result === 'deactivated', show(r));
check('inactive room hidden from the list and summary', !(await admin.get('/api/rooms')).data.some((x) => x.id === tst1.id) && (await admin.get('/api/summary')).data.total_rooms === baseRooms);
check('removing it twice is 409', (await admin.del(`/api/rooms/${tst1.id}`)).status === 409);
check('removed room number stays reserved (409)', (await admin.post('/api/rooms', { room_number: 'TST-1', room_type_id: ward.id })).status === 409);
const hidden = (await nurse.get(`/api/rooms/${tst1.id}/beds`));
check('removed room beds route is 404', hidden.status === 404);
const reg3 = await register(adm);
r = await nurse.post(`/api/admissions/${reg3.admission_id}/assign`, { room_id: tst1.id, bed_id: tst1.beds[0].id });
check('a removed room cannot be assigned', r.status === 409, show(r));
check('discharged history survives the room removal', (await adm.get(`/api/admissions/${occ[0].id}/placements`)).data.length === 1);

// ---------------------------------------------------------------- shared state and persistence
const second = await login('supervisor');
const seen = await roomByNumber(second, 'PVT-101');
check('a second session sees placements made by the first', seen.occupied === 1 && seen.beds[0].occupant.name.length > 0);
const snapshot = local.getItem(store.STATE_KEY);
check('state persists as one localStorage document with a version', JSON.parse(snapshot).version === 1);
store.reset();
r = await anon.get('/api/auth/me');
check('reset clears session', r.status === 401);
r = await anon.post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
check('store re-seeds after reset', r.status === 200 && (await anon.get('/api/summary')).data.total_rooms === 32);

// ---------------------------------------------------------------- login does not clobber concurrent writes
{
  const adm2 = await login('admitting');
  const before = (await adm2.get('/api/patients')).data.length;
  const subtle = globalThis.crypto.subtle;
  const realDigest = subtle.digest.bind(subtle);
  let injected = false;
  subtle.digest = async (...args) => {
    if (!injected) {
      injected = true;
      await register(adm2); // another tab writes while the login is hashing
    }
    return realDigest(...args);
  };
  const bad = await client().post('/api/auth/login', { username: 'admin', password: 'wrong-password' });
  injected = false;
  const good = await client().post('/api/auth/login', { username: 'supervisor', password: 'Supervisor2025!' });
  subtle.digest = realDigest;
  check('failed login still answers 401', bad.status === 401, show(bad));
  check('successful login in a race still answers 200', good.status === 200, show(good));
  check('concurrent write survives failed and successful logins', (await adm2.get('/api/patients')).data.length === before + 2);
}

// ---------------------------------------------------------------- sorting and uniqueness
{
  const adm4 = await login('admitting');
  const nurse4 = await login('supervisor');
  const admin4 = await login('admin');
  const types4 = (await admin4.get('/api/room-types')).data;
  const icu = types4.find((x) => x.name === 'ICU Single');
  const priv = types4.find((x) => x.name === 'Private');
  const semi4 = types4.find((x) => x.name === 'Semi-Private');
  for (const [n, ty] of [['ICU-104', icu], ['ICU-103', icu], ['Room 10', priv], ['Room 2', priv]]) await admin4.post('/api/rooms', { room_number: n, room_type_id: ty.id });
  const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
  const sortedOk = (list) => list.every((x, i) => i === 0 || natural(list[i - 1].type_name, x.type_name) < 0
    || (list[i - 1].type_name === x.type_name && natural(list[i - 1].room_number, x.room_number) <= 0));
  for (const [label, c] of [['nurse', nurse4], ['admin', admin4], ['admitting', adm4]]) {
    const list = (await c.get('/api/rooms')).data;
    const nums = list.map((x) => x.room_number);
    check(`${label}: ICU-104 after ICU-103 although created first`, nums.indexOf('ICU-103') < nums.indexOf('ICU-104'));
    check(`${label}: Room 2 before Room 10`, nums.indexOf('Room 2') < nums.indexOf('Room 10'));
    check(`${label}: whole list in type then natural order`, sortedOk(list));
  }
  const p = await register(adm4);
  const elig = (await nurse4.get(`/api/rooms/eligible?admission_id=${p.admission_id}`)).data;
  const firstOther = elig.findIndex((x) => !x.recommended);
  check('assign list: recommended first', firstOther === -1 || elig.slice(firstOther).every((x) => !x.recommended));
  check('assign list: each group in type then natural order', [true, false].every((g) => sortedOk(elig.filter((x) => x.recommended === g))));
  const en = elig.map((x) => x.room_number);
  check('assign list: Room 2 before Room 10, ICU-103 before ICU-104', en.indexOf('Room 2') < en.indexOf('Room 10') && en.indexOf('ICU-103') < en.indexOf('ICU-104'));

  const DUP = 'This room number already exists. Please enter a unique room number.';
  const mk = (n) => admin4.post('/api/rooms', { room_number: n, room_type_id: semi4.id });
  const uniq = (await mk('UQ-1')).data;
  for (const v of ['UQ-1', 'uq-1', 'Uq-1', ' UQ-1 ', 'UQ-1  ']) {
    const x = await mk(v);
    check(`create '${v}' is rejected with the exact message`, x.status === 409 && x.data.error === DUP && x.data.errors.room_number === DUP, show(x));
  }
  const other = (await mk('UQ-2')).data;
  let x = await admin4.patch(`/api/rooms/${other.id}`, { room_number: ' uq-1 ' });
  check('edit to another room number (case, spaces) is rejected', x.status === 409 && x.data.error === DUP, show(x));
  x = await admin4.patch(`/api/rooms/${other.id}`, { room_number: 'UQ-2' });
  check('edit keeping its own number is allowed', x.status === 200 && x.data.room_number === 'UQ-2', show(x));
  x = await admin4.patch(`/api/rooms/${other.id}`, { room_number: 'uq-2' });
  check('edit changing only its own number case is allowed', x.status === 200 && x.data.room_number === 'uq-2', show(x));
  x = await admin4.patch(`/api/rooms/${other.id}`, { room_number: '' });
  check('edit with an empty number is 422', x.status === 422 && 'room_number' in x.data.errors, show(x));
  await nurse4.post(`/api/admissions/${p.admission_id}/assign`, { room_id: uniq.id, bed_id: uniq.beds[0].id });
  await nurse4.post(`/api/admissions/${p.admission_id}/discharge`);
  x = await admin4.del(`/api/rooms/${uniq.id}`);
  check('room with history is deactivated', x.status === 200 && x.data.result === 'deactivated', show(x));
  x = await mk('uq-1');
  check('inactive room keeps its number reserved', x.status === 409 && x.data.error === DUP, show(x));
  x = await admin4.patch(`/api/rooms/${other.id}`, { room_number: 'UQ-1' });
  check('editing onto an inactive room number is rejected', x.status === 409 && x.data.error === DUP, show(x));
  x = await admin4.del(`/api/rooms/${other.id}`);
  check('room without history is deleted', x.status === 200 && x.data.result === 'deleted', show(x));
  x = await mk('uq-2');
  check('a hard-deleted room frees its number', x.status === 201, show(x));
}

// ---------------------------------------------------------------- storage write failures
{
  const adm3 = await login('admitting');
  const realSet = local.setItem;
  local.setItem = () => { throw new Error('QuotaExceededError'); };
  const r2 = await adm3.post('/api/patients', person());
  local.setItem = realSet;
  check('storage write failure is 507 with a clear message', r2.status === 507 && /storage is full or unavailable/.test(r2.data.error), show(r2));
}

console.log(`\n${passed} passed, ${failed} failed (in-browser store)`);
process.exit(failed ? 1 : 0);
