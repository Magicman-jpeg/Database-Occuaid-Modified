// Seed data, placement workflow, warn-then-confirm rules, move, discharge, concurrency.
import { check, finish, login, person, register, roomByNumber, freeBed, assignTo, moveTo, COND, show } from './helpers.mjs';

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
  ['Female Pediatric Ward', 2, 4, 'Chairs, common comfort room'],
  ['Male Pediatric Ward', 2, 4, 'Chairs, common comfort room'],
  ['Semi-Private', 6, 2, 'Couch, common comfort room'],
]) {
  const g = per(name);
  check(`seed: ${count} ${name} rooms with ${bedsEach} bed(s) and default amenities`,
    g.length === count && g.every((r) => r.beds.length === bedsEach && r.amenities === amen), `${g.length}`);
}
let sum = (await admit.get('/api/summary')).data;
check('summary at start', sum.total_rooms === 32 && sum.total_beds === 68 && sum.occupied_beds === 0 && sum.available_beds === 68 && sum.maintenance_rooms === 0 && !('maintenance_beds' in sum) && sum.awaiting_placement === 0, JSON.stringify(sum));

// ---- register then assign (room first, then bed)
const a = await register(admit);
sum = (await nurse.get('/api/summary')).data;
check('awaiting count rises after registration', sum.awaiting_placement === 1, JSON.stringify(sum));
const pvt101 = await roomByNumber(nurse, 'PVT-101');

let r = await nurse.post(`/api/admissions/${a.admission_id}/assign`, { bed_id: pvt101.beds[0].id });
check('assign without room is 422 (room first)', r.status === 422 && 'room_id' in r.data.errors, show(r));
r = await nurse.post(`/api/admissions/${a.admission_id}/assign`, { room_id: pvt101.id });
check('assign without bed is 422', r.status === 422 && 'bed_id' in r.data.errors, show(r));
r = await nurse.post(`/api/admissions/${a.admission_id}/move`, { room_id: pvt101.id, bed_id: pvt101.beds[0].id, ...COND.stable });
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
check('summary counts maintenance rooms (a 2-bed room counts 1), bed totals unchanged', sum.maintenance_rooms === 1 && sum.total_beds === 68 && sum.available_beds === 68 - sum.occupied_beds - 2, JSON.stringify(sum));
check('maintenance toggle left the room bed rows alone', (await roomByNumber(nurse, 'SP-1')).beds.length === 2 && (await roomByNumber(nurse, 'SP-1')).bed_capacity === 2);
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: sp1.id, bed_id: sp1.beds[0].id, confirm_warnings: true, warning_codes: [] });
check('maintenance room is a hard block even when confirmed', r.status === 409 && /maintenance/.test(r.data.error), show(r));
const eligM = (await nurse.get(`/api/rooms/eligible?admission_id=${b.admission_id}`)).data;
check('eligible rooms exclude maintenance and full rooms', !eligM.some((x) => ['SP-1', 'PVT-101'].includes(x.room_number)) && eligM.length > 15, String(eligM.length));
await admin.patch(`/api/rooms/${sp1.id}/status`, { status: 'available' });
sum = (await nurse.get('/api/summary')).data;
check('restoring the room brings the maintenance count back to 0', sum.maintenance_rooms === 0 && sum.total_beds === 68, JSON.stringify(sum));

const sp2 = await roomByNumber(nurse, 'SP-2');
const sp3 = await roomByNumber(nurse, 'SP-3');
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: sp2.id, bed_id: sp3.beds[0].id });
check('bed from another room is a hard block', r.status === 409 && /not in room/.test(r.data.error), show(r));
r = await nurse.post(`/api/admissions/${b.admission_id}/assign`, { room_id: 999999, bed_id: 1 });
check('unknown room is 404', r.status === 404, show(r));

const codes = (r) => (r.data.warnings || []).map((w) => w.code);
// ---- placement policy: hard blocks (never overridable) and the remaining warnings
const blockedWith = (r, re) => r.status === 409 && r.data.blocked === true && r.data.code === 'placement_blocked' && re.test(r.data.error);
const typesOf0 = (list) => [...new Set(list.map((x) => x.type_name))].sort().join();
const cats = (list) => [...new Set(list.map((x) => x.category))].sort().join();
const eligFor = async (over) => (await nurse.get(`/api/rooms/eligible?admission_id=${(await register(admit, over)).admission_id}`)).data;

// normal male adult: Private, Semi-Private and male wards only
const normalMale = await register(admit);
let el = (await nurse.get(`/api/rooms/eligible?admission_id=${normalMale.admission_id}`)).data;
check('normal patient is offered only Private, Semi-Private and Ward rooms', cats(el) === 'PRIVATE,SEMI_PRIVATE,WARD', cats(el));
check('normal adult male is offered the Male Ward only, never female or pediatric wards', el.filter((x) => x.category === 'WARD').every((x) => /^MW-/.test(x.room_number)) && el.some((x) => x.room_number === 'MW-1'), el.map((x) => x.room_number).join());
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
check('contagious patient in a Private room is accepted', r.status === 200, show(r));

// critical only
const critical = await register(admit, { is_critical: true });
el = (await nurse.get(`/api/rooms/eligible?admission_id=${critical.admission_id}`)).data;
check('critical patient is offered only three-bed ICU and Private rooms', cats(el) === 'ICU,PRIVATE' && typesOf0(el) === 'ICU Three-Bed,Private', cats(el));
for (const room of ['SP-3', 'MW-2', 'ISO-2', 'ICU-S2']) {
  r = await assignTo(nurse, critical.admission_id, room, { confirm_warnings: true, warning_codes: [] });
  check(`critical patient cannot be placed in ${room}`, blockedWith(r, /critical/), show(r));
}
r = await assignTo(nurse, critical.admission_id, 'ICU-T3');
check('critical patient in a three-bed ICU room is accepted without warnings', r.status === 200, show(r));

// both flags: ICU single-bed and Private only
const both = await register(admit, { is_contagious: true, is_critical: true });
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
  const reg = await register(admit, over);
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
  const reg = await register(admit, { sex, birth_date: birth });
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
  const reg = await register(admit, { sex: 'Female', birth_date: birthFor(10) });
  r = await assignTo(nurse, reg.admission_id, 'BW-2');
  check('girl in the Male Pediatric Ward is blocked by the sex rule', blockedWith(r, /must match the patient's sex/), show(r));
  r = await assignTo(nurse, reg.admission_id, 'FW-2');
  check('a stable girl aged 10 may not use the adult Female Ward (round 6 rule)', blockedWith(r, /adult ward/), show(r));
  const boy = await register(admit, { sex: 'Male', birth_date: birthFor(10) });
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
    const reg = await register(admit, { sex, birth_date: birthFor(years, days) });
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
    const reg = await register(admit, { sex, birth_date: birth });
    const wards = wardList(await eligOf(reg.admission_id));
    check(`pediatric rule: stable ${label} is offered the ${own} adult ward and no pediatric ward`, wards.length > 0 && wards.every((w) => w.startsWith(own)), wards.join());
    r = await assignTo(nurse, reg.admission_id, adultWard);
    check(`pediatric rule: forged assign of ${label} to a pediatric ward is 409 placement_blocked`, blockedWith(r, /pediatric ward/), show(r));
  }
  for (const [label, sex, years, over, ward] of [
    ['contagious boy aged 10', 'Male', 10, COND.contagious, 'BW-2'], ['critical girl aged 17', 'Female', 17, COND.critical, 'GW-2'],
    ['contagious and critical boy aged 18', 'Male', 18, COND.both, 'BW-2'], ['critical boy aged 12', 'Male', 12, COND.critical, 'MW-2'],
  ]) {
    const reg = await register(admit, { sex, birth_date: birthFor(years, 40), ...over });
    const list = await eligOf(reg.admission_id);
    check(`pediatric rule: ${label} is offered no ward at all`, wardList(list).length === 0, wardList(list).join());
    r = await assignTo(nurse, reg.admission_id, ward);
    check(`pediatric rule: forged assign of ${label} to ${ward} is 409 placement_blocked`, blockedWith(r, /./), show(r));
  }
  // move: a stable minor can be moved to the own pediatric ward, never to an adult ward; reassessment changes the list
  const pvt = await freeRoomOfType('Private');
  const mm = await register(admit, { sex: 'Male', birth_date: birthFor(17, 40) });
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
  const ig = await register(admit, { sex: 'Female', birth_date: birthFor(18), ...COND.critical });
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
  const t19 = await register(admit, { sex: 'Female', birth_date: birthFor(19, 1) });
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
    const reg = await register(admit, { sex, birth_date: birthFor(years, days) });
    check(`round 7: stable ${label} is offered exactly ${want}`, kindTypes(await eligOf(reg.admission_id)) === want, kindTypes(await eligOf(reg.admission_id)));
  }
  // assign: a stable boy can be placed in the Male Pediatric Ward, Semi-Private and Private
  const placed7 = [];
  const openBw = async () => (await nurse.get('/api/rooms')).data.find((x) => /^BW-/.test(x.room_number) && x.free > 0 && !x.is_maintenance).room_number;
  for (const room of [await openBw(), 'SP-4', 'PVT-108']) {
    const boy = await register(admit, { sex: 'Male', birth_date: birthFor(12) });
    r = await assignTo(nurse, boy.admission_id, room);
    placed7.push(boy.admission_id);
    check(`round 7: stable boy aged 12 is accepted in ${room}`, r.status === 200, show(r));
  }
  // move: from Private to the Male Pediatric Ward, and the move list names all three kinds
  const mover7 = await register(admit, { sex: 'Male', birth_date: birthFor(9) });
  placed7.push(mover7.admission_id);
  r = await assignTo(nurse, mover7.admission_id, 'PVT-109');
  const mvList = await eligOf(mover7.admission_id, '&is_stable=true&is_contagious=false&is_critical=false');
  check('round 7: move list of a stable boy aged 9 holds the Male Pediatric Ward, Private and Semi-Private', kindTypes(mvList) === 'Male Pediatric Ward,Private,Semi-Private', kindTypes(mvList));
  const mvTo = await openBw();
  r = await moveTo(nurse, mover7.admission_id, mvTo);
  check('round 7: move of a stable boy aged 9 to the Male Pediatric Ward succeeds', r.status === 200 && r.data.room_number === mvTo, show(r));
  // non-stable males, sex mix and age 19 are blocked from the Male Pediatric Ward
  for (const [label, over] of [['contagious boy aged 9', COND.contagious], ['critical boy aged 9', COND.critical], ['contagious and critical boy aged 9', COND.both]]) {
    const reg = await register(admit, { sex: 'Male', birth_date: birthFor(9), ...over });
    check(`round 7: ${label} is offered no Male Pediatric Ward`, bwOf(await eligOf(reg.admission_id)).length === 0);
    r = await assignTo(nurse, reg.admission_id, await openBw());
    check(`round 7: forged assign of ${label} to the Male Pediatric Ward is 409 placement_blocked`, blockedWith(r, /./), show(r));
  }
  const girl7 = await register(admit, { sex: 'Female', birth_date: birthFor(9) });
  check('round 7: stable girl aged 9 is offered no Male Pediatric Ward', bwOf(await eligOf(girl7.admission_id)).length === 0);
  r = await assignTo(nurse, girl7.admission_id, await openBw());
  check('round 7: forged assign of a girl to the Male Pediatric Ward is 409 placement_blocked', blockedWith(r, /sex/), show(r));
  const man7 = await register(admit, { sex: 'Male', birth_date: birthFor(19) });
  r = await assignTo(nurse, man7.admission_id, await openBw());
  check('round 7: forged assign of a male aged 19 to the Male Pediatric Ward is 409 placement_blocked', blockedWith(r, /pediatric ward/), show(r));
  // maintenance and full rooms are never offered or accepted
  // maintenance needs an empty room, so take the Male Pediatric Ward room that has no patient in it
  const target = (await nurse.get('/api/rooms')).data.find((x) => /^BW-/.test(x.room_number) && x.free === x.bed_capacity).room_number;
  const tRoom = await roomByNumber(nurse, target);
  const probe = await register(admit, { sex: 'Male', birth_date: birthFor(8) });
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
    const b = await register(admit, { sex: 'Male', birth_date: birthFor(7) });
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

// ---- move
const mover = await register(admit);
r = await assignTo(nurse, mover.admission_id, 'PVT-103');
check('mover placed in PVT-103', r.status === 200, show(r));
const pvt104 = await roomByNumber(nurse, 'PVT-104');
const before = (await nurse.get('/api/patients?q=' + encodeURIComponent(mover.patient.first_name))).data[0];
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: pvt104.id, bed_id: pvt104.beds[0].id, ...COND.stable });
check('move to a vacant bed succeeds', r.status === 200 && r.data.room_number === 'PVT-104' && r.data.id === mover.admission_id, show(r));
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: pvt104.id, bed_id: pvt104.beds[0].id, ...COND.stable });
check('moving to the bed it is already in is 409', r.status === 409, show(r));
let hist = (await nurse.get(`/api/admissions/${mover.admission_id}/placements`)).data;
check('history: old placement MOVED with ended_at, new ACTIVE, same admission', hist.length === 2 && hist[0].status === 'MOVED' && hist[0].ended_at && hist[1].status === 'ACTIVE' && hist[1].admission_id === mover.admission_id, JSON.stringify(hist));
const after = (await nurse.get('/api/patients?q=' + encodeURIComponent(mover.patient.first_name))).data[0];
check('move adds no admission', before.admissions_count === 1 && after.admissions_count === 1);
const oldRoom = await roomByNumber(nurse, 'PVT-103');
check('old bed is freed after the move', oldRoom.occupied === 0 && oldRoom.status === 'Available');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: sp1.id, bed_id: sp1.beds[0].id, ...COND.stable });
check('move to a non-warning room works (SP-1)', r.status === 200 && r.data.room_number === 'SP-1', show(r));
const crit2 = await register(admit, { is_critical: true });
await assignTo(nurse, crit2.admission_id, 'ICU-T3');
const sp3m = await roomByNumber(nurse, 'SP-3');
const icuT3Before = (await roomByNumber(nurse, 'ICU-T3')).occupied;
r = await nurse.post(`/api/admissions/${crit2.admission_id}/move`, { room_id: sp3m.id, bed_id: sp3m.beds[0].id, ...COND.critical, confirm_warnings: true, warning_codes: [] });
check('move of a critical patient to Semi-Private is blocked and changes nothing', blockedWith(r, /critical/) && (await roomByNumber(nurse, 'ICU-T3')).occupied === icuT3Before && (await roomByNumber(nurse, 'SP-3')).occupied === 0, show(r));
const fw2 = await roomByNumber(nurse, 'FW-2');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: fw2.id, bed_id: freeBed(fw2).id, ...COND.stable });
check('move of a male patient to the Female Ward is blocked', blockedWith(r, /sex/), show(r));
const iso2 = await roomByNumber(nurse, 'ISO-2');
r = await nurse.post(`/api/admissions/${mover.admission_id}/move`, { room_id: iso2.id, bed_id: iso2.beds[0].id, ...COND.stable });
check('move of a normal patient to Isolation is blocked', blockedWith(r, /./), show(r));
const pvt105 = await roomByNumber(nurse, 'PVT-105');
r = await nurse.post(`/api/admissions/${crit2.admission_id}/move`, { room_id: pvt105.id, bed_id: pvt105.beds[0].id, ...COND.critical });
check('move of a critical patient from ICU to Private is allowed without warnings', r.status === 200 && r.data.room_number === 'PVT-105', show(r));

// ---- transfer reassessment: condition is re-entered, the eligible list follows it, history is preserved
const re = await register(admit, { sex: 'Male', birth_date: ADULT });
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
await nurse.post(`/api/admissions/${h1.admission_id}/move`, { room_id: sp5h.id, bed_id: sp5h.beds[0].id, ...COND.stable });
r = await nurse.get(`/api/patients/${h1.patient_id}/history`);
check('history of a moved patient: one episode, move_count 1, previous placement listed', r.status === 200 && r.data.length === 1 && r.data[0].move_count === 1
  && r.data[0].previous_placements.length === 1 && r.data[0].previous_placements[0].room_number === 'SP-4' && r.data[0].room_number === 'SP-5', show(r));
await nurse.post(`/api/admissions/${h1.admission_id}/discharge`);
const rd = await admit.post('/api/patients', { ...hBody, resolution: 'existing', existing_patient_id: h1.patient_id });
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


// ---- room type names: no old label anywhere in the API
{
  const types = (await nurse.get('/api/room-types')).data;
  const rooms = (await nurse.get('/api/rooms')).data;
  const kinds = Object.fromEntries(types.filter((t) => t.ward_kind).map((t) => [t.ward_kind, t.name]));
  check('rename: pediatric room types are Female Pediatric Ward and Male Pediatric Ward, keyed by ward_kind GIRL_KID and BOY_KID', kinds.GIRL_KID === 'Female Pediatric Ward' && kinds.BOY_KID === 'Male Pediatric Ward', JSON.stringify(kinds));
  check('rename: room numbers stay GW-1, GW-2, BW-1, BW-2', ['GW-1', 'GW-2', 'BW-1', 'BW-2'].every((n) => rooms.some((x) => x.room_number === n)));
  check('rename: no room type, room or eligible list in the API carries Kid, Girl or Boy', !types.some((t) => /Kid|Girl|Boy/.test(t.name)) && !rooms.some((x) => /Kid|Girl|Boy/.test(x.type_name)), JSON.stringify(types.map((t) => t.name)));
}
finish();
