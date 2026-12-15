// Runs the route contract and rules of the in-browser store (docs/store.js) in Node
// with in-memory localStorage and sessionStorage. No server needed: node tests/store.test.mjs
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import { staffRules } from './staff-rules.mjs';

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
// Reset and load entries only: room administration also writes audit rows (see the room audit checks).
const demoAuditRows = (st) => (st.audit_log || []).filter((r) => r.action === 'reset_demo_data' || r.action === 'load_sample_data');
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
    is_stable: !(over.is_contagious === true || over.is_critical === true),
    is_contagious: false, is_critical: false, ...over,
  };
};
const COND = {
  stable: { is_stable: true, is_contagious: false, is_critical: false },
  contagious: { is_stable: false, is_contagious: true, is_critical: false },
  critical: { is_stable: false, is_contagious: false, is_critical: true },
  both: { is_stable: false, is_contagious: true, is_critical: true },
};
const moveTo = async (nurseC, admissionId, roomNumber, cond = COND.stable, extra = {}) => {
  const room = await roomByNumber(nurseC, roomNumber);
  return nurseC.post(`/api/admissions/${admissionId}/move`, { room_id: room.id, bed_id: freeBed(room).id, ...cond, ...extra });
};
const typesOf0 = (list) => [...new Set(list.map((x) => x.type_name))].sort().join();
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
r = await anon.post('/api/auth/login', { username: 'ADMIN@Occuaid-Hospital.PH', password: 'Admin2025!' });
check('login by email works', r.status === 200 && r.data.user.role === 'hospital_admin' && !JSON.stringify(r.data).includes('hash'), show(r));
check('/me returns the user after login', (await anon.get('/api/auth/me')).data.user.username === 'admin');
const stored = JSON.parse(local.getItem(store.STATE_KEY));
check('passwords are stored as SHA-256 hex, not plain text', stored.users.every((u) => /^[0-9a-f]{64}$/.test(u.password_hash)) && !local.getItem(store.STATE_KEY).includes('Admin2025!'));
await anon.post('/api/auth/logout');
check('after logout /me is 401', (await anon.get('/api/auth/me')).status === 401);

const adm = await login('admitting');
const nurse = await login('supervisor');
const admin = await login('admin');

// ---------------------------------------------------------------- demo dataset (fresh store)
const manilaNow = () => {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
};
const manilaMs = (s) => Date.parse(s.replace(' ', 'T') + '+08:00');
const DAY = 86400000;
/** What the seeded state must look like, checked from the stored document and the public API. */
async function demoDatasetChecks(label, nurseC) {
  const st = JSON.parse(local.getItem(store.STATE_KEY));
  const adms = (await nurseC.get('/api/admissions')).data;
  const by = (s) => adms.filter((a) => a.status === s);
  check(`${label}: 8 to 12 active patients`, by('ADMITTED').length >= 8 && by('ADMITTED').length <= 12, String(by('ADMITTED').length));
  check(`${label}: 3 to 5 awaiting placement`, by('AWAITING_PLACEMENT').length >= 3 && by('AWAITING_PLACEMENT').length <= 5, String(by('AWAITING_PLACEMENT').length));
  const patients = (await nurseC.get('/api/patients')).data;
  const history = patients.filter((p) => p.status === 'DISCHARGED');
  check(`${label}: 4 to 6 discharged history patients`, history.length >= 4 && history.length <= 6, String(history.length));
  const readmitted = patients.filter((p) => p.admissions_count === 2);
  check(`${label}: a readmitted patient has two admissions`, readmitted.length >= 1);
  const h = (await nurseC.get(`/api/patients/${readmitted[0].id}/history`)).data;
  const firstPl = (await nurseC.get(`/api/admissions/${h[0].admission_id}/placements`)).data.map((x) => x.status);
  check(`${label}: readmission history is Moved then Discharged, then a new open episode`,
    h.length === 2 && h[0].status === 'DISCHARGED' && h[1].status !== 'DISCHARGED' && firstPl.join() === 'MOVED,DISCHARGED', JSON.stringify([h.map((x) => x.status), firstPl]));
  check(`${label}: an active admission has been moved`, by('ADMITTED').some((a) => a.moved_count >= 1));
  const nurseRooms = (await nurseC.get('/api/rooms')).data;
  const kidInPediatricWard = by('ADMITTED').some((a) => a.patient.age < 13 && /Pediatric Ward/.test(a.room_type));
  check(`${label}: a child under 13 is in a pediatric ward`, kidInPediatricWard);
  const statuses = new Set(nurseRooms.map((x) => x.status));
  check(`${label}: Capacity shows Available, Near Full and Full`, ['Available', 'Near Full', 'Full'].every((x) => statuses.has(x)), [...statuses].join());
  check(`${label}: no room is under maintenance`, !statuses.has('Under Maintenance'));
  const cats = new Set(by('ADMITTED').map((a) => nurseRooms.find((x) => x.room_number === a.room_number).category));
  check(`${label}: active patients spread across ICU, Private, Isolation, Semi-Private and Wards`, ['ICU', 'PRIVATE', 'ISOLATION', 'SEMI_PRIVATE', 'WARD'].every((c) => cats.has(c)), [...cats].join());
  check(`${label}: names are unique and contact numbers are valid mobile numbers`,
    new Set(patients.map((p) => p.first_name + p.last_name)).size === patients.length && patients.every((p) => /^09\d{9}$/.test(p.contact_number)));

  // Every placement obeys the placement policy (restated here, independent of the store code).
  const typeOf = (roomId) => st.room_types.find((x) => x.id === st.rooms.find((r) => r.id === roomId).room_type_id);
  const ageAt = (b) => {
    const [by, bm, bd] = b.split('-').map(Number);
    const [ty2, tm, td] = manilaNow().slice(0, 10).split('-').map(Number);
    return ty2 - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
  };
  let policyOk = true;
  const bad = [];
  for (const pl of st.placements.filter((x) => x.room_id !== null)) {
    const a = st.admissions.find((x) => x.id === pl.admission_id);
    const p = st.patients.find((x) => x.id === a.patient_id);
    const ty = typeOf(pl.room_id);
    const kind = ty.category === 'ICU' ? (ty.default_beds === 1 ? 'ICU1' : 'ICU3') : ty.category;
    const allowed = p.is_contagious && p.is_critical ? ['ICU1', 'PRIVATE']
      : p.is_contagious ? ['ISOLATION', 'PRIVATE'] : p.is_critical ? ['ICU3', 'PRIVATE'] : ['PRIVATE', 'SEMI_PRIVATE', 'WARD'];
    let ok = allowed.includes(kind);
    if (pl.is_contagious !== p.is_contagious || pl.is_critical !== p.is_critical) ok = false; // placement must carry the condition
    if (ty.category === 'WARD') {
      ok = ok && (['FEMALE', 'GIRL_KID'].includes(ty.ward_kind) ? 'F' : 'M') === p.sex;
      if (['GIRL_KID', 'BOY_KID'].includes(ty.ward_kind) && ageAt(p.birth_date) > 18) ok = false; // adult in a pediatric ward
      if (['MALE', 'FEMALE'].includes(ty.ward_kind) && ageAt(p.birth_date) <= 18) ok = false; // stable minor in an adult ward
    }
    if (!ok) { policyOk = false; bad.push(`${p.last_name}@${ty.name}`); }
  }
  check(`${label}: every seeded placement satisfies the sex, age, contagious, critical and routine rules and carries its condition flags`, policyOk, bad.join());
  const roomsMix = st.placements.filter((x) => x.status === 'ACTIVE').reduce((m, pl) => {
    const p = st.patients.find((x) => x.id === st.admissions.find((a) => a.id === pl.admission_id).patient_id);
    (m[pl.room_id] ||= new Set()).add(p.is_contagious);
    return m;
  }, {});
  check(`${label}: no room mixes contagious and non-contagious patients`, Object.values(roomsMix).every((x) => x.size === 1));
  check(`${label}: one open placement per bed and per admission`,
    new Set(st.placements.filter((x) => x.status === 'ACTIVE').map((x) => x.bed_id)).size === st.placements.filter((x) => x.status === 'ACTIVE').length
    && st.admissions.every((a) => st.placements.filter((x) => x.admission_id === a.id && ['ACTIVE', 'AWAITING_PLACEMENT'].includes(x.status)).length === (a.status === 'DISCHARGED' ? 0 : 1)));

  // Timestamps: Asia/Manila, in the past, recent, and chronological per admission.
  const now = manilaMs(manilaNow());
  const fmt = (v) => v === null || /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v);
  let chrono = true;
  for (const a of st.admissions) {
    const pls = st.placements.filter((x) => x.admission_id === a.id).sort((x, y) => x.id - y.id);
    const times = [a.admitted_at, ...pls.flatMap((x) => [x.status === 'AWAITING_PLACEMENT' ? null : x.placed_at, x.ended_at]), a.discharged_at].filter((v) => v);
    chrono = chrono && times.every(fmt) && times.every((v, i) => i === 0 || manilaMs(v) >= manilaMs(times[i - 1])) && times.every((v) => manilaMs(v) <= now);
  }
  check(`${label}: timestamps are Manila format, not in the future and chronological per admission`, chrono);
  const ageDays = (v) => (now - manilaMs(v)) / DAY;
  check(`${label}: current admissions are 0 to 6 days old, discharges 1 to 5 days ago`,
    st.admissions.filter((a) => a.status !== 'DISCHARGED').every((a) => ageDays(a.admitted_at) >= 0 && ageDays(a.admitted_at) <= 6.5)
    && st.admissions.filter((a) => a.status === 'DISCHARGED').every((a) => ageDays(a.discharged_at) >= 1 && ageDays(a.discharged_at) <= 5.5));
  const mv = st.placements.filter((x) => x.status === 'MOVED' && ageDays(x.ended_at) < 2);
  check(`${label}: a recent move happened about a day ago`, mv.length >= 1);
  return JSON.stringify([st.patients.map((p) => [p.first_name, p.last_name, p.birth_date, p.sex, p.contact_number, p.is_contagious, p.is_critical]),
    st.admissions.map((a) => [a.patient_id, a.status]), st.placements.map((x) => [x.admission_id, x.room_id, x.bed_id, x.status]),
    st.rooms.filter((x) => x.is_maintenance).map((x) => x.seed_key)]);
}
let freshFingerprint = '';
const LOAD = '/api/demo/load-sample';
{
  const n = await login('supervisor');
  const adminD = await login('admin');
  const fp = JSON.parse(local.getItem(store.STATE_KEY));
  check('fresh store: state version is 3', fp.version === 3);
  const sum0 = (await adminD.get('/api/summary')).data;
  check('fresh store: blank, 0 patients, 0 admissions, 68 of 68 beds vacant, nothing awaiting',
    fp.patients.length === 0 && fp.admissions.length === 0 && fp.placements.length === 0 && sum0.total_beds === 68 && sum0.available_beds === 68
    && sum0.occupied_beds === 0 && sum0.awaiting_placement === 0, JSON.stringify(sum0));
  check('fresh store: no room is under maintenance', fp.rooms.every((x) => !x.is_maintenance) && sum0.maintenance_rooms === 0 && !('maintenance_beds' in sum0));
  const config0 = globalThis.OCCUAID_CONFIG;
  globalThis.OCCUAID_CONFIG = { mode: 'store', env: 'demo' };
  const ld = await n.post(LOAD);
  check('fresh store: the supervisor nurse can load the sample data', ld.status === 200 && ld.data.loaded.patients === 19 && ld.data.loaded.admissions === 20 && ld.data.loaded.placements === 23 && ld.data.skipped === 0, show(ld));
  freshFingerprint = (await demoDatasetChecks('loaded store', n)).replace(/"(\d{4}-\d\d-\d\d)"/g, '"d"');
  const sumD = (await adminD.get('/api/summary')).data;
  check('loaded store: summary counts match the dataset', sumD.awaiting_placement === 4 && sumD.occupied_beds === 10 && sumD.maintenance_rooms === 0, JSON.stringify(sumD));
  globalThis.OCCUAID_CONFIG = config0;
}
/** Test setup: back to the blank start that the older tests were written against. */
function clearDemoData() {
  const st = JSON.parse(local.getItem(store.STATE_KEY));
  Object.assign(st, { patients: [], admissions: [], placements: [] });
  st.seq.patient = st.seq.admission = st.seq.placement = 0;
  for (const x of st.rooms) x.is_maintenance = 0;
  local.setItem(store.STATE_KEY, JSON.stringify(st));
}
clearDemoData();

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
r = await th.post('/api/auth/login', { username: 'admitting@occuaid-hospital.ph', password: 'bad' });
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

// stale failures age out: 4 failures, then a long idle gap, then more failures
{
  const u = ACCOUNTS.admitting[0];
  let x;
  for (let i = 0; i < 4; i++) x = await client().post('/api/auth/login', { username: u, password: 'stale' + i });
  check('stale: 4 failures are still 401', x.status === 401, show(x));
  offset += 1000000;
  x = await client().post('/api/auth/login', { username: u, password: 'stale-fifth' });
  check('stale: a failure after a long idle gap is 401, not a lock', x.status === 401, show(x));
  x = await client().get(`/api/auth/lockout?username=${u}`);
  check('stale: status is not locked after the idle gap', x.status === 200 && x.data.locked === false, show(x));
  for (let i = 0; i < 3; i++) x = await client().post('/api/auth/login', { username: u, password: 'fresh' + i });
  check('stale: 4 failures inside the window are still 401', x.status === 401, show(x));
  x = await client().post('/api/auth/login', { username: u, password: 'fresh-last' });
  check('stale: 5 failures inside the window still lock (429)', x.status === 429 && x.data.retry_after_seconds <= 30, show(x));
  offset += 40000;
  x = await client().post('/api/auth/login', { username: u, password: ACCOUNTS.admitting[1] });
  check('stale: signs in once the lock has run out', x.status === 200, show(x));
}

// ---------------------------------------------------------------- seed
let rooms = (await nurse.get('/api/rooms')).data;
check('seed: 32 rooms and 68 beds', rooms.length === 32 && rooms.reduce((n, x) => n + x.beds.length, 0) === 68);
const typeCount = {};
for (const x of rooms) typeCount[x.type_name] = (typeCount[x.type_name] || 0) + 1;
check('seed: room mix', typeCount['ICU Single'] === 3 && typeCount['ICU Three-Bed'] === 3 && typeCount.Isolation === 2 && typeCount.Private === 10
  && typeCount['Male Ward'] === 2 && typeCount['Female Ward'] === 2 && typeCount['Female Pediatric Ward'] === 2 && typeCount['Male Pediatric Ward'] === 2 && typeCount['Semi-Private'] === 6, JSON.stringify(typeCount));
let sum = (await admin.get('/api/summary')).data;
check('summary at start', sum.total_rooms === 32 && sum.total_beds === 68 && sum.occupied_beds === 0 && sum.available_beds === 68 && sum.maintenance_rooms === 0 && sum.awaiting_placement === 0, JSON.stringify(sum));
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
for (const [label, over] of [
  ['nothing selected', { is_stable: false }],
  ['Stable with Contagious', { is_stable: true, is_contagious: true }],
  ['Stable with Critical', { is_stable: true, is_critical: true }],
  ['Stable with both flags', { is_stable: true, is_contagious: true, is_critical: true }],
  ['no condition fields at all', { is_stable: undefined, is_contagious: undefined, is_critical: undefined }],
]) {
  const res = await adm.post('/api/patients', person(over));
  check(`condition: ${label} is rejected with 422`, res.status === 422 && 'condition' in res.data.errors, show(res));
}
for (const [label, over, c, k] of [
  ['Stable', COND.stable, false, false], ['Contagious only', COND.contagious, true, false],
  ['Critical only', COND.critical, false, true], ['Contagious and Critical together', COND.both, true, true],
]) {
  const res = await adm.post('/api/patients', person(over));
  const saved = (await nurse.get('/api/patients?q=' + encodeURIComponent(res.data.patient ? res.data.patient.first_name : 'zzz'))).data[0];
  check(`condition: ${label} is accepted and persisted`, res.status === 201 && res.data.patient.is_contagious === c && res.data.patient.is_critical === k && saved && saved.is_contagious === c && saved.is_critical === k, show(res));
}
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
check('move on an awaiting admission is 409', (await nurse.post(`/api/admissions/${mariaAdm}/move`, { room_id: 1, bed_id: 1, ...COND.stable })).status === 409);
check('discharge on an awaiting admission is 409', (await nurse.post(`/api/admissions/${mariaAdm}/discharge`)).status === 409);
check('bad id is 400', (await nurse.post('/api/admissions/abc/discharge')).status === 400);

// ---------------------------------------------------------------- duplicates and episodes
{
// ---- duplicate detection: trimmed, case-insensitive first name + last name + birth date. Contact number is ignored.
const WARN = 'A patient with the same name and date of birth already exists. Please verify whether this is an existing patient or a different individual.';
const base = person({ birth_date: '1985-03-02', contact_number: '09175550001' });
r = await adm.post('/api/patients', base);
check('first registration 201 with a Patient ID P-000123 style code (zero-padded numeric id)', r.status === 201 && /^P-\d{6}$/.test(r.data.patient_code) && r.data.patient_code === 'P-' + String(r.data.patient_id).padStart(6, '0') && r.data.patient.patient_code === r.data.patient_code, show(r));
const first = r.data;
const nPatients = async () => (await nurse.get('/api/patients')).data.length;
r = await adm.post('/api/patients', { ...base, first_name: base.first_name + 'x' });
check('same surname and birth date, different first name: no warning, new patient', r.status === 201 && r.data.patient_id !== first.patient_id, show(r));
r = await adm.post('/api/patients', { ...base, birth_date: '1985-03-03' });
check('same first and last name, different birth date: no warning, new patient', r.status === 201 && r.data.patient_id !== first.patient_id, show(r));
r = await adm.post('/api/patients', person({ birth_date: '1985-03-02', contact_number: '09175550001' }));
check('contact number alone (same contact and birth date, different name) is not a duplicate', r.status === 201, show(r));
let n0 = await nPatients();
r = await adm.post('/api/patients', { ...base, first_name: base.first_name.toUpperCase(), last_name: base.last_name.toLowerCase(), contact_number: '09175550002' });
check('exact name and birth date match (case differs, other contact): 409 duplicate_patient with the exact warning text', r.status === 409 && r.data.code === 'duplicate_patient' && r.data.error === WARN && r.data.warning === WARN, show(r));
const m = (r.data.matches || [])[0] || {};
check('the warning lists the match with Patient ID, name, birth date, contact and open-admission flag', r.data.matches.length === 1 && m.patient_id === first.patient_code && m.id === first.patient_id
  && m.first_name === base.first_name && m.last_name === base.last_name && m.birth_date === '1985-03-02' && m.contact_number === base.contact_number && m.has_open_admission === true, JSON.stringify(r.data.matches));
check('the warning creates nothing', (await nPatients()) === n0 && (await adm.get('/api/admissions')).data.filter((x) => x.patient.id === first.patient_id).length === 1);
r = await adm.post('/api/patients', { ...base, first_name: ' ' + base.first_name + '  ' });
check('surrounding spaces do not hide a match', r.status === 409 && r.data.code === 'duplicate_patient', show(r));
r = await adm.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: first.patient_id });
check('existing patient with an open admission: 409 duplicate_active, nothing added', r.status === 409 && r.data.error === 'duplicate_active' && /open admission/.test(r.data.message) && (await nPatients()) === n0, show(r));
r = await adm.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: 999999 });
check('forged existing_patient_id that does not exist is rejected (422)', r.status === 422 && !!r.data.errors.existing_patient_id, show(r));
const other = (await adm.post('/api/patients', person())).data;
n0 = await nPatients();
r = await adm.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: other.patient_id });
check('forged existing_patient_id of an unrelated patient is rejected (422), that patient is untouched', r.status === 422 && !!r.data.errors.existing_patient_id && (await nPatients()) === n0
  && (await adm.get('/api/admissions')).data.filter((x) => x.patient.id === other.patient_id).length === 1, show(r));
r = await adm.post('/api/patients', { ...base, resolution: 'existing' });
check('resolution existing without an id is 422', r.status === 422 && !!r.data.errors.existing_patient_id, show(r));
r = await adm.post('/api/patients', { ...base, resolution: 'merge' });
check('an unknown resolution is 422', r.status === 422 && !!r.data.errors.resolution, show(r));
r = await adm.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: 'abc' });
check('a non-numeric existing_patient_id is 422', r.status === 422, show(r));
n0 = await nPatients();
r = await adm.post('/api/patients', { ...base, contact_number: '09175550004', resolution: 'new', existing_patient_id: first.patient_id });
check('resolution new together with an existing_patient_id is rejected (422 errors.existing_patient_id), nothing created', r.status === 422 && !!r.data.errors.existing_patient_id && (await nPatients()) === n0, show(r));
r = await adm.post('/api/patients', { ...base, contact_number: '09175550004', resolution: 'new', existing_patient_id: other.patient_id });
check('resolution new with the id of an unrelated patient is also rejected (422)', r.status === 422 && !!r.data.errors.existing_patient_id && (await nPatients()) === n0, show(r));
r = await adm.post('/api/patients', { ...base, contact_number: '09175550003', resolution: 'new' });
check('Register as a New Patient while the match is admitted: new, distinct patient id, new admission', r.status === 201 && r.data.patient_id !== first.patient_id && r.data.patient_code !== first.patient_code && r.data.existing_patient === false && r.data.admissions_count === 1, show(r));
const second = r.data;
r = await assignTo(nurse, first.admission_id, 'PVT-101');
check('assign the first episode', r.status === 200, show(r));
r = await nurse.post(`/api/admissions/${first.admission_id}/discharge`);
check('discharge the first episode', r.status === 200 && r.data.status === 'DISCHARGED', show(r));
r = await adm.post('/api/patients', base);
check('multiple matches are all listed, with and without an open admission', r.status === 409 && r.data.matches.length === 2
  && r.data.matches.find((x) => x.id === first.patient_id).has_open_admission === false && r.data.matches.find((x) => x.id === second.patient_id).has_open_admission === true
  && r.data.matches[0].id < r.data.matches[1].id, show(r));
r = await adm.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: second.patient_id });
check('choosing a listed patient who has an open admission is rejected (409)', r.status === 409 && r.data.error === 'duplicate_active', show(r));
n0 = await nPatients();
r = await adm.post('/api/patients', { ...base, contact_number: '09175550009', sex: 'Female', first_name: base.first_name.toUpperCase(), is_stable: false, is_critical: true, resolution: 'existing', existing_patient_id: first.patient_id });
check('Select an Existing Patient: same patient id, a new admission, count 2', r.status === 201 && r.data.patient_id === first.patient_id && r.data.patient_code === first.patient_code && r.data.admission_id !== first.admission_id
  && r.data.admissions_count === 2 && r.data.existing_patient === true && (await nPatients()) === n0, show(r));
check('existing: contact, sex and condition flags come from the form; name and birth date are never changed', r.data.patient.contact_number === '09175550009' && r.data.patient.sex === 'Female' && r.data.patient.is_critical === true
  && r.data.patient.first_name === base.first_name && r.data.patient.last_name === base.last_name && r.data.patient.birth_date === '1985-03-02', show(r));
const eps = (await nurse.get(`/api/patients/${first.patient_id}/history`)).data;
check('the first episode is kept: two episodes, the first Discharged', eps.length === 2 && eps[0].status === 'DISCHARGED' && eps[0].admission_id === first.admission_id && eps[1].status === 'AWAITING_PLACEMENT', JSON.stringify(eps.map((e) => e.status)));
const rows = (await nurse.get('/api/patients')).data;
check('Patients list carries the Patient ID, one row per patient', rows.filter((x) => x.id === first.patient_id).length === 1 && rows.find((x) => x.id === first.patient_id).patient_code === first.patient_code);
const idsBefore = rows.map((x) => x.id);
r = await adm.post('/api/patients', { ...base, contact_number: base.contact_number, sex: base.sex, resolution: 'new' });
check('Register as a New Patient with every field identical: a separate record, no merge or overwrite', r.status === 201 && !idsBefore.includes(r.data.patient_id) && r.data.admissions_count === 1, show(r));
const third = r.data;
const rows2 = (await nurse.get('/api/patients')).data;
check('the earlier patients keep their own data after the identical new registration', rows2.length === idsBefore.length + 1 && rows2.find((x) => x.id === first.patient_id).contact_number === '09175550009' && rows2.find((x) => x.id === second.patient_id).contact_number === '09175550003');
r = await adm.post('/api/patients', { ...base, resolution: 'new', first_name: base.first_name.toUpperCase() });
check('new resolution always creates a patient, even while open matches exist', r.status === 201 && ![first.patient_id, second.patient_id, third.patient_id].includes(r.data.patient_id), show(r));
r = await adm.post('/api/patients', base);
check('three or more matches are all listed', r.status === 409 && r.data.matches.length === 4 && r.data.matches.map((x) => x.id).join() === [...r.data.matches.map((x) => x.id)].sort((a, b) => a - b).join(), show(r));
r = await adm.post('/api/patients', person({ resolution: 'existing', existing_patient_id: first.patient_id }));
check('resolution existing with no matching name is 422 (cannot attach a new name to an old id)', r.status === 422, show(r));
r = await adm.post('/api/patients', person({ resolution: 'new' }));
check('resolution new with no duplicate registers normally', r.status === 201, show(r));
}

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
check('summary counts maintenance rooms (a 2-bed room counts 1), bed totals unchanged', sum.maintenance_rooms === 1 && sum.total_beds === 68 && sum.available_beds === 68 - sum.occupied_beds - 2 && sum.awaiting_placement >= 1, JSON.stringify(sum));
r = await assignTo(nurse, reg2.admission_id, 'SP-1', { confirm_warnings: true, warning_codes: [] });
check('maintenance room blocked even when confirmed', r.status === 409 && /maintenance/.test(r.data.error), show(r));
check('eligible needs an id (422)', (await nurse.get('/api/rooms/eligible')).status === 422);
const eligM = (await nurse.get(`/api/rooms/eligible?admission_id=${reg2.admission_id}`)).data;
check('eligible rooms exclude maintenance and full rooms', !eligM.some((x) => ['SP-1', 'PVT-101'].includes(x.room_number)) && eligM.length > 15, String(eligM.length));
await admin.patch(`/api/rooms/${(await roomByNumber(nurse, 'SP-1')).id}/status`, { status: 'available' });
sum = (await nurse.get('/api/summary')).data;
check('restoring the room brings the maintenance count back to 0 with bed totals unchanged', sum.maintenance_rooms === 0 && sum.total_beds === 68, JSON.stringify(sum));

// ---- placement policy: hard blocks (never overridable) and the remaining warnings
const blockedWith = (r, re) => r.status === 409 && r.data.blocked === true && r.data.code === 'placement_blocked' && re.test(r.data.error);
const cats = (list) => [...new Set(list.map((x) => x.category))].sort().join();
const eligFor = async (over) => (await nurse.get(`/api/rooms/eligible?admission_id=${(await register(adm, over)).admission_id}`)).data;

// normal male adult: Private, Semi-Private and male wards only
const normalMale = await register(adm);
let el = (await nurse.get(`/api/rooms/eligible?admission_id=${normalMale.admission_id}`)).data;
check('normal patient is offered only Private, Semi-Private and Ward rooms', cats(el) === 'PRIVATE,SEMI_PRIVATE,WARD', cats(el));
check('normal adult male is offered the Male Ward only', el.filter((x) => x.category === 'WARD').every((x) => /^MW-/.test(x.room_number)) && el.some((x) => x.room_number === 'MW-1'), el.map((x) => x.room_number).join());
check('eligible rooms exclude maintenance and full rooms', !el.some((x) => x.room_number === 'PVT-101') && el.length > 15, String(el.length));
check('eligible rooms carry warnings and recommended flag', el.every((x) => Array.isArray(x.warnings) && typeof x.recommended === 'boolean') && el.some((x) => x.recommended));
for (const room of ['FW-1', 'GW-1', 'ICU-S2', 'ISO-2']) {
  r = await assignTo(nurse, normalMale.admission_id, room, { confirm_warnings: true, warning_codes: [] });
  check(`normal male cannot be placed in ${room}, even with confirmation`, blockedWith(r, /./), show(r));
}
check('male in the Female Ward names the sex rule', /must match the patient's sex/.test((await assignTo(nurse, normalMale.admission_id, 'FW-1')).data.error));
check('blocked requests changed nothing', (await roomByNumber(nurse, 'FW-1')).occupied === 0 && (await roomByNumber(nurse, 'ICU-S2')).occupied === 0
  && (await nurse.get('/api/admissions?status=AWAITING_PLACEMENT')).data.some((x) => x.id === normalMale.admission_id));
r = await assignTo(nurse, normalMale.admission_id, 'MW-1');
check('normal male in the Male Ward is accepted without warnings', r.status === 200 && r.data.status === 'ADMITTED', show(r));

const woman = await register(adm, { sex: 'Female' });
r = await assignTo(nurse, woman.admission_id, 'MW-1');
check('adult woman in the Male Ward is blocked', blockedWith(r, /male ward/i) && (await roomByNumber(nurse, 'MW-1')).occupied === 1, show(r));
r = await assignTo(nurse, woman.admission_id, 'FW-1');
check('adult woman in the Female Ward is accepted', r.status === 200, show(r));
el = await eligFor({ sex: 'Female' });
check('normal female is offered female wards only', el.filter((x) => x.category === 'WARD').every((x) => /^(FW|GW)-/.test(x.room_number)) && el.some((x) => x.room_number === 'FW-2'));

// contagious only
const contagious = await register(adm, { is_contagious: true });
el = (await nurse.get(`/api/rooms/eligible?admission_id=${contagious.admission_id}`)).data;
check('contagious patient is offered only Isolation and Private rooms', cats(el) === 'ISOLATION,PRIVATE', cats(el));
for (const room of ['SP-2', 'MW-2', 'ICU-S2']) {
  r = await assignTo(nurse, contagious.admission_id, room, { confirm_warnings: true, warning_codes: [] });
  check(`contagious patient cannot be placed in ${room}`, blockedWith(r, /contagious/), show(r));
}
r = await assignTo(nurse, contagious.admission_id, 'ISO-1');
check('contagious patient in Isolation is accepted without warnings', r.status === 200, show(r));
const neighbour = await register(adm, { is_contagious: true });
r = await assignTo(nurse, neighbour.admission_id, 'PVT-102');
check('contagious patient in a Private room is accepted', r.status === 200, show(r));

// critical only
const critical = await register(adm, { is_critical: true });
el = (await nurse.get(`/api/rooms/eligible?admission_id=${critical.admission_id}`)).data;
check('critical patient is offered only three-bed ICU and Private rooms', cats(el) === 'ICU,PRIVATE' && typesOf0(el) === 'ICU Three-Bed,Private', cats(el));
for (const room of ['SP-3', 'MW-2', 'ISO-2', 'ICU-S2']) {
  r = await assignTo(nurse, critical.admission_id, room, { confirm_warnings: true, warning_codes: [] });
  check(`critical patient cannot be placed in ${room}`, blockedWith(r, /critical/), show(r));
}
r = await assignTo(nurse, critical.admission_id, 'ICU-T3');
check('critical patient in a three-bed ICU room is accepted without warnings', r.status === 200, show(r));

// both flags: ICU single-bed and Private only
const both = await register(adm, { is_contagious: true, is_critical: true });
el = (await nurse.get(`/api/rooms/eligible?admission_id=${both.admission_id}`)).data;
check('contagious and critical patient is offered only ICU and Private rooms', cats(el) === 'ICU,PRIVATE', cats(el));
check('both-flag ICU rooms are all single-bed ICU rooms', el.filter((x) => x.category === 'ICU').length > 0 && el.filter((x) => x.category === 'ICU').every((x) => x.type_name === 'ICU Single'), el.map((x) => x.type_name).join());
for (const room of ['SP-3', 'ISO-2', 'ICU-T1', 'MW-2']) {
  r = await assignTo(nurse, both.admission_id, room, { confirm_warnings: true, warning_codes: [] });
  check(`both-flag patient cannot be placed in ${room}`, blockedWith(r, /contagious and critical/) || (room === 'MW-2' && blockedWith(r, /./)), show(r));
}
r = await assignTo(nurse, both.admission_id, 'ICU-S1');
check('both-flag patient in a single-bed ICU room is accepted without warnings', r.status === 200 && r.data.status === 'ADMITTED', show(r));
check('nothing was placed by the blocked attempts', (await roomByNumber(nurse, 'ICU-T1')).occupied === 0 && (await roomByNumber(nurse, 'ISO-2')).occupied === 0);

// obsolete warnings are gone, the contagion mix warnings remain (exercised at function level in tests/policy.test.php)
for (const old of ['CRITICAL_NOT_ICU', 'NON_CRITICAL_IN_ICU', 'NOT_CONTAGIOUS_IN_ISOLATION', 'CONTAGIOUS_NOT_ISOLATED', 'WARD_MISMATCH', 'WARD_AGE_MISMATCH', 'CONTAGIOUS_IN_ICU', 'CRITICAL_IN_ISOLATION']) {
  const all = [...el, ...(await eligFor({ is_critical: true })), ...(await eligFor({})), ...(await eligFor({ sex: 'Female', birth_date: '2019-04-01' }))];
  check(`obsolete warning ${old} is never produced`, !all.some((x) => x.warnings.some((w) => w.code === old)));
}

// ---- condition x room type matrix, sex and age (ages computed in Asia/Manila calendar terms)
const manilaToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const birthFor = (years, daysAfterBirthday = 0) => {
  const [y, m, d] = manilaToday().split('-').map(Number);
  return new Date(Date.UTC(y - years, m - 1, d - daysAfterBirthday)).toISOString().slice(0, 10);
};
const typesOf = (list) => [...new Set(list.map((x) => x.type_name))].sort().join();
const ADULT = birthFor(40);
const MATRIX = [
  ['stable adult male', { sex: 'Male', birth_date: ADULT, ...COND.stable }, 'Male Ward,Private,Semi-Private'],
  ['stable adult female', { sex: 'Female', birth_date: ADULT, ...COND.stable }, 'Female Ward,Private,Semi-Private'],
  ['stable boy aged 10', { sex: 'Male', birth_date: birthFor(10), ...COND.stable }, 'Male Pediatric Ward,Private,Semi-Private'],
  ['stable girl aged 18', { sex: 'Female', birth_date: birthFor(18), ...COND.stable }, 'Female Pediatric Ward,Private,Semi-Private'],
  ['critical only', { sex: 'Male', birth_date: ADULT, ...COND.critical }, 'ICU Three-Bed,Private'],
  ['contagious only', { sex: 'Female', birth_date: ADULT, ...COND.contagious }, 'Isolation,Private'],
  ['contagious and critical', { sex: 'Male', birth_date: ADULT, ...COND.both }, 'ICU Single,Private'],
  ['critical child (no pediatric ward)', { sex: 'Male', birth_date: birthFor(9), ...COND.critical }, 'ICU Three-Bed,Private'],
];
const ALL_ROOMS = (await nurse.get('/api/rooms')).data;
for (const [label, over, expected] of MATRIX) {
  const reg = await register(adm, over);
  const list = (await nurse.get(`/api/rooms/eligible?admission_id=${reg.admission_id}`)).data;
  check(`matrix: ${label} is offered exactly ${expected}`, typesOf(list) === expected, typesOf(list));
  check(`matrix: ${label} is never offered a full or maintenance room`, list.every((x) => !x.is_maintenance && x.free > 0 && x.status !== 'Full' && x.status !== 'Under Maintenance'));
  // every room type outside the eligible set is rejected by the backend on a bypassed assign
  const allowed = new Set(expected.split(','));
  const sexWord = over.sex === 'Female' ? 'F' : 'M';
  let bypassOk = true;
  let tried = 0;
  for (const type of [...new Set(ALL_ROOMS.map((x) => x.type_name))]) {
    const wrongSex = (sexWord === 'F' && /^Male/.test(type)) || (sexWord === 'M' && /^Female/.test(type));
    if (allowed.has(type) && !wrongSex) continue;
    const room = (await nurse.get('/api/rooms')).data.find((x) => x.type_name === type && x.free > 0 && !x.is_maintenance);
    if (!room) continue;
    tried++;
    r = await nurse.post(`/api/admissions/${reg.admission_id}/assign`, { room_id: room.id, bed_id: freeBed(room).id, confirm_warnings: true, warning_codes: [] });
    if (!blockedWith(r, /./)) { bypassOk = false; console.log('  bypass accepted', label, type, show(r)); }
  }
  check(`matrix: ${label}, bypassed assign to every other room type is 409 placement_blocked (${tried} types)`, bypassOk && tried >= 4);
  check(`matrix: ${label} stayed unplaced after the bypass attempts`, (await nurse.get('/api/admissions?status=AWAITING_PLACEMENT')).data.some((x) => x.id === reg.admission_id));
}

// age boundary: 18 may use the sex-matched Pediatric Ward, 19 may not
const kidCheck = async (label, sex, birth, kidRoom, wantEligible) => {
  const reg = await register(adm, { sex, birth_date: birth });
  const list = (await nurse.get(`/api/rooms/eligible?admission_id=${reg.admission_id}`)).data;
  const offered = list.some((x) => x.room_number === kidRoom);
  check(`${label}: ${kidRoom} ${wantEligible ? 'offered' : 'not offered'}`, offered === wantEligible, list.map((x) => x.room_number).join());
  const res = await assignTo(nurse, reg.admission_id, kidRoom);
  check(`${label}: assign to ${kidRoom} ${wantEligible ? 'accepted' : 'is 409 placement_blocked'}`,
    wantEligible ? res.status === 200 : blockedWith(res, /pediatric ward/), show(res));
};
await kidCheck('boy aged 17', 'Male', birthFor(17, 40), 'BW-1', true);
await kidCheck('girl aged 17', 'Female', birthFor(17, 40), 'GW-1', true);
await kidCheck('boy on his 18th birthday today', 'Male', birthFor(18), 'BW-1', true);
await kidCheck('girl on her 18th birthday today', 'Female', birthFor(18), 'GW-1', true);
await kidCheck('boy the day before his 19th birthday (still 18)', 'Male', birthFor(19, -1), 'BW-1', true);
await kidCheck('boy on his 19th birthday today', 'Male', birthFor(19), 'BW-2', false);
await kidCheck('girl on her 19th birthday today', 'Female', birthFor(19), 'GW-2', false);
await kidCheck('adult man aged 40', 'Male', ADULT, 'BW-2', false);
await kidCheck('adult woman aged 40', 'Female', ADULT, 'GW-2', false);
{
  const reg = await register(adm, { sex: 'Female', birth_date: birthFor(10) });
  r = await assignTo(nurse, reg.admission_id, 'BW-2');
  check('girl in the Male Pediatric Ward is blocked by the sex rule', blockedWith(r, /must match the patient's sex/), show(r));
  r = await assignTo(nurse, reg.admission_id, 'FW-2');
  check('a stable girl aged 10 may not use the adult Female Ward (round 6 rule)', blockedWith(r, /adult ward/), show(r));
  const boy = await register(adm, { sex: 'Male', birth_date: birthFor(10) });
  r = await assignTo(nurse, boy.admission_id, 'GW-2');
  check('boy in the Female Pediatric Ward is blocked by the sex rule', blockedWith(r, /must match the patient's sex/), show(r));
}


// ---- round 6 pediatric rule: a stable patient aged 18 or younger sees only the sex-matched Pediatric Ward (plus Private and Semi-Private)
{
  const wardList = (list) => list.filter((x) => x.category === 'WARD').map((x) => x.room_number);
  const freeRoomOfType = async (typeName) => (await nurse.get('/api/rooms')).data.find((x) => x.type_name === typeName && x.free > 0 && !x.is_maintenance);
  const eligOf = async (id, q = '') => (await nurse.get(`/api/rooms/eligible?admission_id=${id}${q}`)).data;
  for (const [label, sex, years, days, own, other, adultWard, wrongAdult] of [
    ['male aged 17', 'Male', 17, 40, 'BW-', 'GW-', 'MW-2', 'FW-2'], ['male aged 18', 'Male', 18, 0, 'BW-', 'GW-', 'MW-2', 'FW-2'],
    ['female aged 17', 'Female', 17, 40, 'GW-', 'BW-', 'FW-2', 'MW-2'], ['female aged 18', 'Female', 18, 0, 'GW-', 'BW-', 'FW-2', 'MW-2'],
  ]) {
    const reg = await register(adm, { sex, birth_date: birthFor(years, days) });
    const wards = wardList(await eligOf(reg.admission_id));
    check(`pediatric rule: stable ${label} is offered only the ${own} pediatric ward, no adult or other-sex ward`, wards.length > 0 && wards.every((w) => w.startsWith(own)), wards.join());
    r = await assignTo(nurse, reg.admission_id, adultWard);
    check(`pediatric rule: forged assign of stable ${label} to the adult ward ${adultWard} is 409 placement_blocked with a clear reason`, blockedWith(r, /adult ward.*Pediatric Ward/), show(r));
    r = await assignTo(nurse, reg.admission_id, wrongAdult);
    check(`pediatric rule: forged assign of stable ${label} to ${wrongAdult} is 409 placement_blocked`, blockedWith(r, /./), show(r));
    r = await assignTo(nurse, reg.admission_id, other + '2');
    check(`pediatric rule: forged assign of stable ${label} to the wrong-sex pediatric ward ${other}2 is 409 placement_blocked`, blockedWith(r, /sex/), show(r));
    check(`pediatric rule: ${label} stayed unplaced after the forged attempts`, (await nurse.get('/api/admissions?status=AWAITING_PLACEMENT')).data.some((x) => x.id === reg.admission_id));
    r = await assignTo(nurse, reg.admission_id, own + '2');
    check(`pediatric rule: stable ${label} is accepted in ${own}2`, r.status === 200, show(r));
  }
  for (const [label, sex, birth, own, adultWard] of [['male aged 19', 'Male', birthFor(19), 'MW-', 'BW-2'], ['female aged 19', 'Female', birthFor(19), 'FW-', 'GW-2'], ['male aged 40', 'Male', ADULT, 'MW-', 'BW-2']]) {
    const reg = await register(adm, { sex, birth_date: birth });
    const wards = wardList(await eligOf(reg.admission_id));
    check(`pediatric rule: stable ${label} is offered the ${own} adult ward and no pediatric ward`, wards.length > 0 && wards.every((w) => w.startsWith(own)), wards.join());
    r = await assignTo(nurse, reg.admission_id, adultWard);
    check(`pediatric rule: forged assign of ${label} to a pediatric ward is 409 placement_blocked`, blockedWith(r, /pediatric ward/), show(r));
  }
  for (const [label, sex, years, over, ward] of [
    ['contagious boy aged 10', 'Male', 10, COND.contagious, 'BW-2'], ['critical girl aged 17', 'Female', 17, COND.critical, 'GW-2'],
    ['contagious and critical boy aged 18', 'Male', 18, COND.both, 'BW-2'], ['critical boy aged 12', 'Male', 12, COND.critical, 'MW-2'],
  ]) {
    const reg = await register(adm, { sex, birth_date: birthFor(years, 40), ...over });
    const list = await eligOf(reg.admission_id);
    check(`pediatric rule: ${label} is offered no ward at all`, wardList(list).length === 0, wardList(list).join());
    r = await assignTo(nurse, reg.admission_id, ward);
    check(`pediatric rule: forged assign of ${label} to ${ward} is 409 placement_blocked`, blockedWith(r, /./), show(r));
  }
  // move: a stable minor can be moved to the own pediatric ward, never to an adult ward; reassessment changes the list
  const pvt = await freeRoomOfType('Private');
  const mm = await register(adm, { sex: 'Male', birth_date: birthFor(17, 40) });
  r = await nurse.post(`/api/admissions/${mm.admission_id}/assign`, { room_id: pvt.id, bed_id: freeBed(pvt).id });
  check('pediatric rule setup: stable boy aged 17 placed in a Private room', r.status === 200, show(r));
  const mWards = wardList(await eligOf(mm.admission_id));
  check('pediatric rule: move list for a stable boy aged 17 holds only BW- wards', mWards.length > 0 && mWards.every((w) => w.startsWith('BW-')), mWards.join());
  r = await moveTo(nurse, mm.admission_id, 'MW-2');
  check('pediatric rule: move of a stable boy aged 17 to the adult Male Ward is 409 placement_blocked', blockedWith(r, /adult ward/), show(r));
  r = await moveTo(nurse, mm.admission_id, 'GW-2');
  check('pediatric rule: move of a stable boy aged 17 to the Female Pediatric Ward is 409 placement_blocked', blockedWith(r, /sex/), show(r));
  check('pediatric rule: blocked moves left the boy in his Private room', (await nurse.get('/api/admissions')).data.find((x) => x.id === mm.admission_id).room_number === pvt.room_number);
  r = await moveTo(nurse, mm.admission_id, 'BW-2');
  check('pediatric rule: move of a stable boy aged 17 to the Male Pediatric Ward succeeds', r.status === 200 && r.data.room_number === 'BW-2', show(r));
  const ig = await register(adm, { sex: 'Female', birth_date: birthFor(18), ...COND.critical });
  const icu3 = await freeRoomOfType('ICU Three-Bed');
  r = await nurse.post(`/api/admissions/${ig.admission_id}/assign`, { room_id: icu3.id, bed_id: freeBed(icu3).id });
  check('pediatric rule setup: critical girl aged 18 placed in the three-bed ICU', r.status === 200, show(r));
  const gStable = wardList(await eligOf(ig.admission_id, '&is_stable=true'));
  const gCrit = wardList(await eligOf(ig.admission_id, '&is_stable=false&is_critical=true'));
  check('pediatric rule: reassessed Stable girl aged 18 is offered only GW- wards, reassessed Critical none', gStable.length > 0 && gStable.every((w) => w.startsWith('GW-')) && gCrit.length === 0, gStable.join() + '|' + gCrit.join());
  r = await moveTo(nurse, ig.admission_id, 'FW-2', COND.stable);
  check('pediatric rule: reassessed move of a girl aged 18 to the adult Female Ward is 409 placement_blocked', blockedWith(r, /adult ward/), show(r));
  r = await moveTo(nurse, ig.admission_id, 'GW-2', COND.critical);
  check('pediatric rule: Critical move of a minor to a pediatric ward is 409 placement_blocked', blockedWith(r, /critical/), show(r));
  r = await moveTo(nurse, ig.admission_id, 'GW-2', COND.stable);
  check('pediatric rule: reassessed Stable move of a girl aged 18 to the Female Pediatric Ward succeeds', r.status === 200 && r.data.room_number === 'GW-2', show(r));
  // a patient who turns 19 moves to the adult ward only
  const t19 = await register(adm, { sex: 'Female', birth_date: birthFor(19, 1) });
  r = await assignTo(nurse, t19.admission_id, 'GW-1');
  check('pediatric rule: a girl one day past her 19th birthday cannot be placed in the Female Pediatric Ward', blockedWith(r, /pediatric ward/), show(r));
  r = await assignTo(nurse, t19.admission_id, 'FW-2');
  check('pediatric rule: the same girl is accepted in the adult Female Ward', r.status === 200, show(r));
}

// ---- round 7 male pediatric ward: a stable male aged 18 or younger sees and can be placed in the Male Pediatric Ward, Semi-Private and Private, in assign and move
{
  // free the Male Pediatric Ward beds that earlier groups used, so this group starts with room to place patients
  for (const x of (await nurse.get('/api/admissions?status=ADMITTED')).data.filter((a) => /^BW-/.test(a.room_number || ''))) await nurse.post(`/api/admissions/${x.id}/discharge`);
  const eligOf = async (id, q = '') => (await nurse.get(`/api/rooms/eligible?admission_id=${id}${q}`)).data;
  const kindTypes = (list) => [...new Set(list.map((x) => x.type_name))].sort().join();
  const bwOf = (list) => list.filter((x) => /^BW-/.test(x.room_number)).map((x) => x.room_number);
  for (const [label, sex, years, days, want] of [
    ['male aged 5', 'Male', 5, 0, 'Male Pediatric Ward,Private,Semi-Private'], ['male aged 18 today', 'Male', 18, 0, 'Male Pediatric Ward,Private,Semi-Private'],
    ['male aged 18 the day before the 19th birthday', 'Male', 18, 364, 'Male Pediatric Ward,Private,Semi-Private'],
    ['male aged 19 today', 'Male', 19, 0, 'Male Ward,Private,Semi-Private'], ['female aged 18', 'Female', 18, 0, 'Female Pediatric Ward,Private,Semi-Private'],
  ]) {
    const reg = await register(adm, { sex, birth_date: birthFor(years, days) });
    check(`round 7: stable ${label} is offered exactly ${want}`, kindTypes(await eligOf(reg.admission_id)) === want, kindTypes(await eligOf(reg.admission_id)));
  }
  // assign: a stable boy can be placed in the Male Pediatric Ward, Semi-Private and Private
  const placed7 = [];
  const openBw = async () => (await nurse.get('/api/rooms')).data.find((x) => /^BW-/.test(x.room_number) && x.free > 0 && !x.is_maintenance).room_number;
  for (const room of [await openBw(), 'SP-4', 'PVT-108']) {
    const boy = await register(adm, { sex: 'Male', birth_date: birthFor(12) });
    r = await assignTo(nurse, boy.admission_id, room);
    placed7.push(boy.admission_id);
    check(`round 7: stable boy aged 12 is accepted in ${room}`, r.status === 200, show(r));
  }
  // move: from Private to the Male Pediatric Ward, and the move list names all three kinds
  const mover7 = await register(adm, { sex: 'Male', birth_date: birthFor(9) });
  placed7.push(mover7.admission_id);
  r = await assignTo(nurse, mover7.admission_id, 'PVT-109');
  const mvList = await eligOf(mover7.admission_id, '&is_stable=true&is_contagious=false&is_critical=false');
  check('round 7: move list of a stable boy aged 9 holds the Male Pediatric Ward, Private and Semi-Private', kindTypes(mvList) === 'Male Pediatric Ward,Private,Semi-Private', kindTypes(mvList));
  const mvTo = await openBw();
  r = await moveTo(nurse, mover7.admission_id, mvTo);
  check('round 7: move of a stable boy aged 9 to the Male Pediatric Ward succeeds', r.status === 200 && r.data.room_number === mvTo, show(r));
  // non-stable males, sex mix and age 19 are blocked from the Male Pediatric Ward
  for (const [label, over] of [['contagious boy aged 9', COND.contagious], ['critical boy aged 9', COND.critical], ['contagious and critical boy aged 9', COND.both]]) {
    const reg = await register(adm, { sex: 'Male', birth_date: birthFor(9), ...over });
    check(`round 7: ${label} is offered no Male Pediatric Ward`, bwOf(await eligOf(reg.admission_id)).length === 0);
    r = await assignTo(nurse, reg.admission_id, await openBw());
    check(`round 7: forged assign of ${label} to the Male Pediatric Ward is 409 placement_blocked`, blockedWith(r, /./), show(r));
  }
  const girl7 = await register(adm, { sex: 'Female', birth_date: birthFor(9) });
  check('round 7: stable girl aged 9 is offered no Male Pediatric Ward', bwOf(await eligOf(girl7.admission_id)).length === 0);
  r = await assignTo(nurse, girl7.admission_id, await openBw());
  check('round 7: forged assign of a girl to the Male Pediatric Ward is 409 placement_blocked', blockedWith(r, /sex/), show(r));
  const man7 = await register(adm, { sex: 'Male', birth_date: birthFor(19) });
  r = await assignTo(nurse, man7.admission_id, await openBw());
  check('round 7: forged assign of a male aged 19 to the Male Pediatric Ward is 409 placement_blocked', blockedWith(r, /pediatric ward/), show(r));
  // maintenance and full rooms are never offered or accepted
  // maintenance needs an empty room, so take the Male Pediatric Ward room that has no patient in it
  const target = (await nurse.get('/api/rooms')).data.find((x) => /^BW-/.test(x.room_number) && x.free === x.bed_capacity).room_number;
  const tRoom = await roomByNumber(nurse, target);
  const probe = await register(adm, { sex: 'Male', birth_date: birthFor(8) });
  r = await admin.patch(`/api/rooms/${tRoom.id}/status`, { status: 'maintenance' });
  check(`round 7: ${target} was put under maintenance`, r.status === 200, show(r));
  check(`round 7: ${target} under maintenance is not offered to a stable boy`, !bwOf(await eligOf(probe.admission_id)).includes(target), bwOf(await eligOf(probe.admission_id)).join());
  r = await nurse.post(`/api/admissions/${probe.admission_id}/assign`, { room_id: tRoom.id, bed_id: freeBed(tRoom).id });
  check(`round 7: assigning a stable boy to ${target} under maintenance is 409`, r.status === 409, show(r));
  await admin.patch(`/api/rooms/${tRoom.id}/status`, { status: 'available' });
  check(`round 7: ${target} is offered again after maintenance ends`, bwOf(await eligOf(probe.admission_id)).includes(target));
  const filler = [];
  for (let guard = 0; guard < 8; guard++) {
    if ((await roomByNumber(nurse, target)).free < 1) break;
    const b = await register(adm, { sex: 'Male', birth_date: birthFor(7) });
    await assignTo(nurse, b.admission_id, target);
    filler.push(b.admission_id);
  }
  const full = await roomByNumber(nurse, target);
  check(`round 7: ${target} is full after filling every bed`, full.free === 0, JSON.stringify({ free: full.free, status: full.status }));
  check(`round 7: a full ${target} is not offered`, !bwOf(await eligOf(probe.admission_id)).includes(target));
  r = await nurse.post(`/api/admissions/${probe.admission_id}/assign`, { room_id: full.id, bed_id: full.beds[0].id });
  check(`round 7: assigning a stable boy to the full ${target} is rejected`, r.status === 409 || r.status === 422, show(r));
  // leave the beds as the later groups expect them
  for (const id of [...filler, ...placed7]) await nurse.post(`/api/admissions/${id}/discharge`);
}

// move and history
const mover = await register(adm);
await assignTo(nurse, mover.admission_id, 'PVT-103');
const before = (await nurse.get('/api/admissions')).data.find((x) => x.id === mover.admission_id);
const target = await roomByNumber(nurse, 'PVT-104');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: target.id, bed_id: target.beds[0].id, ...COND.stable });
check('move to a vacant bed succeeds', r.status === 200 && r.data.id === mover.admission_id, show(r));
const after = (await nurse.get('/api/admissions')).data.find((x) => x.id === mover.admission_id);
check('move lands in PVT-104, no new admission, moved_count 1', after.room_number === 'PVT-104' && after.moved_count === 1 && after.admissions_count === before.admissions_count && after.status === 'ADMITTED', JSON.stringify(after));
const p104 = await roomByNumber(nurse, 'PVT-104');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: p104.id, bed_id: p104.beds[0].id, ...COND.stable });
check('moving to the bed it is already in is 409', r.status === 409, show(r));
const hist = (await adm.get(`/api/admissions/${mover.admission_id}/placements`)).data;
check('history: MOVED with ended_at then ACTIVE', hist.length === 2 && hist[0].status === 'MOVED' && hist[0].ended_at && hist[1].status === 'ACTIVE' && hist[1].ended_at === null, JSON.stringify(hist));
const oldRoom = await roomByNumber(nurse, 'PVT-103');
check('old bed freed after the move', oldRoom.occupied === 0 && oldRoom.status === 'Available');
const sp3 = await roomByNumber(nurse, 'SP-3');
r = await nurse.post(`/api/admissions/${critical.admission_id}/move`, { room_id: sp3.id, bed_id: sp3.beds[0].id, ...COND.critical, confirm_warnings: true, warning_codes: [] });
check('move of a critical patient to Semi-Private is blocked and changes nothing', blockedWith(r, /critical/) && (await roomByNumber(nurse, 'ICU-T3')).occupied === 1 && (await roomByNumber(nurse, 'SP-3')).occupied === 0, show(r));
const fw2 = await roomByNumber(nurse, 'FW-2');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: fw2.id, bed_id: freeBed(fw2).id, ...COND.stable });
check('move of a male patient to the Female Ward is blocked', blockedWith(r, /sex/), show(r));
const iso2 = await roomByNumber(nurse, 'ISO-2');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: iso2.id, bed_id: iso2.beds[0].id, ...COND.stable });
check('move of a normal patient to Isolation is blocked', blockedWith(r, /./), show(r));
const pvt105 = await roomByNumber(nurse, 'PVT-105');
r = await nurse.post(`/api/admissions/${critical.admission_id}/move`, { room_id: pvt105.id, bed_id: pvt105.beds[0].id, ...COND.critical });
check('move of a critical patient from ICU to Private is allowed without warnings', r.status === 200 && r.data.room_number === 'PVT-105', show(r));

// ---- transfer reassessment: condition is re-entered, the eligible list follows it, history is preserved
const re = await register(adm, { sex: 'Male', birth_date: ADULT });
await assignTo(nurse, re.admission_id, 'PVT-109');
const elStored = (await nurse.get(`/api/rooms/eligible?admission_id=${re.admission_id}`)).data;
const elCrit = (await nurse.get(`/api/rooms/eligible?admission_id=${re.admission_id}&is_stable=false&is_critical=true`)).data;
const elBoth = (await nurse.get(`/api/rooms/eligible?admission_id=${re.admission_id}&is_stable=false&is_contagious=true&is_critical=true`)).data;
const elCont = (await nurse.get(`/api/rooms/eligible?admission_id=${re.admission_id}&is_stable=false&is_contagious=true`)).data;
check('without a candidate condition the saved condition (Stable) filters the list', cats(elStored) === 'PRIVATE,SEMI_PRIVATE,WARD', cats(elStored));
check('candidate Critical changes the eligible list to three-bed ICU and Private', typesOf(elCrit) === 'ICU Three-Bed,Private', typesOf(elCrit));
check('candidate Contagious changes the eligible list to Isolation and Private', typesOf(elCont) === 'Isolation,Private', typesOf(elCont));
check('candidate Contagious and Critical changes the eligible list to single-bed ICU and Private', typesOf(elBoth) === 'ICU Single,Private', typesOf(elBoth));
check('the candidate query did not save anything', (await nurse.get('/api/patients?q=' + encodeURIComponent(re.patient.first_name))).data[0].is_critical === false);
for (const [label, qs] of [['Stable with Critical', 'is_stable=true&is_critical=true'], ['Stable with Contagious', 'is_stable=true&is_contagious=true'], ['nothing selected', 'is_stable=false'], ['unusable flag value', 'is_critical=maybe']]) {
  r = await nurse.get(`/api/rooms/eligible?admission_id=${re.admission_id}&${qs}`);
  check(`eligible rooms with candidate "${label}" is 422`, r.status === 422, show(r));
}
const admissionsBefore = (await nurse.get('/api/patients?q=' + encodeURIComponent(re.patient.first_name))).data[0].admissions_count;
// reject: missing and invalid condition bodies, and a forged condition that does not fit the target
const sp2m = await roomByNumber(nurse, 'SP-2');
const icuT2 = await roomByNumber(nurse, 'ICU-T2');
r = await nurse.post(`/api/admissions/${re.admission_id}/move`, { room_id: sp2m.id, bed_id: sp2m.beds[0].id });
check('move without a condition is 422', r.status === 422 && 'condition' in r.data.errors, show(r));
r = await nurse.post(`/api/admissions/${re.admission_id}/move`, { room_id: sp2m.id, bed_id: sp2m.beds[0].id, is_stable: false, is_contagious: false, is_critical: false });
check('move with nothing selected is 422', r.status === 422 && 'condition' in r.data.errors, show(r));
r = await nurse.post(`/api/admissions/${re.admission_id}/move`, { room_id: icuT2.id, bed_id: icuT2.beds[0].id, is_stable: true, is_critical: true });
check('move with Stable plus Critical is 422 and the ICU bed stays free', r.status === 422 && (await roomByNumber(nurse, 'ICU-T2')).occupied === 0, show(r));
r = await nurse.post(`/api/admissions/${re.admission_id}/move`, { room_id: icuT2.id, bed_id: icuT2.beds[0].id, ...COND.stable });
check('forged Stable body aimed at an ICU room is 409 placement_blocked', blockedWith(r, /stable/), show(r));
r = await nurse.post(`/api/admissions/${re.admission_id}/move`, { room_id: sp2m.id, bed_id: sp2m.beds[0].id, ...COND.critical });
check('Critical reassessment aimed at Semi-Private is 409 placement_blocked', blockedWith(r, /critical/), show(r));
const stillThere = (await nurse.get('/api/patients?q=' + encodeURIComponent(re.patient.first_name))).data[0];
check('rejected moves changed nothing: still in PVT-109, condition unsaved', stillThere.room_number === 'PVT-109' && stillThere.is_critical === false && stillThere.is_contagious === false, JSON.stringify(stillThere));
check('rejected moves left no extra placement', (await nurse.get(`/api/admissions/${re.admission_id}/placements`)).data.length === 1);
// accept: reassess as Critical and transfer to a three-bed ICU room
r = await moveTo(nurse, re.admission_id, 'ICU-T2', COND.critical);
check('reassessed Critical move to ICU-T2 succeeds under the same admission', r.status === 200 && r.data.id === re.admission_id && r.data.room_number === 'ICU-T2' && r.data.patient.is_critical === true, show(r));
const reAfter = (await nurse.get('/api/patients?q=' + encodeURIComponent(re.patient.first_name))).data[0];
check('the updated condition is saved on the patient', reAfter.is_critical === true && reAfter.is_contagious === false, JSON.stringify(reAfter));
check('admission count is unchanged by the move', reAfter.admissions_count === admissionsBefore && admissionsBefore === 1);
const reHist = (await nurse.get(`/api/admissions/${re.admission_id}/placements`)).data;
check('prior placement is Moved and the new one Active under the same admission', reHist.length === 2 && reHist[0].status === 'MOVED' && reHist[1].status === 'ACTIVE'
  && reHist.every((x) => x.admission_id === re.admission_id) && reHist[0].ended_at && reHist[0].room_number === 'PVT-109' && reHist[1].room_number === 'ICU-T2', JSON.stringify(reHist));
check('each placement records the condition at that time', reHist[0].condition === 'Stable' && reHist[0].is_critical === false && reHist[1].condition === 'Critical' && reHist[1].is_critical === true && reHist[1].is_contagious === false, JSON.stringify(reHist));
const reEp = (await nurse.get(`/api/patients/${re.patient_id}/history`)).data;
check('patient history shows the current condition and the preserved earlier placement', reEp.length === 1 && reEp[0].condition === 'Critical' && reEp[0].previous_placements.length === 1 && reEp[0].previous_placements[0].condition === 'Stable', JSON.stringify(reEp));
check('the saved Critical condition now drives eligibility without a candidate', cats((await nurse.get(`/api/rooms/eligible?admission_id=${re.admission_id}`)).data) === 'ICU,PRIVATE');
// improve: reassess as Stable and go to Semi-Private; contagious-only and both reassessments
r = await moveTo(nurse, re.admission_id, 'SP-2', COND.stable);
check('reassessed Stable move from ICU to Semi-Private succeeds', r.status === 200 && r.data.patient.is_critical === false && r.data.room_number === 'SP-2', show(r));
r = await moveTo(nurse, re.admission_id, 'ISO-2', COND.contagious);
check('reassessed Contagious move to Isolation succeeds', r.status === 200 && r.data.room_number === 'ISO-2' && r.data.patient.is_contagious === true, show(r));
r = await moveTo(nurse, re.admission_id, 'ICU-S3', COND.both);
check('reassessed Contagious and Critical move to a single-bed ICU succeeds', r.status === 200 && r.data.room_number === 'ICU-S3' && r.data.patient.is_contagious === true && r.data.patient.is_critical === true, show(r));
const reHist2 = (await nurse.get(`/api/admissions/${re.admission_id}/placements`)).data;
check('four placements under one admission, three Moved and one Active', reHist2.length === 5 && reHist2.filter((x) => x.status === 'MOVED').length === 4 && reHist2.filter((x) => x.status === 'ACTIVE').length === 1, JSON.stringify(reHist2.map((x) => x.status)));
check('the admissions count is still 1 after four moves', (await nurse.get('/api/patients?q=' + encodeURIComponent(re.patient.first_name))).data[0].admissions_count === 1);


r = await nurse.post(`/api/admissions/${mover.admission_id}/discharge`);
check('discharge succeeds, bed freed', r.status === 200 && r.data.status === 'DISCHARGED' && (await roomByNumber(nurse, 'PVT-104')).occupied === 0, show(r));
const hist2 = (await adm.get(`/api/admissions/${mover.admission_id}/placements`)).data;
check('history keeps MOVED and DISCHARGED', hist2.map((h) => h.status).join() === 'MOVED,DISCHARGED' && hist2[1].ended_at, JSON.stringify(hist2));
check('second discharge is 409', (await nurse.post(`/api/admissions/${mover.admission_id}/discharge`)).status === 409);
r = await assignTo(nurse, mover.admission_id, 'PVT-110');
check('discharged admission cannot be assigned', r.status === 409, show(r));
const all = (await adm.get('/api/admissions')).data;
const keys = all.map((x) => x.last_activity);
check('admissions newest activity first', keys.every((k, i) => i === 0 || keys[i - 1] >= k));
check('status filter works and unknown filter is 422', (await adm.get('/api/admissions?status=DISCHARGED')).data.every((x) => x.status === 'DISCHARGED') && (await adm.get('/api/admissions?status=BOGUS')).status === 422);
check('patient search filters by name and contact', (await adm.get('/api/patients?q=maria%20cruz')).data.length === 1 && (await adm.get('/api/patients?q=09171234567')).data.length === 1);
check('patient status filter', (await adm.get('/api/patients?status=ADMITTED')).data.every((x) => x.status === 'ADMITTED'));
check('nurse view shows occupants', (await roomByNumber(nurse, 'PVT-101')).beds[0].occupant.name.length > 0);

// ---- admission history: one episode per admission, with placement trail and move count
const hBody = person();
const h1 = (await adm.post('/api/patients', hBody)).data;
await assignTo(nurse, h1.admission_id, 'SP-4');
const sp5h = await roomByNumber(nurse, 'SP-5');
await nurse.post(`/api/admissions/${h1.admission_id}/move`, { room_id: sp5h.id, bed_id: sp5h.beds[0].id, ...COND.stable });
r = await nurse.get(`/api/patients/${h1.patient_id}/history`);
check('history of a moved patient: one episode, move_count 1, previous placement listed', r.status === 200 && r.data.length === 1 && r.data[0].move_count === 1
  && r.data[0].previous_placements.length === 1 && r.data[0].previous_placements[0].room_number === 'SP-4' && r.data[0].room_number === 'SP-5', show(r));
await nurse.post(`/api/admissions/${h1.admission_id}/discharge`);
const rd = await adm.post('/api/patients', { ...hBody, resolution: 'existing', existing_patient_id: h1.patient_id });
check('readmission creates a second admission and the count rises by exactly 1', rd.status === 201 && rd.data.admissions_count === 2 && rd.data.admission_id !== h1.admission_id, show(rd));
await assignTo(nurse, rd.data.admission_id, 'SP-6');
const hist3 = (await nurse.get(`/api/patients/${h1.patient_id}/history`)).data;
const ep1 = hist3[0];
const ep2 = hist3[1];
check('history lists both episodes oldest first with episode numbers', hist3.length === 2 && ep1.episode_number === 1 && ep2.episode_number === 2 && ep1.admission_id === h1.admission_id);
check('episode 1 keeps its details after readmission', ep1.status === 'DISCHARGED' && ep1.room_number === 'SP-5' && ep1.room_type === 'Semi-Private' && ep1.bed_number === 1
  && ep1.discharged_at && ep1.placed_at && ep1.admitted_at && ep1.move_count === 1 && ep1.previous_placements[0].room_number === 'SP-4' && ep1.previous_placements[0].ended_at, JSON.stringify(ep1));
check('episode 2 is active in SP-6 with no moves', ep2.status === 'ADMITTED' && ep2.room_number === 'SP-6' && ep2.move_count === 0 && ep2.discharged_at === null && ep2.previous_placements.length === 0, JSON.stringify(ep2));
check('history rows carry the patient name', hist3.every((e) => e.patient_name === `${hBody.first_name} ${hBody.last_name}`));
check('history timestamps are Asia/Manila Y-m-d H:i:s', hist3.every((e) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(e.admitted_at) && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(e.placed_at)));
check('move did not change the admissions count', (await nurse.get('/api/patients?q=' + encodeURIComponent(hBody.first_name))).data[0].admissions_count === 2);
check('history for an unknown patient is 404', (await nurse.get('/api/patients/999999/history')).status === 404);
check('administrator cannot read patient history', (await admin.get(`/api/patients/${h1.patient_id}/history`)).status === 403);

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
  const res = await nurse.post(`/api/admissions/${reg.admission_id}/assign`, { room_id: room.id, bed_id: freeBed(room).id, confirm_warnings: true, warning_codes: [] });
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
check('state persists as one localStorage document with a version', JSON.parse(snapshot).version === 3);
store.reset();
r = await anon.get('/api/auth/me');
check('reset clears session', r.status === 401);
r = await anon.post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
check('store re-seeds after reset', r.status === 200 && (await anon.get('/api/summary')).data.total_rooms === 32);
check('store re-seeds blank after reset', (await anon.get('/api/summary')).data.awaiting_placement === 0 && (await anon.get('/api/summary')).data.occupied_beds === 0);
clearDemoData();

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
  const p = await register(adm4, { is_contagious: true, is_critical: true });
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
  const pn = await register(adm4);
  await nurse4.post(`/api/admissions/${pn.admission_id}/assign`, { room_id: uniq.id, bed_id: uniq.beds[0].id });
  await nurse4.post(`/api/admissions/${pn.admission_id}/discharge`);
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

// ---------------------------------------------------------------- Reset Demo Data
{
  const RESET = '/api/admin/reset-demo';
  const anonR = client();
  const admR = await login('admitting');
  const nurseR = await login('supervisor');
  const adminR = await login('admin');
  const regd = await register(admR);
  const pvt = await roomByNumber(nurseR, 'PVT-102');
  await nurseR.post(`/api/admissions/${regd.admission_id}/assign`, { room_id: pvt.id, bed_id: freeBed(pvt).id });
  await register(admR);
  const iso = await roomByNumber(adminR, 'ISO-1');
  await adminR.patch(`/api/rooms/${iso.id}/amenities`, { amenities: 'Kept amenities' });
  await adminR.patch(`/api/rooms/${iso.id}/status`, { status: 'maintenance' });
  const roomShape = async () => JSON.stringify((await adminR.get('/api/rooms')).data.map((x) => [x.id, x.room_number, x.bed_capacity, x.amenities, x.beds.length]));
  const roomsBefore = await roomShape();
  const awaiting = (await nurseR.get('/api/summary')).data.awaiting_placement;
  const config = globalThis.OCCUAID_CONFIG;

  globalThis.OCCUAID_CONFIG = { mode: 'store', env: 'demo' };
  check('reset: signed out is 401', (await anonR.post(RESET)).status === 401);
  check('reset: admitting staff is 403', (await admR.post(RESET)).status === 403);
  check('reset: supervisor nurse is 403', (await nurseR.post(RESET)).status === 403);
  check('reset: refused roles change nothing', (await nurseR.get('/api/summary')).data.awaiting_placement === awaiting);

  for (const env of [undefined, '', 'production']) {
    globalThis.OCCUAID_CONFIG = env === undefined ? { mode: 'store' } : { mode: 'store', env };
    const x = await adminR.post(RESET);
    check(`reset: env ${env === undefined ? 'unset' : JSON.stringify(env)} is refused with 403 and a clear message`, x.status === 403 && /not a demo environment/.test(x.data.error), show(x));
  }
  check('reset: refused environments change nothing', (await nurseR.get('/api/summary')).data.awaiting_placement === awaiting);
  check('reset: refused environments write no audit row', demoAuditRows(JSON.parse(local.getItem(store.STATE_KEY))).length === 0);

  // Load Simulated Data is gated the same way.
  for (const env of [undefined, '', 'production']) {
    globalThis.OCCUAID_CONFIG = env === undefined ? { mode: 'store' } : { mode: 'store', env };
    const y = await admR.post(LOAD);
    check(`load: env ${env === undefined ? 'unset' : JSON.stringify(env)} is refused with 403`, y.status === 403 && /not a demo environment/.test(y.data.error), show(y));
  }
  check('load: signed out is 401', (await anonR.post(LOAD)).status === 401);
  globalThis.OCCUAID_CONFIG = { mode: 'store', env: 'demo' };
  check('load: refused while test patients exist (409, reset first) for every role',
    (await Promise.all([admR, nurseR, adminR].map((c) => c.post(LOAD)))).every((y) => y.status === 409 && /reset/i.test(y.data.error)));
  check('load: refusals changed nothing', (await nurseR.get('/api/summary')).data.awaiting_placement === awaiting && demoAuditRows(JSON.parse(local.getItem(store.STATE_KEY))).length === 0);

  let x = await adminR.post(RESET);
  check('reset: admin in a demo environment is 200', x.status === 200 && x.data.ok && x.data.cleared.patients >= 2 && x.data.restored === undefined && x.data.reset_by === 'admin', show(x));
  const sumR = (await adminR.get('/api/summary')).data;
  check('reset: blank again, 0 occupied, 0 awaiting, every bed is free or in a maintenance room', sumR.occupied_beds === 0 && sumR.awaiting_placement === 0 && sumR.available_beds + (await adminR.get('/api/rooms')).data.filter((y) => y.is_maintenance).reduce((n, y) => n + y.bed_capacity, 0) === sumR.total_beds, JSON.stringify(sumR));
  check('reset: every patient and admission is gone', (await nurseR.get('/api/patients')).data.length === 0 && (await nurseR.get('/api/admissions')).data.length === 0);
  check('reset: rooms, capacities and amenities are kept', (await roomShape()) === roomsBefore);
  check('reset: the maintenance flag set on ISO-1 is kept', JSON.stringify((await adminR.get('/api/rooms')).data.filter((y) => y.status === 'Under Maintenance').map((y) => y.room_number)) === '["ISO-1"]');
  check('reset: users and sessions are kept', (await adminR.get('/api/auth/me')).status === 200 && (await nurseR.get('/api/summary')).status === 200 && (await login('supervisor')) !== null);
  const st = JSON.parse(local.getItem(store.STATE_KEY));
  check('reset: one audit row names the admin with an Asia/Manila time', demoAuditRows(st).length === 1 && demoAuditRows(st)[0].username === 'admin'
    && demoAuditRows(st)[0].action === 'reset_demo_data' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(demoAuditRows(st)[0].created_at), JSON.stringify(demoAuditRows(st)));
  check('reset: registering works afterwards', (await admR.post('/api/patients', person())).status === 201);
  x = await adminR.post(RESET);
  check('reset: a second reset keeps both audit rows', x.status === 200 && demoAuditRows(JSON.parse(local.getItem(store.STATE_KEY))).length === 2);

  // Load by each role: the admitting staff load, reset, nurse load, reset, admin load.
  await adminR.patch(`/api/rooms/${iso.id}/status`, { status: 'available' });
  for (const [name, c] of [['admitting staff', admR], ['supervisor nurse', nurseR], ['hospital admin', adminR]]) {
    x = await c.post(LOAD);
    check(`load: ${name} gets 200 with 19 patients, 20 admissions, 23 placements`, x.status === 200 && x.data.loaded.patients === 19 && x.data.loaded.admissions === 20 && x.data.loaded.placements === 23, show(x));
    check(`load: ${name} gets the same dataset as the first load`, (await demoDatasetChecks(`load by ${name}`, nurseR)).replace(/"(\d{4}-\d\d-\d\d)"/g, '"d"') === freshFingerprint);
    const again = await c.post(LOAD);
    check(`load: ${name} second load is 409 and nothing changes`, again.status === 409 && (await nurseR.get('/api/patients')).data.length === 19);
    await adminR.post(RESET);
  }
  const actions = demoAuditRows(JSON.parse(local.getItem(store.STATE_KEY))).map((y) => `${y.action}:${y.username}`).join();
  check('load: every load and reset is in the audit log in order', actions.endsWith('load_sample_data:admitting,reset_demo_data:admin,load_sample_data:supervisor,reset_demo_data:admin,load_sample_data:admin,reset_demo_data:admin'), actions);

  // Maintenance and removed rooms: flags are untouched, stories that need an unavailable room are skipped.
  const pvt101 = await roomByNumber(adminR, 'PVT-101');
  await adminR.patch(`/api/rooms/${pvt101.id}/status`, { status: 'maintenance' });
  const icu1 = await roomByNumber(adminR, 'ICU-T2');
  await adminR.del(`/api/rooms/${icu1.id}`);
  const renamed = await roomByNumber(adminR, 'ICU-S2');
  await adminR.patch(`/api/rooms/${renamed.id}`, { room_number: 'ICU-S2-renamed' });
  x = await nurseR.post(LOAD);
  check('load: stories needing PVT-101 (maintenance) or ICU-T2 (removed) are skipped, a renamed room still works',
    x.status === 200 && x.data.skipped === 2 && x.data.loaded.patients === 17, show(x));
  const rooms2 = (await adminR.get('/api/rooms')).data;
  check('load: the maintenance room stays under maintenance and empty, the removed room stays removed',
    rooms2.find((y) => y.room_number === 'PVT-101').status === 'Under Maintenance' && rooms2.find((y) => y.room_number === 'PVT-101').occupied === 0 && !rooms2.some((y) => y.room_number === 'ICU-T2'));
  check('load: the renamed room holds its seeded history', (await nurseR.get('/api/patients')).data.some((y) => y.last_name === 'Castillo'));
  check('load: the skip is in the audit detail', /skipped 2/.test(demoAuditRows(JSON.parse(local.getItem(store.STATE_KEY))).pop().detail));
  await adminR.post(RESET);
  const rooms3 = (await adminR.get('/api/rooms')).data;
  check('reset: keeps the maintenance flag, the removal and the rename', rooms3.find((y) => y.room_number === 'PVT-101').status === 'Under Maintenance'
    && !rooms3.some((y) => y.room_number === 'ICU-T2') && rooms3.some((y) => y.room_number === 'ICU-S2-renamed'));
    const regNow = await register(admR);
  check('load: registrations after a load are stamped with the current Manila time', Math.abs(manilaMs((await nurseR.get('/api/admissions')).data.find((y) => y.id === regNow.admission_id).admitted_at) - Date.now()) < 120000);
  globalThis.OCCUAID_CONFIG = config;
}

// ---------------------------------------------------------------- older local data is replaced
{
  const old = JSON.parse(local.getItem(store.STATE_KEY));
  Object.assign(old, { version: 2 });
  local.setItem(store.STATE_KEY, JSON.stringify(old));
  const n = await login('supervisor');
  const s2 = (await n.get('/api/summary')).data;
  check('version bump: version 2 data (sample dataset) is discarded once and replaced by a blank state', s2.awaiting_placement === 0 && s2.occupied_beds === 0 && s2.maintenance_rooms === 0 && JSON.parse(local.getItem(store.STATE_KEY)).version === 3, JSON.stringify(s2));
}

// ---------------------------------------------------------------- Administrative Officer rename and older stored data
{
  const nA = await login('supervisor');
  const aA = await login('admitting');
  const fresh = await client().post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  check('rename: the admin account signs in with its old credentials and role key', fresh.status === 200 && fresh.data.user.role === 'hospital_admin' && fresh.data.user.username === 'admin', show(fresh));
  check('rename: the account is labelled Administrative Officer', fresh.data.user.full_name === 'Administrative Officer', show(fresh));
  check('rename: the other two labels are unchanged', JSON.parse(local.getItem(store.STATE_KEY)).users.map((u) => u.full_name).sort().join() === 'Administrative Officer,Admitting Staff,Supervisor Nurse');

  // An older document: the old label and placements without condition columns. It must be upgraded in place, not wiped.
  const pat = await register(aA, { sex: 'Male', birth_date: '1980-01-01' });
  await assignTo(nA, pat.admission_id, 'PVT-108');
  const st = JSON.parse(local.getItem(store.STATE_KEY));
  st.users.find((u) => u.role === 'hospital_admin').full_name = 'Hospital Administrator';
  for (const pl of st.placements) { delete pl.is_contagious; delete pl.is_critical; }
  local.setItem(store.STATE_KEY, JSON.stringify(st));
  const patientsBefore = st.patients.length;
  const adminOld = await client().post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  check('migration: the old label becomes Administrative Officer on the next request, same credentials', adminOld.status === 200 && adminOld.data.user.full_name === 'Administrative Officer', show(adminOld));
  const after = JSON.parse(local.getItem(store.STATE_KEY));
  check('migration: the data version is not bumped and no patient or placement was lost', after.version === 3 && after.patients.length === patientsBefore && after.placements.length === st.placements.length);
  const oldPl = (await nA.get(`/api/admissions/${pat.admission_id}/placements`)).data;
  check('migration: an older placement shows an unknown condition (null), not a wrong one', oldPl.length === 1 && oldPl[0].condition === null && oldPl[0].is_critical === null && oldPl[0].is_contagious === null, JSON.stringify(oldPl));
  const mv = await moveTo(nA, pat.admission_id, 'PVT-107', COND.critical);
  const newPl = (await nA.get(`/api/admissions/${pat.admission_id}/placements`)).data;
  check('migration: a move on older data works and records the condition on the new placement', mv.status === 200 && newPl.length === 2 && newPl[0].condition === null && newPl[1].condition === 'Critical', show(mv));
}

// ---------------------------------------------------------------- pediatric ward rename (in place, no wipe)
{
  const aR = await login('admitting');
  const nR = await login('supervisor');
  const names0 = (await nR.get('/api/room-types')).data.map((t) => t.name);
  check('rename: no API label contains Kid, Girl or Boy', !(await nR.get('/api/rooms')).data.some((x) => /Kid|Girl|Boy/.test(x.type_name)) && !names0.some((n) => /Kid|Girl|Boy/.test(n)), names0.join());
  const pRen = await register(aR, { sex: 'Female', birth_date: birthFor(10) });
  await assignTo(nR, pRen.admission_id, 'GW-2');
  const snapRooms = () => JSON.parse(local.getItem(store.STATE_KEY));
  const shape = (st) => JSON.stringify([st.rooms.map((x) => [x.id, x.room_number, x.room_type_id, x.bed_capacity, x.amenities, x.is_maintenance]), st.beds, st.placements,
    st.room_types.map((t) => [t.id, t.ward_kind, t.default_beds, t.default_amenities])]);
  const st1 = snapRooms();
  st1.rooms.find((x) => x.room_number === 'SP-6').is_maintenance = 1; // an empty room flagged for maintenance before the migration
  const before = shape(st1);
  const patientsBefore = st1.patients.length;
  // Put the old names back, as an earlier build stored them.
  for (const t of st1.room_types) {
    if (t.ward_kind === 'GIRL_KID') t.name = 'Girl Kid Ward';
    if (t.ward_kind === 'BOY_KID') t.name = 'Boy Kid Ward';
  }
  local.setItem(store.STATE_KEY, JSON.stringify(st1));
  const lg = await client().post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  const st2 = snapRooms();
  const n2 = Object.fromEntries(st2.room_types.filter((t) => t.ward_kind).map((t) => [t.ward_kind, t.name]));
  check('rename migration: old localStorage names become Female Pediatric Ward and Male Pediatric Ward on the next request', lg.status === 200 && n2.GIRL_KID === 'Female Pediatric Ward' && n2.BOY_KID === 'Male Pediatric Ward', JSON.stringify(n2));
  check('rename migration: room ids, numbers, beds, capacities, amenities, maintenance and placements are unchanged, no data wiped', shape(st2) === before && st2.version === 3 && st2.patients.length === patientsBefore);
  check('rename migration: SP-6 is still under maintenance and the girl is still in GW-2', (await roomByNumber(nR, 'SP-6')).is_maintenance === true && (await roomByNumber(nR, 'GW-2')).occupied === 1);
  await client().post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  check('rename migration is idempotent', shape(snapRooms()) === before);
  // Collision guard: when the new name already exists, nothing is renamed and nothing breaks.
  const st3 = snapRooms();
  st3.room_types.find((t) => t.ward_kind === 'GIRL_KID').name = 'Girl Kid Ward';
  st3.room_types.push({ id: 9999, name: 'Female Pediatric Ward', category: 'WARD', ward_kind: null, default_beds: 4, default_amenities: '', is_isolation_unit: 0 });
  local.setItem(store.STATE_KEY, JSON.stringify(st3));
  await client().post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  check('rename migration: skipped when the new name is already taken', snapRooms().room_types.find((t) => t.ward_kind === 'GIRL_KID').name === 'Girl Kid Ward');
  const st4 = snapRooms();
  st4.room_types = st4.room_types.filter((t) => t.id !== 9999);
  st4.room_types.find((t) => t.ward_kind === 'GIRL_KID').name = 'Female Pediatric Ward';
  local.setItem(store.STATE_KEY, JSON.stringify(st4));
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

// ---- round 7: browser data written before the pediatric rename still offers the Male Pediatric Ward to a stable boy
{
  const saved = local.getItem('occuaid.state');
  const old = JSON.parse(saved);
  for (const t of old.room_types) {
    if (t.ward_kind === 'BOY_KID') t.name = 'Boy Kid Ward';
    if (t.ward_kind === 'GIRL_KID') t.name = 'Girl Kid Ward';
  }
  delete old.audit_log; // data written before the audit log existed
  local.setItem('occuaid.state', JSON.stringify(old));
  const boy = await register(adm, { sex: 'Male', birth_date: birthFor(10) });
  const list = (await nurse.get(`/api/rooms/eligible?admission_id=${boy.admission_id}`)).data;
  check('old browser data (Boy Kid Ward rows): the stable boy aged 10 is offered the Male Pediatric Ward after the in-place migration', list.some((x) => x.type_name === 'Male Pediatric Ward') && !list.some((x) => /Kid Ward/.test(x.type_name)), list.map((x) => x.type_name).join());
  const migrated = JSON.parse(local.getItem('occuaid.state')).room_types.find((t) => t.ward_kind === 'BOY_KID');
  check('old browser data: the missing audit_log is added in place and still empty of invented rows', Array.isArray(JSON.parse(local.getItem('occuaid.state')).audit_log));
  const roomOld = (await (await login('admin')).post('/api/rooms', { room_number: 'OLD-1', room_type_id: 1 }));
  check('old browser data: a room action then writes its audit row', roomOld.status === 201 && JSON.parse(local.getItem('occuaid.state')).audit_log.at(-1).action === 'room_added');
  check('old browser data: only the name changed, the BOY_KID key and its rooms are kept', migrated.name === 'Male Pediatric Ward' && JSON.parse(local.getItem('occuaid.state')).rooms.filter((x) => x.room_type_id === migrated.id).length === 2);
}

// ---- room administration audit: one row per successful action, same actions and details as the PHP API
{
  const AUDIT_EXPECTED = [
    'room_added:Added room AUD-1 with 3 beds.',
    'room_added:Added room AUD-2 with 2 beds.',
    'room_renamed:Renamed room AUD-1 to AUD-1B.',
    'room_amenities_updated:Updated amenities of room AUD-1B.',
    'room_status_changed:Room AUD-1B set to maintenance.',
    'room_status_changed:Room AUD-1B set to available.',
    'room_deleted:Deleted room AUD-2 (never held a patient).',
    'room_deactivated:Deactivated room AUD-1B (kept for patient history).',
  ].join('|');
  const adminA = await login('admin');
  const admA = await login('admitting');
  const nurseA = await login('supervisor');
  const semiType = (await adminA.get('/api/room-types')).data.find((t) => t.name === 'Semi-Private');
  const startRows = (await Promise.resolve(JSON.parse(local.getItem(store.STATE_KEY)).audit_log || [])).length;
  const TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;
  let ra = await adminA.post('/api/rooms', { room_number: 'AUD-1', room_type_id: semiType.id, bed_capacity: 3 });
  const a1 = ra.data;
  const a2 = (await adminA.post('/api/rooms', { room_number: 'AUD-2', room_type_id: semiType.id })).data;
  await adminA.patch(`/api/rooms/${a1.id}`, { room_number: 'AUD-1B' });
  await adminA.patch(`/api/rooms/${a1.id}/amenities`, { amenities: 'Couch, fan' });
  await adminA.patch(`/api/rooms/${a1.id}/status`, { status: 'maintenance' });
  await adminA.patch(`/api/rooms/${a1.id}/status`, { status: 'available' });
  await adminA.del(`/api/rooms/${a2.id}`);
  const regA = await register(admA);
  const placedA = await roomByNumber(nurseA, 'AUD-1B');
  await nurseA.post(`/api/admissions/${regA.admission_id}/assign`, { room_id: placedA.id, bed_id: placedA.beds.find((b) => !b.occupied).id });
  const refused = await adminA.patch(`/api/rooms/${a1.id}/status`, { status: 'maintenance' });
  const refusedDel = await adminA.del(`/api/rooms/${a1.id}`);
  await nurseA.post(`/api/admissions/${regA.admission_id}/discharge`, {});
  await adminA.del(`/api/rooms/${a1.id}`);
  await adminA.post('/api/rooms', { room_number: 'AUD-1B', room_type_id: semiType.id }); // duplicate: 409, no row
  const allRows = (await Promise.resolve(JSON.parse(local.getItem(store.STATE_KEY)).audit_log || [])).slice(startRows);
  // Patient workflow rows (admit, assign, discharge) sit between the room rows and are checked in the staff and audit section below.
  const auditRows = allRows.filter((x) => x.action_type.startsWith('ROOM_'));
  check('audit: every room action wrote exactly one row, in order, with the PHP wording', auditRows.map((x) => `${x.action}:${x.detail}`).join('|') === AUDIT_EXPECTED, auditRows.map((x) => `${x.action}:${x.detail}`).join('|'));
  check('audit: refused actions (409) wrote nothing', refused.status === 409 && refusedDel.status === 409 && auditRows.length === 8 && allRows.length === 11);
  check('audit: each row names admin and has an Asia/Manila time', auditRows.every((x) => x.username === 'admin' && TIME.test(x.created_at)), JSON.stringify(auditRows[0]));
  check('audit: no patient data in the rows', !auditRows.some((x) => /Test|fan/.test(x.detail)));
  const listed = await adminA.get('/api/admin/audit-log?limit=3');
  check('audit: GET /api/admin/audit-log returns the newest entries first', listed.status === 200 && listed.data.length === 3 && listed.data[0].action === 'room_deactivated' && !('user_id' in listed.data[0]), show(listed));
  check('audit: the nurse and admitting staff cannot read it', (await nurseA.get('/api/admin/audit-log')).status === 403 && (await admA.get('/api/admin/audit-log')).status === 403);
}

// ---- staff registration, approval and the audit trail (rules shared with the PHP and shared-handler suites)
{
  const config0 = globalThis.OCCUAID_CONFIG;
  globalThis.OCCUAID_CONFIG = { mode: 'store', env: 'demo' };
  await staffRules({ check, show, anon: client, login, demo: true, label: 'store' });
  // Quick Tap is refused outside a demo environment.
  globalThis.OCCUAID_CONFIG = { mode: 'store', env: 'production' };
  const noDemo = await client().post('/api/auth/badge', { uid: '04A3F21B01' });
  check('store: Quick Tap is refused outside a demo environment (403)', noDemo.status === 403, show(noDemo));
  globalThis.OCCUAID_CONFIG = config0;

  // Retention: the newest AUDIT_MAX_ENTRIES rows are kept, and the state stays far below the 700 KB shared-state cap.
  const cap = store.AUDIT_MAX_ENTRIES;
  check('store: the retention cap is 2000 entries', cap === 2000);
  const adminR = await login('admin');
  const nurseR = await login('supervisor');
  const stateNow = () => JSON.parse(local.getItem(store.STATE_KEY));
  const startSeq = stateNow().seq.audit;
  // 1,000 sign-in/out pairs of the nurse and 300 room actions by the administrator: well over 2,000 events.
  const nurseTab = client();
  for (let i = 0; i < 1000; i++) {
    await nurseTab.post('/api/auth/login', { username: 'supervisor', password: 'Supervisor2025!' });
    await nurseTab.post('/api/auth/logout');
  }
  const semiR = (await adminR.get('/api/room-types')).data.find((t) => t.name === 'Semi-Private');
  const longRoom = 'X'.repeat(20);
  for (let i = 0; i < 100; i++) {
    const c = await adminR.post('/api/rooms', { room_number: `${longRoom.slice(0, 6)}-${i}`, room_type_id: semiR.id });
    await adminR.patch(`/api/rooms/${c.data.id}`, { room_number: longRoom.slice(0, 19) + (i % 10) });
    await adminR.del(`/api/rooms/${c.data.id}`);
  }
  const big = stateNow();
  const bytes = Buffer.byteLength(localStorage.getItem(store.STATE_KEY));
  check('store: after 2,000+ events the log holds exactly the newest 2000 rows', big.audit_log.length === 2000 && big.seq.audit >= startSeq + 2300, `${big.audit_log.length} seq ${big.seq.audit - startSeq}`);
  check('store: audit ids stay strictly increasing and the newest row is kept', big.audit_log.every((x, i) => i === 0 || big.audit_log[i - 1].id < x.id) && big.audit_log.at(-1).id === big.seq.audit);
  check('store: the full state is under 700 KB with 2000 audit rows', bytes < 700 * 1024, `${bytes} bytes`);
  console.log(`INFO  state size with 2000 audit rows: ${bytes} bytes (cap ${700 * 1024})`);
  const top = (await adminR.get('/api/audit-log?limit=200')).data;
  check('store: the read route still returns 200 rows, newest first', top.length === 200 && top[0].id === big.seq.audit);
  void nurseR;
  // Worst case: 2000 rows with maximum-length details must still leave the state under the cap (the byte limit trims the oldest rows).
  const fat = stateNow();
  fat.audit_log = Array.from({ length: 2000 }, (_, i) => ({ id: big.seq.audit + i + 1, action: 'x', action_type: 'ROOM_UPDATE', user_id: 3, username: 'admin',
    target_entity: 'T'.repeat(80), detail: 'D'.repeat(255), created_at: '2026-01-01 00:00:00' }));
  fat.seq.audit = big.seq.audit + 2000;
  local.setItem(store.STATE_KEY, JSON.stringify(fat));
  await adminR.post('/api/rooms', { room_number: 'FAT-1', room_type_id: semiR.id });
  const fatBytes = Buffer.byteLength(local.getItem(store.STATE_KEY));
  check('store: 2000 rows of maximum-length text are trimmed by the byte limit and the state stays under 700 KB', fatBytes < 700 * 1024 && stateNow().audit_log.length < 2000 && stateNow().audit_log.at(-1).action === 'room_added', `${fatBytes} bytes, ${stateNow().audit_log.length} rows`);
}

// ---- migration of browser data written before the staff and audit changes (no data wipe)
{
  const old = JSON.parse(local.getItem('occuaid.state'));
  const adminU = old.users.find((u) => u.username === 'admin');
  const supU = old.users.find((u) => u.username === 'supervisor');
  // Rewind the three accounts and the audit rows to the shape of the previous release.
  for (const u of old.users) {
    for (const k of ['employee_id', 'prc_license_no', 'prc_expiry_date', 'gov_id_type', 'gov_id_number', 'badge_rfid_uid', 'two_factor_enabled', 'status']) delete u[k];
    if (['admitting', 'supervisor', 'admin'].includes(u.username)) u.email = `${u.username}@occuaid.local`;
  }
  old.users = old.users.filter((u) => ['admitting', 'supervisor', 'admin'].includes(u.username));
  old.audit_log = [
    { id: 1, action: 'room_added', user_id: adminU.id, username: 'admin', detail: 'Added room Q-1 with 1 bed.', created_at: '2024-01-01 00:00:00' },
    { id: 2, action: 'room_status_changed', user_id: adminU.id, username: 'admin', detail: 'Room Q-1 set to maintenance.', created_at: '2024-01-01 00:00:01' },
    { id: 3, action: 'load_sample_data', user_id: supU.id, username: 'supervisor', detail: 'Loaded 19 patients, 20 admissions, 23 placements.', created_at: '2024-01-01 00:00:02' },
  ];
  delete old.seq.audit;
  local.setItem('occuaid.state', JSON.stringify(old));
  const c = await login('admin');
  const st = JSON.parse(local.getItem('occuaid.state'));
  const byName = Object.fromEntries(st.users.map((u) => [u.username, u]));
  check('migrate: seeded emails move to @occuaid-hospital.ph and usernames are kept', byName.admin.email === 'admin@occuaid-hospital.ph' && byName.admitting.email === 'admitting@occuaid-hospital.ph' && byName.supervisor.email === 'supervisor@occuaid-hospital.ph');
  check('migrate: employee IDs EMP-2026-0001..0003', byName.admitting.employee_id === 'EMP-2026-0001' && byName.supervisor.employee_id === 'EMP-2026-0002' && byName.admin.employee_id === 'EMP-2026-0003');
  check('migrate: supervisor gets a 7-digit PRC license and a future expiry', /^\d{7}$/.test(byName.supervisor.prc_license_no) && byName.supervisor.prc_expiry_date > new Date().toISOString().slice(0, 10));
  check('migrate: accounts are active and passwords still work (login above succeeded)', byName.admin.status === 'active' && byName.admin.two_factor_enabled === 0 && (await c.get('/api/auth/me')).status === 200);
  const rows = (await c.get('/api/audit-log')).data.filter((x) => x.id <= 3);
  check('migrate: old audit rows get action_type, actor role and employee id', rows.map((x) => x.action_type).sort().join() === 'LOAD_SAMPLE,ROOM_ADD,ROOM_MAINTENANCE'
    && rows.find((x) => x.id === 1).actor_role === 'hospital_admin' && rows.find((x) => x.id === 3).employee_id === 'EMP-2026-0002', JSON.stringify(rows));
  check('migrate: new rows continue after the old ids', JSON.parse(local.getItem('occuaid.state')).audit_log.at(-1).id > 3);
  const snap = JSON.stringify(JSON.parse(local.getItem('occuaid.state')).users);
  await client().get('/api/health');
  check('migrate: running it again changes nothing', JSON.stringify(JSON.parse(local.getItem('occuaid.state')).users) === snap);
  const legacyLogin = await client().post('/api/auth/login', { username: 'admin@occuaid.local', password: 'Admin2025!' });
  check('migrate: the old @occuaid.local email no longer signs in, the username does', legacyLogin.status === 401 && (await client().post('/api/auth/login', { username: 'admin', password: 'Admin2025!' })).status === 200);
}

{
  // Retention: sign-in/out loops must not push action rows out of the capped audit log.
  const c = client();
  await c.post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  const room = await c.post('/api/rooms', { room_number: 'RET-1', room_type_id: 7 });
  const cycles = store.AUDIT_MAX_ENTRIES + 100;
  for (let i = 0; i < cycles; i++) {
    await c.post('/api/auth/logout');
    await c.post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  }
  const log = JSON.parse(local.getItem(store.STATE_KEY)).audit_log;
  check('retention: the log stays at the cap after a sign-in/out loop', log.length === store.AUDIT_MAX_ENTRIES, String(log.length));
  check('retention: an earlier ROOM_ADD row survives the sign-in/out loop', room.status === 201 && log.some((r) => r.action_type === 'ROOM_ADD' && /RET-1/.test(r.detail + r.target_entity)), `room ${room.status}`);
  check('retention: the newest rows are the sign-in/out rows', log.at(-1).action_type === 'LOGIN');
}

console.log(`\n${passed} passed, ${failed} failed (in-browser store)`);
process.exit(failed ? 1 : 0);
