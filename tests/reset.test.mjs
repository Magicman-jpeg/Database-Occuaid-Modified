// Admin-only Reset Demo Data: role gate, OCCUAID_ENV=demo gate, what is cleared and kept, audit entry.
// BASE is a demo server. BASE_NOENV (OCCUAID_ENV unset) and BASE_PROD (OCCUAID_ENV=production) share its database.
import { execFileSync } from 'node:child_process';
import { check, finish, client, login, person, register, roomByNumber, freeBed, show } from './helpers.mjs';

const RESET = '/api/admin/reset-demo';
const audit = () => JSON.parse(execFileSync(process.env.PHP_BIN || 'php', ['-r',
  'require "php/db.php"; echo json_encode(occuaid_db()->query("SELECT action, username, user_id, detail, created_at FROM audit_log WHERE action IN (\'reset_demo_data\', \'load_sample_data\') ORDER BY id")->fetchAll());'],
  { env: { ...process.env, OCCUAID_DB: process.env.OCCUAID_DB }, encoding: 'utf8' }));

const admit = await login('admitting');
const nurse = await login('supervisor');
const admin = await login('admin');

// Data to clear: one placed patient, one waiting, an amenity edit and a maintenance flag to keep.
const placed = await register(admit);
const waiting = await register(admit);
const pvt = await roomByNumber(nurse, 'PVT-101');
let r = await nurse.post(`/api/admissions/${placed.admission_id}/assign`, { room_id: pvt.id, bed_id: freeBed(pvt).id });
check('setup: a patient is placed', r.status === 200, show(r));
const iso = await roomByNumber(admin, 'ISO-2');
await admin.patch(`/api/rooms/${iso.id}/amenities`, { amenities: 'Kept amenities' });
await admin.patch(`/api/rooms/${iso.id}/status`, { status: 'maintenance' });
const before = (await admin.get('/api/rooms')).data;
const usersBefore = (await admin.get('/api/auth/me')).data.user;
const awaitingBefore = (await nurse.get('/api/summary')).data.awaiting_placement;
check('setup: awaiting placement before reset', awaitingBefore >= 1, String(awaitingBefore));

// ---- who may reset
r = await client().post(RESET, {});
check('anonymous reset is 401', r.status === 401, show(r));
for (const [name, c] of [['admitting staff', admit], ['supervisor nurse', nurse]]) {
  r = await c.post(RESET, {});
  check(`${name} reset is 403`, r.status === 403, show(r));
}
check('refused roles changed nothing', (await nurse.get('/api/summary')).data.awaiting_placement === awaitingBefore);

// ---- where it may run
const baseCall = (base) => (c) => async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json', Cookie: c.cookie }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})), headers: res.headers };
};
async function otherServerSession(base) {
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'Admin2025!' }) });
  const cookie = (res.headers.getSetCookie?.() ?? [])[0]?.split(';')[0] ?? '';
  return { cookie };
}
for (const [label, base] of [['OCCUAID_ENV unset', process.env.BASE_NOENV], ['OCCUAID_ENV=production', process.env.BASE_PROD]]) {
  const sess = await otherServerSession(base);
  const out = await baseCall(base)(sess)('POST', RESET, {});
  check(`${label}: admin reset is refused with 403 and a clear message`, out.status === 403 && /demo/i.test(out.data.error || ''), JSON.stringify(out.data));
}
check('refused environments changed nothing', (await nurse.get('/api/summary')).data.awaiting_placement === awaitingBefore);
check('refused environments wrote no audit row', audit().length === 0);

// ---- the reset itself
r = await admin.post(RESET, {});
check('admin reset in a demo environment is 200', r.status === 200 && r.data.ok === true && r.data.cleared.patients >= 2, show(r));
const sum = (await admin.get('/api/summary')).data;
check('beds are free and nothing awaits placement', sum.occupied_beds === 0 && sum.awaiting_placement === 0, JSON.stringify(sum));
check('no patients or admissions remain', (await nurse.get('/api/patients')).data.length === 0 && (await nurse.get('/api/admissions')).data.length === 0);
const after = (await admin.get('/api/rooms')).data;
const key = (rooms) => JSON.stringify(rooms.map((x) => [x.id, x.room_number, x.type_name, x.bed_capacity, x.amenities, x.is_maintenance, x.is_active, x.beds.length]));
check('rooms, capacities, amenities and maintenance flags are kept', key(after) === key(before));
const isoAfter = after.find((x) => x.room_number === 'ISO-2');
check('the edited amenities and maintenance flag survive', isoAfter.amenities === 'Kept amenities' && isoAfter.status === 'Under Maintenance', JSON.stringify(isoAfter));
check('users and the admin session are kept', (await admin.get('/api/auth/me')).data.user.id === usersBefore.id && (await login('supervisor')) !== null);
check('another role stays signed in after the reset', (await nurse.get('/api/summary')).status === 200);

// ---- audit entry
const rows = audit();
check('one audit row for the reset', rows.length === 1 && rows[0].action === 'reset_demo_data', JSON.stringify(rows));
check('audit row names the admin and has an Asia/Manila timestamp', rows[0].username === 'admin' && Number(rows[0].user_id) === usersBefore.id && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(rows[0].created_at), JSON.stringify(rows[0]));
const manila = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila', dateStyle: 'short', timeStyle: 'medium' }).format(new Date());
check('audit timestamp is current Manila time', Math.abs(Date.parse(rows[0].created_at.replace(' ', 'T') + 'Z') - Date.parse(manila.replace(' ', 'T') + 'Z')) < 120000, `${rows[0].created_at} vs ${manila}`);

// ---- usable afterwards, audit survives a second reset
const again = await register(admit);
check('registering works after the reset', !!again.admission_id);
r = await admin.post(RESET, {});
check('a second reset works', r.status === 200, show(r));
check('audit log keeps both entries', audit().length === 2);

finish();
