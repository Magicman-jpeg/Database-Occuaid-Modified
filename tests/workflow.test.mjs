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
const eligM = (await nurse.get(`/api/rooms/eligible?admission_id=${b.admission_id}`)).data;
check('eligible rooms exclude maintenance and full rooms', !eligM.some((x) => ['SP-1', 'PVT-101'].includes(x.room_number)) && eligM.length > 15, String(eligM.length));
await admin.patch(`/api/rooms/${sp1.id}/status`, { status: 'available' });

const sp2 = await roomByNumber(nurse, 'SP-2');
const sp3 = await roomByNumber(nurse, 'SP-3');
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: sp2.id, bed_id: sp3.beds[0].id });
check('bed from another room is a hard block', r.status === 409 && /not in room/.test(r.data.error), show(r));
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: 999999, bed_id: 1 });
check('unknown room is 404', r.status === 404, show(r));

const codes = (r) => (r.data.warnings || []).map((w) => w.code);
// ---- placement policy: hard blocks (never overridable) and the remaining warnings
const blockedWith = (r, re) => r.status === 409 && r.data.blocked === true && r.data.code === 'placement_blocked' && re.test(r.data.error);
const cats = (list) => [...new Set(list.map((x) => x.category))].sort().join();
const eligFor = async (over) => (await nurse.get(`/api/rooms/eligible?admission_id=${(await register(admit, over)).admission_id}`)).data;

// normal male adult: Private, Semi-Private and male wards only
const normalMale = await register(admit);
let el = (await nurse.get(`/api/rooms/eligible?admission_id=${normalMale.admission_id}`)).data;
check('normal patient is offered only Private, Semi-Private and Ward rooms', cats(el) === 'PRIVATE,SEMI_PRIVATE,WARD', cats(el));
check('normal male is offered male wards (and the boy ward with a warning), never female or girl wards', el.filter((x) => x.category === 'WARD').every((x) => /^(MW|BW)-/.test(x.room_number)) && el.some((x) => x.room_number === 'MW-1'), el.map((x) => x.room_number).join());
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

const woman = await register(admit, { sex: 'Female' });
r = await assignTo(nurse, woman.admission_id, 'MW-1');
check('adult woman in the Male Ward is blocked', blockedWith(r, /male ward/i) && (await roomByNumber(nurse, 'MW-1')).occupied === 1, show(r));
r = await assignTo(nurse, woman.admission_id, 'FW-1');
check('adult woman in the Female Ward is accepted', r.status === 200, show(r));
el = await eligFor({ sex: 'Female' });
check('normal female is offered female wards only', el.filter((x) => x.category === 'WARD').every((x) => /^(FW|GW)-/.test(x.room_number)) && el.some((x) => x.room_number === 'FW-2'));

// contagious only
const contagious = await register(admit, { is_contagious: true });
el = (await nurse.get(`/api/rooms/eligible?admission_id=${contagious.admission_id}`)).data;
check('contagious patient is offered only Isolation and Private rooms', cats(el) === 'ISOLATION,PRIVATE', cats(el));
for (const room of ['SP-2', 'MW-2', 'ICU-S2']) {
  r = await assignTo(nurse, contagious.admission_id, room, { confirm_warnings: true, warning_codes: [] });
  check(`contagious patient cannot be placed in ${room}`, blockedWith(r, /contagious/), show(r));
}
r = await assignTo(nurse, contagious.admission_id, 'ISO-1');
check('contagious patient in Isolation is accepted without warnings', r.status === 200, show(r));
const neighbour = await register(admit, { is_contagious: true });
r = await assignTo(nurse, neighbour.admission_id, 'PVT-102');
check('contagious patient in a Private room is accepted (PRIVATE_PERMITTED_FOR_FLAGGED)', r.status === 200, show(r));

// critical only
const critical = await register(admit, { is_critical: true });
el = (await nurse.get(`/api/rooms/eligible?admission_id=${critical.admission_id}`)).data;
check('critical patient is offered only ICU and Private rooms', cats(el) === 'ICU,PRIVATE', cats(el));
for (const room of ['SP-3', 'MW-2', 'ISO-2']) {
  r = await assignTo(nurse, critical.admission_id, room, { confirm_warnings: true, warning_codes: [] });
  check(`critical patient cannot be placed in ${room}`, blockedWith(r, /critical/), show(r));
}
r = await assignTo(nurse, critical.admission_id, 'ICU-S1');
check('critical patient in ICU is accepted without warnings', r.status === 200, show(r));

// both flags: Isolation, ICU, Private candidates, warnings for the two that are not a full fit
const both = await register(admit, { is_contagious: true, is_critical: true });
el = (await nurse.get(`/api/rooms/eligible?admission_id=${both.admission_id}`)).data;
check('contagious and critical patient is offered Isolation, ICU and Private', cats(el) === 'ICU,ISOLATION,PRIVATE', cats(el));
check('both-flag candidates: Private is clean, ICU and Isolation carry a warning', el.filter((x) => x.category === 'PRIVATE').every((x) => x.warnings.length === 0)
  && el.filter((x) => x.category === 'ICU').every((x) => x.warnings.some((w) => w.code === 'CONTAGIOUS_IN_ICU'))
  && el.filter((x) => x.category === 'ISOLATION').every((x) => x.warnings.some((w) => w.code === 'CRITICAL_IN_ISOLATION')));
r = await assignTo(nurse, both.admission_id, 'SP-3', { confirm_warnings: true, warning_codes: [] });
check('both-flag patient cannot be placed in a Semi-Private room', blockedWith(r, /contagious and critical/), show(r));
r = await assignTo(nurse, both.admission_id, 'ISO-2');
check('both-flag patient in Isolation warns CRITICAL_IN_ISOLATION', r.status === 409 && r.data.requires_confirmation === true && codes(r).join() === 'CRITICAL_IN_ISOLATION', show(r));
r = await assignTo(nurse, both.admission_id, 'ICU-T1');
check('both-flag patient in ICU warns CONTAGIOUS_IN_ICU', r.status === 409 && codes(r).join() === 'CONTAGIOUS_IN_ICU', show(r));
r = await assignTo(nurse, both.admission_id, 'ICU-T1', { confirm_warnings: true });
check('confirm without warning codes is rejected', r.status === 409 && r.data.requires_confirmation === true, show(r));
r = await assignTo(nurse, both.admission_id, 'ICU-T1', { confirm_warnings: true, warning_codes: ['SOMETHING_ELSE'] });
check('confirm with the wrong codes is rejected', r.status === 409 && r.data.requires_confirmation === true, show(r));
check('nothing placed by rejected confirms', (await roomByNumber(nurse, 'ICU-T1')).occupied === 0);
r = await assignTo(nurse, both.admission_id, 'ICU-T1', { confirm_warnings: true, warning_codes: ['CONTAGIOUS_IN_ICU'] });
check('exact confirmation succeeds', r.status === 200 && r.data.status === 'ADMITTED', show(r));
r = await assignTo(nurse, (await register(admit, { is_critical: true })).admission_id, 'ICU-T1');
check('critical non-contagious patient next to a contagious one warns', r.status === 409 && codes(r).join() === 'NON_CONTAGIOUS_WITH_CONTAGIOUS', show(r));
const mixed = await register(admit, { is_contagious: true, is_critical: true });
await assignTo(nurse, (await register(admit, { is_critical: true })).admission_id, 'ICU-T2');
r = await assignTo(nurse, mixed.admission_id, 'ICU-T2');
check('two warnings are reported together, sorted', r.status === 409 && codes(r).join() === 'CONTAGIOUS_IN_ICU,CONTAGIOUS_WITH_NON_CONTAGIOUS', show(r));
r = await assignTo(nurse, mixed.admission_id, 'ICU-T2', { confirm_warnings: true, warning_codes: ['CONTAGIOUS_IN_ICU'] });
check('stale confirm missing a warning cannot bypass it', r.status === 409 && codes(r).length === 2, show(r));
r = await assignTo(nurse, mixed.admission_id, 'ICU-T2', { confirm_warnings: true, warning_codes: ['CONTAGIOUS_WITH_NON_CONTAGIOUS', 'CONTAGIOUS_IN_ICU'] });
check('exact two-code confirmation succeeds', r.status === 200, show(r));

// age rule: sex is a hard block, age only warns (under 13 is a kid)
const girl = await register(admit, { sex: 'Female', birth_date: '2019-04-01' });
r = await assignTo(nurse, girl.admission_id, 'FW-2');
check('girl in an adult ward warns WARD_AGE_MISMATCH', r.status === 409 && codes(r).join() === 'WARD_AGE_MISMATCH', show(r));
r = await assignTo(nurse, girl.admission_id, 'BW-1');
check('girl in the Boy Kid Ward is blocked', blockedWith(r, /boy kid ward/), show(r));
r = await assignTo(nurse, girl.admission_id, 'GW-1');
check('girl in the Girl Kid Ward is accepted', r.status === 200, show(r));
const boy = await register(admit, { sex: 'Male', birth_date: '2019-04-01' });
r = await assignTo(nurse, boy.admission_id, 'BW-1');
check('boy in the Boy Kid Ward is accepted', r.status === 200, show(r));
r = await assignTo(nurse, (await register(admit)).admission_id, 'BW-2');
check('adult man in the Boy Kid Ward warns WARD_AGE_MISMATCH', r.status === 409 && codes(r).join() === 'WARD_AGE_MISMATCH', show(r));
for (const old of ['CRITICAL_NOT_ICU', 'NON_CRITICAL_IN_ICU', 'NOT_CONTAGIOUS_IN_ISOLATION', 'CONTAGIOUS_NOT_ISOLATED', 'WARD_MISMATCH']) {
  const all = [...el, ...(await eligFor({ is_critical: true })), ...(await eligFor({}))];
  check(`obsolete warning ${old} is never produced`, !all.some((x) => x.warnings.some((w) => w.code === old)));
}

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
const sp3m = await roomByNumber(nurse, 'SP-3');
r = await nurse.post(`/api/admissions/${crit2.admission_id}/move`, { room_id: sp3m.id, bed_id: sp3m.beds[0].id, confirm_warnings: true, warning_codes: [] });
check('move of a critical patient to Semi-Private is blocked and changes nothing', blockedWith(r, /critical/) && (await roomByNumber(nurse, 'ICU-S3')).occupied === 1 && (await roomByNumber(nurse, 'SP-3')).occupied === 0, show(r));
const fw2 = await roomByNumber(nurse, 'FW-2');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: fw2.id, bed_id: fw2.beds[0].id });
check('move of a male patient to the Female Ward is blocked', blockedWith(r, /sex/), show(r));
const iso2 = await roomByNumber(nurse, 'ISO-2');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: iso2.id, bed_id: iso2.beds[0].id });
check('move of a normal patient to Isolation is blocked', blockedWith(r, /./), show(r));
const pvt105 = await roomByNumber(nurse, 'PVT-105');
r = await nurse.post(`/api/admissions/${crit2.admission_id}/move`, { room_id: pvt105.id, bed_id: pvt105.beds[0].id });
check('move of a critical patient from ICU to Private is allowed without warnings', r.status === 200 && r.data.room_number === 'PVT-105', show(r));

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

// ---- admission history: one episode per admission, with placement trail and move count
const hBody = person();
const h1 = (await admit.post('/api/patients', hBody)).data;
await assignTo(nurse, h1.admission_id, 'SP-4');
const sp5h = await roomByNumber(nurse, 'SP-5');
await nurse.post(`/api/admissions/${h1.admission_id}/move`, { room_id: sp5h.id, bed_id: sp5h.beds[0].id });
r = await nurse.get(`/api/patients/${h1.patient_id}/history`);
check('history of a moved patient: one episode, move_count 1, previous placement listed', r.status === 200 && r.data.length === 1 && r.data[0].move_count === 1
  && r.data[0].previous_placements.length === 1 && r.data[0].previous_placements[0].room_number === 'SP-4' && r.data[0].room_number === 'SP-5', show(r));
await nurse.post(`/api/admissions/${h1.admission_id}/discharge`);
const rd = await admit.post('/api/patients', { ...hBody, confirm_duplicate: true });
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
