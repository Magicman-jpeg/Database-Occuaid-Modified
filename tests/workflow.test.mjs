// Seed data, placement workflow, warn-then-confirm rules, move, discharge, concurrency.
import { check, finish, login, person, register, roomByNumber, freeBed, assignTo, show } from './helpers.mjs';

const admit = await login('admitting');
const nurse = await login('supervisor');
const admin = await login('admin');

// ---- seed
const rooms = (await nurse.get('/api/rooms')).data;
const beds = rooms.reduce((n, r) => n + r.beds.length, 0);
check('seed: 32 rooms', rooms.length === 32, String(rooms.length));
check('seed: 68 beds', beds === 68, String(beds));
const per = (name) => rooms.filter((r) => r.type_name === name);
for (const [name, count, bedsEach, amen] of [
  ['ICU Single', 3, 1, 'Medical equipment and essential facilities'],
  ['ICU Three-Bed', 3, 3, 'Medical equipment and essential facilities'],
  ['Isolation', 2, 1, 'Television, couch, private comfort room'],
  ['Private', 10, 1, 'Television, couch, private comfort room'],
  ['Male Ward', 2, 4, 'Chairs, common comfort room'],
  ['Female Ward', 2, 4, 'Chairs, common comfort room'],
  ['Girl Kid Ward', 2, 4, 'Chairs, common comfort room'],
  ['Boy Kid Ward', 2, 4, 'Chairs, common comfort room'],
  ['Semi-Private', 6, 2, 'Couch, common comfort room'],
]) {
  const g = per(name);
  check(`seed: ${count} ${name} rooms with ${bedsEach} bed(s) and default amenities`,
    g.length === count && g.every((r) => r.beds.length === bedsEach && r.amenities === amen), `${g.length}`);
}
let sum = (await admit.get('/api/summary')).data;
check('summary at start', sum.total_rooms === 32 && sum.total_beds === 68 && sum.occupied_beds === 0 && sum.available_beds === 68 && sum.maintenance_beds === 0 && sum.awaiting_placement === 0, JSON.stringify(sum));

// ---- register then assign (room first, then bed)
const a = await register(admit);
sum = (await nurse.get('/api/summary')).data;
check('awaiting count rises after registration', sum.awaiting_placement === 1, JSON.stringify(sum));
const pvt101 = await roomByNumber(nurse, 'PVT-101');

let r = await nurse.post(`/api/admissions/${a.admission_id}/assign`, { bed_id: pvt101.beds[0].id });
check('assign without room is 422 (room first)', r.status === 422 && 'room_id' in r.data.errors, show(r));
r = await nurse.post(`/api/admissions/${a.admission_id}/assign`, { room_id: pvt101.id });
check('assign without bed is 422', r.status === 422 && 'bed_id' in r.data.errors, show(r));
r = await nurse.post(`/api/admissions/${a.admission_id}/move`, { room_id: pvt101.id, bed_id: pvt101.beds[0].id });
check('move on an awaiting admission is 409', r.status === 409, show(r));
r = await nurse.post(`/api/admissions/${a.admission_id}/discharge`);
check('discharge on an awaiting admission is 409', r.status === 409, show(r));

r = await nurse.post(`/api/admissions/${a.admission_id}/assign`, { room_id: pvt101.id, bed_id: pvt101.beds[0].id });
check('assign to a vacant private bed succeeds with no warnings', r.status === 200 && r.data.status === 'ADMITTED' && r.data.room_number === 'PVT-101' && r.data.bed_number === 1, show(r));
sum = (await nurse.get('/api/summary')).data;
check('summary after assign: occupied 1, available 67, awaiting 0', sum.occupied_beds === 1 && sum.available_beds === 67 && sum.awaiting_placement === 0, JSON.stringify(sum));
check('room status derives to Full', (await roomByNumber(nurse, 'PVT-101')).status === 'Full');

// ---- hard blocks
const b = await register(admit);
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: pvt101.id, bed_id: pvt101.beds[0].id });
check('occupied bed is a hard block (409)', r.status === 409 && /occupied/.test(r.data.error), show(r));
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: pvt101.id, bed_id: pvt101.beds[0].id, confirm_warnings: true, warning_codes: [] });
check('confirmation cannot override an occupied bed', r.status === 409 && /occupied/.test(r.data.error), show(r));

const sp1 = await roomByNumber(nurse, 'SP-1');
r = await admin.patch(`/api/rooms/${sp1.id}/status`, { status: 'maintenance' });
check('admin sets SP-1 to maintenance', r.status === 200 && r.data.status === 'Under Maintenance', show(r));
sum = (await nurse.get('/api/summary')).data;
check('summary counts maintenance beds, arithmetic holds', sum.maintenance_beds === 2 && sum.occupied_beds + sum.available_beds + sum.maintenance_beds === sum.total_beds, JSON.stringify(sum));
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: sp1.id, bed_id: sp1.beds[0].id, confirm_warnings: true, warning_codes: [] });
check('maintenance room is a hard block even when confirmed', r.status === 409 && /maintenance/.test(r.data.error), show(r));
let elig = (await nurse.get(`/api/rooms/eligible?admission_id=${b.admission_id}`)).data;
check('eligible rooms exclude maintenance and full rooms', !elig.some((x) => x.room_number === 'SP-1' || x.room_number === 'PVT-101') && elig.length > 20, String(elig.length));
check('eligible rooms carry warnings and recommended flag', elig.every((x) => Array.isArray(x.warnings) && typeof x.recommended === 'boolean') && elig.some((x) => x.recommended));
await admin.patch(`/api/rooms/${sp1.id}/status`, { status: 'available' });

const sp2 = await roomByNumber(nurse, 'SP-2');
const sp3 = await roomByNumber(nurse, 'SP-3');
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: sp2.id, bed_id: sp3.beds[0].id });
check('bed from another room is a hard block', r.status === 409 && /not in room/.test(r.data.error), show(r));
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: 999999, bed_id: 1 });
check('unknown room is 404', r.status === 404, show(r));

// ---- warnings need an exact confirmation
const codes = (r) => (r.data.warnings || []).map((w) => w.code);
const critical = await register(admit, { is_critical: true });
r = await assignTo(nurse, critical.admission_id, 'PVT-102');
check('critical patient in a non-ICU room warns CRITICAL_NOT_ICU', r.status === 409 && r.data.requires_confirmation === true && codes(r).join() === 'CRITICAL_NOT_ICU', show(r));
r = await assignTo(nurse, critical.admission_id, 'PVT-102', { confirm_warnings: true });
check('confirm without warning codes is rejected', r.status === 409 && r.data.requires_confirmation === true, show(r));
r = await assignTo(nurse, critical.admission_id, 'PVT-102', { confirm_warnings: true, warning_codes: ['SOMETHING_ELSE'] });
check('confirm with the wrong codes is rejected', r.status === 409 && r.data.requires_confirmation === true, show(r));
check('nothing was placed by the rejected confirms', (await roomByNumber(nurse, 'PVT-102')).occupied === 0);
r = await assignTo(nurse, critical.admission_id, 'ICU-S1');
check('critical patient in ICU is accepted with no warnings', r.status === 200, show(r));

const stable = await register(admit);
r = await assignTo(nurse, stable.admission_id, 'ICU-S2');
check('non-critical patient in ICU warns NON_CRITICAL_IN_ICU', r.status === 409 && codes(r).join() === 'NON_CRITICAL_IN_ICU', show(r));
r = await assignTo(nurse, stable.admission_id, 'ISO-1');
check('non-contagious patient in Isolation warns', r.status === 409 && codes(r).join() === 'NOT_CONTAGIOUS_IN_ISOLATION', show(r));

const multi = await register(admit, { is_critical: true, sex: 'Female' });
r = await assignTo(nurse, multi.admission_id, 'MW-2');
check('two warnings are reported together, sorted', r.status === 409 && codes(r).join() === 'CRITICAL_NOT_ICU,WARD_MISMATCH', show(r));
r = await assignTo(nurse, multi.admission_id, 'MW-2', { confirm_warnings: true, warning_codes: ['CRITICAL_NOT_ICU'] });
check('stale confirm missing a new warning cannot bypass it', r.status === 409 && codes(r).length === 2, show(r));
r = await assignTo(nurse, multi.admission_id, 'MW-2', { confirm_warnings: true, warning_codes: ['WARD_MISMATCH', 'CRITICAL_NOT_ICU'] });
check('exact confirmation succeeds', r.status === 200 && r.data.status === 'ADMITTED', show(r));

const contagious = await register(admit, { is_contagious: true });
r = await assignTo(nurse, contagious.admission_id, 'SP-2');
check('contagious in a semi-private room warns CONTAGIOUS_NOT_ISOLATED', r.status === 409 && codes(r).join() === 'CONTAGIOUS_NOT_ISOLATED', show(r));
r = await assignTo(nurse, contagious.admission_id, 'SP-2', { confirm_warnings: true, warning_codes: ['CONTAGIOUS_NOT_ISOLATED'] });
check('confirmed contagious placement succeeds', r.status === 200, show(r));
const neighbour = await register(admit);
r = await assignTo(nurse, neighbour.admission_id, 'SP-2');
check('non-contagious next to a contagious patient warns', r.status === 409 && codes(r).join() === 'NON_CONTAGIOUS_WITH_CONTAGIOUS', show(r));
const contagious2 = await register(admit, { is_contagious: true });
r = await assignTo(nurse, contagious2.admission_id, 'ISO-1');
check('contagious in Isolation has no warnings', r.status === 200, show(r));

const woman = await register(admit, { sex: 'Female' });
r = await assignTo(nurse, woman.admission_id, 'MW-1');
check('adult woman in the Male Ward warns WARD_MISMATCH', r.status === 409 && codes(r).join() === 'WARD_MISMATCH', show(r));
r = await assignTo(nurse, woman.admission_id, 'FW-1');
check('adult woman in the Female Ward is accepted', r.status === 200, show(r));
const girl = await register(admit, { sex: 'Female', birth_date: '2019-04-01' });
r = await assignTo(nurse, girl.admission_id, 'FW-2');
check('child in an adult ward warns WARD_MISMATCH', r.status === 409 && codes(r).join() === 'WARD_MISMATCH', show(r));
r = await assignTo(nurse, girl.admission_id, 'BW-1');
check('girl in the Boy Kid Ward warns WARD_MISMATCH', r.status === 409 && codes(r).join() === 'WARD_MISMATCH', show(r));
r = await assignTo(nurse, girl.admission_id, 'GW-1');
check('girl in the Girl Kid Ward is accepted', r.status === 200, show(r));
const boy = await register(admit, { sex: 'Male', birth_date: '2018-09-09' });
r = await assignTo(nurse, boy.admission_id, 'BW-1');
check('boy in the Boy Kid Ward is accepted', r.status === 200, show(r));

// ---- move
const mover = await register(admit);
r = await assignTo(nurse, mover.admission_id, 'PVT-103');
check('mover placed in PVT-103', r.status === 200, show(r));
const pvt104 = await roomByNumber(nurse, 'PVT-104');
const before = (await nurse.get('/api/patients?q=' + encodeURIComponent(mover.patient.first_name))).data[0];
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: pvt104.id, bed_id: pvt104.beds[0].id });
check('move to a vacant bed succeeds', r.status === 200 && r.data.room_number === 'PVT-104' && r.data.id === mover.admission_id, show(r));
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: pvt104.id, bed_id: pvt104.beds[0].id });
check('moving to the bed it is already in is 409', r.status === 409, show(r));
let hist = (await nurse.get(`/api/admissions/${mover.admission_id}/placements`)).data;
check('history: old placement MOVED with ended_at, new ACTIVE, same admission', hist.length === 2 && hist[0].status === 'MOVED' && hist[0].ended_at && hist[1].status === 'ACTIVE' && hist[1].admission_id === mover.admission_id, JSON.stringify(hist));
const after = (await nurse.get('/api/patients?q=' + encodeURIComponent(mover.patient.first_name))).data[0];
check('move adds no admission', before.admissions_count === 1 && after.admissions_count === 1);
const oldRoom = await roomByNumber(nurse, 'PVT-103');
check('old bed is freed after the move', oldRoom.occupied === 0 && oldRoom.status === 'Available');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: sp1.id, bed_id: sp1.beds[0].id });
check('move to a non-warning room works (SP-1)', r.status === 200 && r.data.room_number === 'SP-1', show(r));
const crit2 = await register(admit, { is_critical: true });
await assignTo(nurse, crit2.admission_id, 'ICU-S3');
const pvt105 = await roomByNumber(nurse, 'PVT-105');
r = await nurse.post(`/api/admissions/${crit2.admission_id}/move`, { room_id: pvt105.id, bed_id: pvt105.beds[0].id });
check('move out of ICU of a critical patient warns first', r.status === 409 && r.data.requires_confirmation === true, show(r));

// ---- discharge
const dis = a.admission_id;
const t0 = Date.now();
r = await nurse.post(`/api/admissions/${dis}/discharge`);
check('discharge succeeds', r.status === 200 && r.data.status === 'DISCHARGED', show(r));
check('discharged_at is Y-m-d H:i:s in Asia/Manila (+08:00), within seconds of now', (() => {
  const d = r.data.discharged_at;
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(d)) return false;
  const ms = Date.parse(d.replace(' ', 'T') + '+08:00');
  return Math.abs(ms - t0) < 30000;
})(), r.data.discharged_at);
hist = (await nurse.get(`/api/admissions/${dis}/placements`)).data;
check('placement history kept, now DISCHARGED', hist.length === 1 && hist[0].status === 'DISCHARGED' && hist[0].ended_at && hist[0].bed_id, JSON.stringify(hist));
check('bed freed after discharge', (await roomByNumber(nurse, 'PVT-101')).occupied === 0);
r = await nurse.post(`/api/admissions/${dis}/discharge`);
check('second discharge is 409', r.status === 409, show(r));
r = await nurse.post(`/api/admissions/${dis}/assign`, { room_id: pvt101.id, bed_id: pvt101.beds[0].id });
check('discharged admission cannot be assigned', r.status === 409, show(r));
const dl = (await nurse.get('/api/admissions?status=DISCHARGED')).data;
check('discharged admission stays listed with its history', dl.some((x) => x.id === dis && x.status === 'DISCHARGED'));
const all = (await nurse.get('/api/admissions')).data;
const keys = all.map((x) => x.last_activity);
check('admissions are newest activity first', keys.every((k, i) => i === 0 || keys[i - 1] >= k));

// ---- concurrency: two requests race for one bed, exactly one wins
let raceOk = true;
for (let round = 0; round < 5; round++) {
  const n1 = await login('supervisor');
  const n2 = await login('supervisor');
  const x = await register(admit);
  const y = await register(admit);
  const room = (await roomByNumber(nurse, 'PVT-' + (106 + round)));
  const body = { room_id: room.id, bed_id: room.beds[0].id };
  const [rx, ry] = await Promise.all([
    n1.post(`/api/admissions/${x.admission_id}/assign`, body),
    n2.post(`/api/admissions/${y.admission_id}/assign`, body),
  ]);
  const statuses = [rx.status, ry.status].sort().join();
  if (statuses !== '200,409') { raceOk = false; console.log('  round', round, show(rx), show(ry)); }
  const now = await roomByNumber(nurse, room.room_number);
  if (now.occupied !== 1) raceOk = false;
}
check('two simultaneous assigns to one bed: exactly one succeeds (5 rounds)', raceOk);

finish();
