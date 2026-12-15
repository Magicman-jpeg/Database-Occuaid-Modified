// Audit log for the Administrative Officer's room actions: one row per successful action, written in the
// same transaction as the change, nothing for failed actions, no patient data, kept by Reset Demo Data.
import { execFileSync } from 'node:child_process';
import { check, finish, login, register, roomByNumber, freeBed, show } from './helpers.mjs';

const rows = () => JSON.parse(execFileSync(process.env.PHP_BIN || 'php', ['-r',
  'require "php/db.php"; echo json_encode(occuaid_db()->query("SELECT id, action, action_type, user_id, username, detail, created_at FROM audit_log ORDER BY id")->fetchAll());'],
  { env: { ...process.env, OCCUAID_DB: process.env.OCCUAID_DB }, encoding: 'utf8' }));
const TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;
const manilaNow = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');

const admit = await login('admitting');
const nurse = await login('supervisor');
const admin = await login('admin');
const adminId = (await admin.get('/api/auth/me')).data.user.id;
const types = (await admin.get('/api/room-types')).data;
const semi = types.find((t) => t.name === 'Semi-Private');

// Runs one admin call and returns the audit rows it added.
async function added(fn) {
  const n = rows().length;
  const res = await fn();
  return { res, new: rows().slice(n) };
}
function one(label, out, action, status, detailRe) {
  const row = out.new[0];
  check(`${label}: HTTP ${status} and exactly one audit row`, out.res.status === status && out.new.length === 1, `${show(out.res)} rows=${out.new.length}`);
  check(`${label}: action ${action}, user admin, Asia/Manila time format`, !!row && row.action === action && row.username === 'admin'
    && Number(row.user_id) === adminId && TIME.test(row.created_at), JSON.stringify(row));
  check(`${label}: detail is short and names the room`, !!row && detailRe.test(row.detail) && row.detail.length <= 255, JSON.stringify(row));
  check(`${label}: the time is current Manila time`, !!row && Math.abs(Date.parse(row.created_at.replace(' ', 'T') + 'Z') - Date.parse(manilaNow().replace(' ', 'T') + 'Z')) < 120000, JSON.stringify(row));
}

let o = await added(() => admin.post('/api/rooms', { room_number: 'AUD-1', room_type_id: semi.id, bed_capacity: 3 }));
one('add room', o, 'room_added', 201, /AUD-1.*3 beds/);
const aud1 = o.res.data;
o = await added(() => admin.post('/api/rooms', { room_number: 'AUD-2', room_type_id: semi.id }));
one('add second room', o, 'room_added', 201, /AUD-2/);
const aud2 = o.res.data;

o = await added(() => admin.patch(`/api/rooms/${aud1.id}`, { room_number: 'AUD-1B' }));
one('rename', o, 'room_renamed', 200, /AUD-1.*AUD-1B/);
o = await added(() => admin.patch(`/api/rooms/${aud1.id}/amenities`, { amenities: 'Couch, fan' }));
one('edit amenities', o, 'room_amenities_updated', 200, /AUD-1B/);
check('amenity text is not copied into the audit detail', !/fan/.test(o.new[0].detail));
o = await added(() => admin.patch(`/api/rooms/${aud1.id}/status`, { status: 'maintenance' }));
one('set maintenance', o, 'room_status_changed', 200, /AUD-1B.*maintenance/);
o = await added(() => admin.patch(`/api/rooms/${aud1.id}/status`, { status: 'available' }));
one('set available', o, 'room_status_changed', 200, /AUD-1B.*available/);
o = await added(() => admin.del(`/api/rooms/${aud2.id}`));
one('remove a room that never held a patient', o, 'room_deleted', 200, /AUD-2/);
check('remove: the result is deleted', o.res.data.result === 'deleted');

// A room with history is deactivated.
const bed = freeBed(await roomByNumber(nurse, 'AUD-1B'));
const p = await register(admit);
let r = await nurse.post(`/api/admissions/${p.admission_id}/assign`, { room_id: (await roomByNumber(nurse, 'AUD-1B')).id, bed_id: bed.id });
check('setup: a patient is placed in AUD-1B', r.status === 200, show(r));
o = await added(() => admin.patch(`/api/rooms/${aud1.id}/status`, { status: 'maintenance' }));
check('maintenance with a patient inside is refused and writes no audit row', o.res.status === 409 && o.new.length === 0, show(o.res));
o = await added(() => admin.del(`/api/rooms/${aud1.id}`));
check('remove with a patient inside is refused and writes no audit row', o.res.status === 409 && o.new.length === 0, show(o.res));
await nurse.post(`/api/admissions/${p.admission_id}/discharge`, {});
o = await added(() => admin.del(`/api/rooms/${aud1.id}`));
one('remove a room with history', o, 'room_deactivated', 200, /AUD-1B/);
check('remove: the result is deactivated', o.res.data.result === 'deactivated');

// Failed actions write nothing.
o = await added(() => admin.post('/api/rooms', { room_number: 'AUD-1B', room_type_id: semi.id }));
check('a duplicate room number (409) writes no audit row', o.res.status === 409 && o.new.length === 0, show(o.res));
o = await added(() => admin.post('/api/rooms', { room_number: 'bad;drop', room_type_id: semi.id }));
check('an invalid room (422) writes no audit row', o.res.status === 422 && o.new.length === 0, show(o.res));
o = await added(() => admin.patch(`/api/rooms/${aud1.id}`, { room_number: 'AUD-9' }));
check('renaming a removed room (409) writes no audit row', o.res.status === 409 && o.new.length === 0, show(o.res));

// Same actions and wording as docs/store.js and the shared handler (tests/store.test.mjs, tests/shared.test.mjs).
const expected = 'room_added:Added room AUD-1 with 3 beds.|room_added:Added room AUD-2 with 2 beds.|room_renamed:Renamed room AUD-1 to AUD-1B.|room_amenities_updated:Updated amenities of room AUD-1B.|room_status_changed:Room AUD-1B set to maintenance.|room_status_changed:Room AUD-1B set to available.|room_deleted:Deleted room AUD-2 (never held a patient).|room_deactivated:Deactivated room AUD-1B (kept for patient history).';
check('the PHP room rows match the store and shared wording exactly', rows().filter((x) => x.action_type.startsWith('ROOM_')).map((x) => `${x.action}:${x.detail}`).join('|') === expected);

// No patient data or secrets in any row.
const all = JSON.stringify(rows());
check('no patient name or password appears in the audit log', !new RegExp(`Test|Admin2025|password`, 'i').test(all));

// Read route: administrator only.
r = await admin.get('/api/admin/audit-log');
check('admin reads the audit log, newest first', r.status === 200 && r.data.length === rows().length && r.data[0].id > r.data[r.data.length - 1].id
  && ['id', 'action', 'username', 'detail', 'created_at'].every((k) => k in r.data[0]) && !('user_id' in r.data[0]), show(r));
r = await admin.get('/api/admin/audit-log?limit=2');
check('limit is honoured', r.status === 200 && r.data.length === 2);
check('the nurse is refused (403)', (await nurse.get('/api/admin/audit-log')).status === 403);
check('admitting staff is refused (403)', (await admit.get('/api/admin/audit-log')).status === 403);

// Reset keeps every audit row and adds its own.
const beforeReset = rows();
r = await admin.post('/api/admin/reset-demo');
check('reset succeeds', r.status === 200, show(r));
const afterReset = rows();
check('reset keeps all earlier audit rows unchanged and adds exactly one', afterReset.length === beforeReset.length + 1
  && JSON.stringify(afterReset.slice(0, beforeReset.length)) === JSON.stringify(beforeReset) && afterReset.at(-1).action === 'reset_demo_data');

finish();
