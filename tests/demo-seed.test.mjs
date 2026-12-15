// Blank default and Load Simulated Data on the PHP backend: a fresh database is empty, POST /api/demo/load-sample
// (any role, OCCUAID_ENV=demo only, 409 when a patient exists) builds the sample population through the real rules,
// Reset Demo Data returns to blank, and maintenance flags are never touched by either action.
// BASE is a demo server on a fresh database. BASE_NOENV (OCCUAID_ENV unset) and BASE_PROD (production) refuse.
// BASE_LEGACY is a demo server with the retired OCCUAID_SEED_DEMO=1 set: it must still start blank.
import { execFileSync } from 'node:child_process';
import { check, finish, client, login, ACCOUNTS, show } from './helpers.mjs';

const RESET = '/api/admin/reset-demo';
const LOAD = '/api/demo/load-sample';
const php = (code, db = process.env.OCCUAID_DB, env = {}) => execFileSync(process.env.PHP_BIN || 'php', ['-r', code],
  { env: { ...process.env, OCCUAID_DB: db, ...env }, encoding: 'utf8' });
// Load and reset rows only: sign-ins and the assign in the story below write their own rows.
const audit = () => JSON.parse(php('require "php/db.php"; echo json_encode(occuaid_db()->query("SELECT action, username, detail FROM audit_log ORDER BY id")->fetchAll());')).filter((r) => r.action === 'load_sample_data' || r.action === 'reset_demo_data');

const nurse = await login('supervisor');
const admit = await login('admitting');
const admin = await login('admin');

const manilaMs = (s) => Date.parse(s.replace(' ', 'T') + '+08:00');
const DAY = 86400000;
const now = Date.now();
const FMT = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;

/** Everything the dataset must satisfy, read through the public API only. Returns a fingerprint for before/after comparisons. */
async function datasetChecks(label, c) {
  const adms = (await c.get('/api/admissions')).data;
  const by = (s) => adms.filter((a) => a.status === s);
  check(`${label}: 8 to 12 active patients`, by('ADMITTED').length >= 8 && by('ADMITTED').length <= 12, String(by('ADMITTED').length));
  check(`${label}: 3 to 5 awaiting placement`, by('AWAITING_PLACEMENT').length >= 3 && by('AWAITING_PLACEMENT').length <= 5, String(by('AWAITING_PLACEMENT').length));
  const patients = (await c.get('/api/patients')).data;
  const history = patients.filter((p) => p.status === 'DISCHARGED');
  check(`${label}: 4 to 6 discharged history patients`, history.length >= 4 && history.length <= 6, String(history.length));
  check(`${label}: names are unique and contact numbers are valid mobile numbers`,
    new Set(patients.map((p) => p.first_name + p.last_name)).size === patients.length && patients.every((p) => /^09\d{9}$/.test(p.contact_number)));
  const readmitted = patients.filter((p) => p.admissions_count === 2);
  check(`${label}: a readmitted patient has two admissions`, readmitted.length >= 1);
  const h = (await c.get(`/api/patients/${readmitted[0].id}/history`)).data;
  const firstPl = (await c.get(`/api/admissions/${h[0].admission_id}/placements`)).data.map((x) => x.status);
  check(`${label}: readmission history is Moved then Discharged, then a new open episode`,
    h.length === 2 && h[0].status === 'DISCHARGED' && h[1].status !== 'DISCHARGED' && firstPl.join() === 'MOVED,DISCHARGED', JSON.stringify([h.map((x) => x.status), firstPl]));
  check(`${label}: an active admission has been moved`, by('ADMITTED').some((a) => a.moved_count >= 1));
  check(`${label}: a child under 13 is in a pediatric ward`, by('ADMITTED').some((a) => a.patient.age < 13 && /Pediatric Ward/.test(a.room_type)));
  const special = adms.filter((a) => a.patient.age === 17 || (a.patient.is_contagious && a.patient.is_critical));
  const firstRooms = await Promise.all(special.map(async (a) => (await c.get(`/api/admissions/${a.id}/placements`)).data[0].room_type));
  check(`${label}: the stable 17-year-old stayed in a Female Pediatric Ward and the both-flag patient in an ICU Single room`,
    special.length === 2 && firstRooms.sort().join() === 'Female Pediatric Ward,ICU Single', firstRooms.join());

  const rooms = (await c.get('/api/rooms')).data;
  const statuses = new Set(rooms.map((x) => x.status));
  check(`${label}: Capacity shows Available, Near Full and Full`, ['Available', 'Near Full', 'Full'].every((x) => statuses.has(x)), [...statuses].join());
  check(`${label}: no room is under maintenance`, !statuses.has('Under Maintenance'));
  const cats = new Set(by('ADMITTED').map((a) => rooms.find((x) => x.room_number === a.room_number).category));
  check(`${label}: active patients spread across ICU, Private, Isolation, Semi-Private and Wards`, ['ICU', 'PRIVATE', 'ISOLATION', 'SEMI_PRIVATE', 'WARD'].every((x) => cats.has(x)), [...cats].join());

  // Every placement, current or historical, obeys the placement policy (restated here, independent of php/allocation.php).
  const roomOf = (num) => rooms.find((r) => r.room_number === num);
  const trails = [];
  const bad = [];
  let chrono = true;
  for (const a of adms) {
    const pls = (await c.get(`/api/admissions/${a.id}/placements`)).data;
    trails.push([a.patient.first_name, a.patient.last_name, a.status, pls.map((x) => [x.status, x.room_number, x.bed_number])]);
    const p = a.patient;
    for (const pl of pls.filter((x) => x.room_id !== null)) {
      const ty = roomOf(pl.room_number);
      const icu = ty.type_name === 'ICU Single' ? 'ICU1' : ty.type_name === 'ICU Three-Bed' ? 'ICU3' : ty.category;
      const allowed = p.is_contagious && p.is_critical ? ['ICU1', 'PRIVATE']
        : p.is_contagious ? ['ISOLATION', 'PRIVATE'] : p.is_critical ? ['ICU3', 'PRIVATE'] : ['PRIVATE', 'SEMI_PRIVATE', 'WARD'];
      let ok = allowed.includes(icu);
      if (pl.is_contagious !== p.is_contagious || pl.is_critical !== p.is_critical || pl.condition === null) bad.push(`${p.last_name}@${pl.room_number} lacks its condition flags`);
      if (ty.category === 'WARD') {
        ok = ok && (['FEMALE', 'GIRL_KID'].includes(ty.ward_kind) ? 'Female' : 'Male') === p.sex;
        if (p.age > 18 && ['GIRL_KID', 'BOY_KID'].includes(ty.ward_kind)) ok = false; // adult in a pediatric ward
        if (p.age <= 18 && ['MALE', 'FEMALE'].includes(ty.ward_kind)) ok = false; // stable minor in an adult ward
      }
      if (!ok) bad.push(`${p.last_name}@${pl.room_number}`);
    }
    const times = [a.admitted_at, ...pls.flatMap((x) => [x.status === 'AWAITING_PLACEMENT' ? null : x.placed_at, x.ended_at]), a.discharged_at].filter((v) => v);
    chrono = chrono && times.every((v) => FMT.test(v)) && times.every((v, i) => i === 0 || manilaMs(v) >= manilaMs(times[i - 1])) && times.every((v) => manilaMs(v) <= Date.now() + 1000);
  }
  check(`${label}: every placement satisfies the sex, age, contagious, critical and routine rules`, bad.length === 0, bad.join());
  check(`${label}: timestamps are Manila format, not in the future and chronological per admission`, chrono);
  const ageDays = (v) => (Date.now() - manilaMs(v)) / DAY;
  check(`${label}: current admissions are 0 to 6 days old, discharges 1 to 5 days ago`,
    adms.filter((a) => a.status !== 'DISCHARGED').every((a) => ageDays(a.admitted_at) >= 0 && ageDays(a.admitted_at) <= 6.5)
    && adms.filter((a) => a.status === 'DISCHARGED').every((a) => ageDays(a.discharged_at) >= 1 && ageDays(a.discharged_at) <= 5.5));
  const occupants = rooms.filter((r) => r.occupied > 0).every((r) => {
    const flags = new Set(r.beds.filter((b) => b.occupant).map((b) => b.occupant.is_contagious));
    return flags.size === 1;
  });
  check(`${label}: no room mixes contagious and non-contagious patients`, occupants);
  const sum = (await c.get('/api/summary')).data;
  check(`${label}: summary shows 10 occupied beds and 4 awaiting placement`, sum.occupied_beds === 10 && sum.awaiting_placement === 4, JSON.stringify(sum));
  return JSON.stringify([patients.map((p) => [p.first_name, p.last_name, p.birth_date, p.sex, p.contact_number, p.is_contagious, p.is_critical, p.status]), trails,
    rooms.map((r) => [r.room_number, r.status, r.amenities])]);
}

// ---- blank by default, also with the retired seed variable
const blank = async (label, c) => {
  const sum = (await c.get('/api/summary')).data;
  check(`${label}: 0 patients, 0 admissions, 68 of 68 beds vacant, no maintenance`,
    (await c.get('/api/patients')).data.length === 0 && (await c.get('/api/admissions')).data.length === 0
    && sum.total_beds === 68 && sum.available_beds === 68 && sum.occupied_beds === 0 && sum.awaiting_placement === 0 && sum.maintenance_rooms === 0, JSON.stringify(sum));
  check(`${label}: no room is under maintenance`, (await c.get('/api/rooms')).data.every((r) => !r.is_maintenance));
};
await blank('fresh database', nurse);
check('booting again over a blank database seeds nothing', (php('require "php/db.php"; occuaid_db(); echo 1;') === '1') && (await nurse.get('/api/patients')).data.length === 0);
check('no audit rows on a fresh database', audit().length === 0);

async function otherServer(base, role = 'admin') {
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: ACCOUNTS[role].username, password: ACCOUNTS[role].password }) });
  const cookie = (res.headers.getSetCookie?.() ?? [])[0]?.split(';')[0] ?? '';
  const call = async (method, path) => {
    const x = await fetch(base + path, { method, headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json', Cookie: cookie }, body: method === 'GET' ? undefined : '{}' });
    return { status: x.status, data: await x.json().catch(() => ({})) };
  };
  return { status: res.status, get: (p) => call('GET', p), post: (p) => call('POST', p) };
}
const legacy = await otherServer(process.env.BASE_LEGACY, 'admitting');
check('OCCUAID_SEED_DEMO=1 is ignored: the server starts blank', legacy.status === 200 && (await legacy.get('/api/patients')).data.length === 0 && (await legacy.get('/api/summary')).data.occupied_beds === 0);

// ---- environment gate and role access
for (const [label, base] of [['OCCUAID_ENV unset', process.env.BASE_NOENV], ['OCCUAID_ENV=production', process.env.BASE_PROD]]) {
  const s = await otherServer(base, 'admitting');
  const out = await s.post(LOAD);
  check(`${label}: load is refused with 403 and a clear message`, out.status === 403 && /demo/i.test(out.data.error || ''), JSON.stringify(out.data));
}
check('refused environments loaded nothing and wrote no audit row', (await nurse.get('/api/patients')).data.length === 0 && audit().length === 0);
check('anonymous load is 401', (await client().post(LOAD, {})).status === 401);

// ---- load as admitting staff
let r = await admit.post(LOAD, {});
check('admitting staff can load the sample data', r.status === 200 && r.data.ok === true && r.data.loaded.patients === 19 && r.data.loaded.admissions === 20 && r.data.loaded.placements === 23 && r.data.skipped === 0, show(r));
const fingerprint = await datasetChecks('after load', nurse);
check('the supervisor nurse sees the same 19 patients', (await nurse.get('/api/patients')).data.length === 19);
let rows = audit();
check('one audit row for the load, naming the user and the counts',
  rows.length === 1 && rows[0].action === 'load_sample_data' && rows[0].username === 'admitting' && /Loaded 19 patients, 20 admissions, 23 placements/.test(rows[0].detail), JSON.stringify(rows));

// ---- 409 when any patient exists, for every role
for (const [name, c] of [['admitting staff', admit], ['supervisor nurse', nurse], ['hospital admin', admin]]) {
  r = await c.post(LOAD, {});
  check(`${name}: a second load is 409 and tells the user to reset first`, r.status === 409 && /reset/i.test(r.data.error || ''), show(r));
}
check('the refused loads changed nothing', (await nurse.get('/api/patients')).data.length === 19 && audit().length === 1);

// ---- the loaded data works with the normal workflow
const awaiting = (await nurse.get('/api/admissions?status=AWAITING_PLACEMENT')).data.find((a) => a.patient.first_name === 'Rosario');
const fw = (await nurse.get('/api/rooms')).data.find((r) => r.room_number === 'FW-2');
const assign = await nurse.post(`/api/admissions/${awaiting.id}/assign`, { room_id: fw.id, bed_id: fw.beds.find((b) => !b.occupied).id });
check('a loaded awaiting patient can be assigned to a ward bed', assign.status === 200, show(assign));

// ---- reset returns to blank; a later load by the nurse rebuilds the same dataset
for (const [name, c] of [['admitting staff', admit], ['supervisor nurse', nurse]]) {
  check(`${name} reset is 403 and changes nothing`, (await c.post(RESET, {})).status === 403 && (await nurse.get('/api/patients')).data.length === 19);
}
r = await admin.post(RESET, {});
check('admin reset is 200 and reports what it cleared', r.status === 200 && r.data.cleared.patients === 19 && r.data.restored === undefined, show(r));
await blank('after reset', nurse);
check('a reset database loads again; the supervisor nurse can load', (await nurse.post(LOAD, {})).status === 200);
check('the second load builds the same dataset', await datasetChecks('after second load', nurse) === fingerprint);
check('the admin can reset again, then load as hospital admin', (await admin.post(RESET, {})).status === 200 && (await admin.post(LOAD, {})).status === 200 && (await nurse.get('/api/patients')).data.length === 19);
rows = audit();
check('audit log keeps every load and reset in order',
  rows.map((x) => x.action).join() === 'load_sample_data,reset_demo_data,load_sample_data,reset_demo_data,load_sample_data', rows.map((x) => x.action).join());
check('users and sessions survive the reset', (await admin.get('/api/auth/me')).status === 200 && (await nurse.get('/api/auth/me')).status === 200);
await admin.post(RESET, {});

// ---- maintenance flags are never touched by load or reset, and seeded stories skip unavailable rooms
const roomsNow = async () => (await admin.get('/api/rooms')).data;
const pvt101 = (await roomsNow()).find((x) => x.room_number === 'PVT-101');
const pvt110 = (await roomsNow()).find((x) => x.room_number === 'PVT-110');
await admin.patch(`/api/rooms/${pvt101.id}/status`, { status: 'maintenance' });
await admin.patch(`/api/rooms/${pvt110.id}/status`, { status: 'maintenance' });
const icuT2 = (await roomsNow()).find((x) => x.room_number === 'ICU-T2');
r = await admin.del(`/api/rooms/${icuT2.id}`);
check('setup: an admin removes ICU-T2 and puts PVT-101 and PVT-110 under maintenance', r.status === 200, show(r));
r = await admit.post(LOAD, {});
check('load skips the two stories that need PVT-101 or the removed ICU-T2', r.status === 200 && r.data.skipped === 2 && r.data.loaded.patients === 17, show(r));
const pts = (await nurse.get('/api/patients')).data;
check('the skipped patients (Jose, Ramon) are absent and the rest are present', !pts.some((p) => ['Mendoza', 'Dela Cruz'].includes(p.last_name)) && pts.length === 17);
let rooms = await roomsNow();
check('maintenance rooms stay under maintenance and empty, the removed room stays removed',
  ['PVT-101', 'PVT-110'].every((n) => rooms.find((x) => x.room_number === n).status === 'Under Maintenance' && rooms.find((x) => x.room_number === n).occupied === 0)
  && !rooms.some((x) => x.room_number === 'ICU-T2'), JSON.stringify(rooms.filter((x) => x.status === 'Under Maintenance').map((x) => x.room_number)));
check('the skip is recorded in the audit detail', /skipped 2/.test(audit().pop().detail), audit().pop().detail);
await admin.post(RESET, {});
rooms = await roomsNow();
check('reset keeps both maintenance flags and the removed room as they were',
  ['PVT-101', 'PVT-110'].every((n) => rooms.find((x) => x.room_number === n).status === 'Under Maintenance') && !rooms.some((x) => x.room_number === 'ICU-T2'));

finish();
