// Demo dataset on the PHP backend (OCCUAID_ENV=demo and OCCUAID_SEED_DEMO=1): contents, history, policy validity,
// timestamps, Reset Demo Data restoring it, and no seeding without both opt-in variables.
// BASE is the seeded server. BASE_NOSEED (demo env, no opt-in), BASE_PRODSEED (production env, opt-in set) and
// BASE_SEEDONLY (opt-in set, no environment) each run on their own fresh database.
import { execFileSync } from 'node:child_process';
import { check, finish, client, login, ACCOUNTS, show } from './helpers.mjs';

const RESET = '/api/admin/reset-demo';
const php = (code, db = process.env.OCCUAID_DB, env = {}) => execFileSync(process.env.PHP_BIN || 'php', ['-r', code],
  { env: { ...process.env, OCCUAID_DB: db, ...env }, encoding: 'utf8' });
const audit = () => JSON.parse(php('require "php/db.php"; echo json_encode(occuaid_db()->query("SELECT action, username, detail FROM audit_log ORDER BY id")->fetchAll());'));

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
  check(`${label}: a child under 13 is in a kid ward`, by('ADMITTED').some((a) => a.patient.age < 13 && /Kid Ward/.test(a.room_type)));

  const rooms = (await c.get('/api/rooms')).data;
  const statuses = new Set(rooms.map((x) => x.status));
  check(`${label}: Capacity shows Available, Near Full, Full and Under Maintenance`, ['Available', 'Near Full', 'Full', 'Under Maintenance'].every((x) => statuses.has(x)), [...statuses].join());
  const maint = rooms.filter((x) => x.status === 'Under Maintenance');
  check(`${label}: 1 or 2 rooms under maintenance and they are empty`, maint.length >= 1 && maint.length <= 2 && maint.every((x) => x.occupied === 0));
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
      const allowed = p.is_contagious && p.is_critical ? ['ISOLATION', 'ICU', 'PRIVATE']
        : p.is_contagious ? ['ISOLATION', 'PRIVATE'] : p.is_critical ? ['ICU', 'PRIVATE'] : ['PRIVATE', 'SEMI_PRIVATE', 'WARD'];
      let ok = allowed.includes(ty.category);
      if (ty.category === 'WARD') {
        ok = ok && (['FEMALE', 'GIRL_KID'].includes(ty.ward_kind) ? 'Female' : 'Male') === p.sex;
        if (p.age < 13 && ['MALE', 'FEMALE'].includes(ty.ward_kind)) ok = false; // child in an adult ward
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

// ---- seeded on first boot
check('database starts with the dataset on first boot', (await nurse.get('/api/patients')).data.length === 19);
const fingerprint = await datasetChecks('first boot', nurse);
check('the admitting role sees the same 19 patients', (await admit.get('/api/patients')).data.length === 19);
check('no audit rows are written by seeding', audit().length === 0);
// Booting again over a populated database must not add anything.
php('require "php/db.php"; occuaid_db();');
check('booting again does not seed twice', (await nurse.get('/api/patients')).data.length === 19);

// ---- the seeded data works with the normal workflow
const awaiting = (await nurse.get('/api/admissions?status=AWAITING_PLACEMENT')).data.find((a) => a.patient.first_name === 'Rosario');
const fw = (await nurse.get('/api/rooms')).data.find((r) => r.room_number === 'FW-2');
const assign = await nurse.post(`/api/admissions/${awaiting.id}/assign`, { room_id: fw.id, bed_id: fw.beds.find((b) => !b.occupied).id });
check('a seeded awaiting patient can be assigned to a ward bed', assign.status === 200, show(assign));
const maintRoom = (await admin.get('/api/rooms')).data.find((r) => r.room_number === 'PVT-109');
const blocked = await nurse.post(`/api/admissions/${(await nurse.get('/api/admissions?status=AWAITING_PLACEMENT')).data[0].id}/assign`, { room_id: maintRoom.id, bed_id: maintRoom.beds[0].id });
check('a seeded maintenance room still refuses placements', blocked.status === 409 || blocked.status === 422, show(blocked));

// ---- Reset Demo Data restores the dataset
const emptyRoom = (await admin.get('/api/rooms')).data.find((r) => r.room_number === 'PVT-110');
await admin.patch(`/api/rooms/${emptyRoom.id}/status`, { status: 'maintenance' });
await admin.patch(`/api/rooms/${maintRoom.id}/status`, { status: 'available' });
const removed = await admin.del(`/api/rooms/${(await admin.get('/api/rooms')).data.find((r) => r.room_number === 'SP-6').id}`);
check('setup: an admin removes a seeded maintenance room', removed.status === 200, show(removed));
check('setup: the dataset has drifted', (await nurse.get('/api/patients')).data.length === 19 && (await admin.get('/api/rooms')).data.filter((r) => r.status === 'Under Maintenance').length === 1);

for (const [name, c] of [['admitting staff', admit], ['supervisor nurse', nurse]]) {
  check(`${name} reset is 403 and changes nothing`, (await c.post(RESET, {})).status === 403 && audit().length === 0);
}
const r = await admin.post(RESET, {});
check('admin reset is 200 and reports cleared and restored counts',
  r.status === 200 && r.data.cleared.patients === 19 && r.data.restored.patients === 19 && r.data.restored.admissions === 20 && r.data.restored.placements === 23, show(r));
const fingerprintAfter = await datasetChecks('after reset', nurse);
check('reset restores the same dataset, maintenance flags and removed room included', fingerprintAfter === fingerprint);
const rows = audit();
check('one audit row for the reset, naming the admin and the restored counts',
  rows.length === 1 && rows[0].action === 'reset_demo_data' && rows[0].username === 'admin' && /Restored the sample dataset: 19 patients, 20 admissions, 23 placements/.test(rows[0].detail), JSON.stringify(rows));
check('users and the admin session survive the reset', (await admin.get('/api/auth/me')).status === 200 && (await login('supervisor')) !== null);
await admin.post(RESET, {});
check('a second reset works and the audit log keeps both entries', audit().length === 2 && (await nurse.get('/api/patients')).data.length === 19);

// ---- no seeding without both opt-in variables
async function otherServer(base, role = 'admin') {
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: ACCOUNTS[role].username, password: ACCOUNTS[role].password }) });
  const cookie = (res.headers.getSetCookie?.() ?? [])[0]?.split(';')[0] ?? '';
  const get = async (path) => (await fetch(base + path, { headers: { 'X-Requested-With': 'occuaid', Cookie: cookie } })).json();
  const post = async (path) => {
    const x = await fetch(base + path, { method: 'POST', headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json', Cookie: cookie }, body: '{}' });
    return { status: x.status, data: await x.json().catch(() => ({})) };
  };
  return { status: res.status, get, post };
}
for (const [label, base] of [['OCCUAID_ENV=demo without OCCUAID_SEED_DEMO', process.env.BASE_NOSEED],
  ['OCCUAID_ENV=production with OCCUAID_SEED_DEMO=1', process.env.BASE_PRODSEED],
  ['OCCUAID_SEED_DEMO=1 without OCCUAID_ENV', process.env.BASE_SEEDONLY]]) {
  const s = await otherServer(base, 'admitting');
  const summary = await s.get('/api/summary');
  check(`${label}: signs in and starts empty`, s.status === 200 && summary.occupied_beds === 0 && summary.awaiting_placement === 0, JSON.stringify(summary));
  check(`${label}: no patients and no maintenance flags`, (await s.get('/api/patients')).length === 0 && summary.maintenance_beds === 0, JSON.stringify(summary));
}
const noSeed = await otherServer(process.env.BASE_NOSEED);
const cleared = await noSeed.post(RESET);
check('demo env without opt-in: reset still just clears (no restored counts)', cleared.status === 200 && cleared.data.cleared.patients === 0 && cleared.data.restored === undefined, JSON.stringify(cleared.data));
const prod = await otherServer(process.env.BASE_PRODSEED);
check('production env with opt-in: reset is refused', (await prod.post(RESET)).status === 403);

finish();
