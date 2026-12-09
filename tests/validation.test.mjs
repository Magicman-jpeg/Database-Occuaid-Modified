// Registration validation and the duplicate rules.
import { check, finish, login, person, register, assignTo, show } from './helpers.mjs';

const admit = await login('admitting');
const nurse = await login('supervisor');

const bad = async (name, over, field) => {
  const r = await admit.post('/api/patients', person(over));
  check(name, r.status === 422 && r.data.errors && field in r.data.errors, show(r));
};
await bad('digits in first name rejected', { first_name: 'J0hn' }, 'first_name');
await bad('symbols in last name rejected', { last_name: 'Smith!' }, 'last_name');
await bad('missing first name rejected', { first_name: '  ' }, 'first_name');
await bad('name over 60 chars rejected', { last_name: 'a'.repeat(61) }, 'last_name');
await bad('letters in contact rejected', { contact_number: '0917abc4567' }, 'contact_number');
await bad('short contact rejected', { contact_number: '12345' }, 'contact_number');
await bad('missing contact rejected', { contact_number: '' }, 'contact_number');
await bad('future birth date rejected', { birth_date: '2999-01-01' }, 'birth_date');
await bad('impossible birth date rejected', { birth_date: '2020-02-30' }, 'birth_date');
await bad('birth date before 1900 rejected', { birth_date: '1899-12-31' }, 'birth_date');
await bad('missing birth date rejected', { birth_date: undefined }, 'birth_date');
await bad('missing sex rejected', { sex: undefined }, 'sex');
await bad('unknown sex rejected', { sex: 'Other' }, 'sex');
await bad('non-boolean flag rejected', { is_critical: 'maybe' }, 'is_critical');

// condition: Stable / Contagious-Infectious / Critical
const badCond = async (name, over) => {
  const r = await admit.post('/api/patients', person(over));
  check(name, r.status === 422 && r.data.errors && 'condition' in r.data.errors, show(r));
};
await badCond('nothing selected is rejected', { is_stable: false, is_contagious: false, is_critical: false });
await badCond('Stable with Contagious is rejected', { is_stable: true, is_contagious: true });
await badCond('Stable with Critical is rejected', { is_stable: true, is_critical: true });
await badCond('Stable with both flags is rejected', { is_stable: true, is_contagious: true, is_critical: true });
await bad('non-boolean is_stable rejected', { is_stable: 'maybe' }, 'is_stable');
let r = await admit.post('/api/patients', person({ is_stable: undefined, is_contagious: undefined, is_critical: undefined }));
check('a body with no condition at all is rejected', r.status === 422 && 'condition' in r.data.errors, show(r));
for (const [label, over, c, k] of [
  ['Stable', { is_stable: true }, false, false],
  ['Contagious only', { is_stable: false, is_contagious: true }, true, false],
  ['Critical only', { is_stable: false, is_critical: true }, false, true],
  ['Contagious and Critical together', { is_stable: false, is_contagious: true, is_critical: true }, true, true],
]) {
  r = await admit.post('/api/patients', person(over));
  check(`${label} is accepted and persisted`, r.status === 201 && r.data.patient.is_contagious === c && r.data.patient.is_critical === k, show(r));
  const saved = (await nurse.get('/api/patients?q=' + encodeURIComponent(r.data.patient.first_name))).data[0];
  check(`${label} is returned by the patient list`, saved && saved.is_contagious === c && saved.is_critical === k, JSON.stringify(saved));
}

r = await admit.post('/api/patients', {});
check('empty body reports every required field', r.status === 422 && ['first_name', 'last_name', 'birth_date', 'sex', 'contact_number'].every((f) => f in r.data.errors), show(r));

// accepted shapes
for (const [label, over] of [
  ['hyphenated name', { first_name: 'Ana-Maria' }],
  ['name with periods', { first_name: 'Ma. Teresa', last_name: 'Cruz Jr.' }],
  ['apostrophe name', { last_name: "O'Brien" }],
  ['accented name', { first_name: 'José', last_name: 'Muñoz Reyes' }],
]) {
  r = await admit.post('/api/patients', person(over));
  check(`${label} accepted`, r.status === 201, show(r));
}
r = await admit.post('/api/patients', person({ first_name: '  Maria   Cruz ', contact_number: '+63 917 123 4567' }));
check('names are trimmed and whitespace collapsed', r.status === 201 && r.data.patient.first_name === 'Maria Cruz', show(r));
check('+63 contact is normalised to 09XXXXXXXXX', r.data.patient.contact_number === '09171234567', show(r));
for (const [input, out] of [['0917-123-4568', '09171234568'], ['639171234569', '09171234569'], ['(0917) 123 4560', '09171234560']]) {
  r = await admit.post('/api/patients', person({ contact_number: input }));
  check(`contact ${input} -> ${out}`, r.status === 201 && r.data.patient.contact_number === out, show(r));
}
r = await admit.post('/api/patients', person({ sex: 'female', is_critical: true }));
check('sex is case-insensitive, flags kept', r.status === 201 && r.data.patient.sex === 'Female' && r.data.patient.is_critical === true, show(r));

// registration creates the patient and an Awaiting Placement admission, no room
const reg = await register(admit);
check('registration returns AWAITING_PLACEMENT admission', reg.status === 'AWAITING_PLACEMENT' && reg.admissions_count === 1, JSON.stringify(reg));
const list = (await nurse.get('/api/admissions?status=AWAITING_PLACEMENT')).data;
const row = list.find((a) => a.id === reg.admission_id);
check('awaiting admission has no room or bed', row && row.room_id === null && row.bed_id === null && row.room_number === null, JSON.stringify(row));
check('timestamp is Y-m-d H:i:s', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(reg.admitted_at), reg.admitted_at);

{
// ---- duplicate detection: trimmed, case-insensitive first name + last name + birth date. Contact number is ignored.
const WARN = 'A patient with the same name and date of birth already exists. Please verify whether this is an existing patient or a different individual.';
const base = person({ birth_date: '1985-03-02', contact_number: '09175550001' });
r = await admit.post('/api/patients', base);
check('first registration 201 with a Patient ID P-000123 style code (zero-padded numeric id)', r.status === 201 && /^P-\d{6}$/.test(r.data.patient_code) && r.data.patient_code === 'P-' + String(r.data.patient_id).padStart(6, '0') && r.data.patient.patient_code === r.data.patient_code, show(r));
const first = r.data;
const nPatients = async () => (await nurse.get('/api/patients')).data.length;
r = await admit.post('/api/patients', { ...base, first_name: base.first_name + 'x' });
check('same surname and birth date, different first name: no warning, new patient', r.status === 201 && r.data.patient_id !== first.patient_id, show(r));
r = await admit.post('/api/patients', { ...base, birth_date: '1985-03-03' });
check('same first and last name, different birth date: no warning, new patient', r.status === 201 && r.data.patient_id !== first.patient_id, show(r));
r = await admit.post('/api/patients', person({ birth_date: '1985-03-02', contact_number: '09175550001' }));
check('contact number alone (same contact and birth date, different name) is not a duplicate', r.status === 201, show(r));
let n0 = await nPatients();
r = await admit.post('/api/patients', { ...base, first_name: base.first_name.toUpperCase(), last_name: base.last_name.toLowerCase(), contact_number: '09175550002' });
check('exact name and birth date match (case differs, other contact): 409 duplicate_patient with the exact warning text', r.status === 409 && r.data.code === 'duplicate_patient' && r.data.error === WARN && r.data.warning === WARN, show(r));
const m = (r.data.matches || [])[0] || {};
check('the warning lists the match with Patient ID, name, birth date, contact and open-admission flag', r.data.matches.length === 1 && m.patient_id === first.patient_code && m.id === first.patient_id
  && m.first_name === base.first_name && m.last_name === base.last_name && m.birth_date === '1985-03-02' && m.contact_number === base.contact_number && m.has_open_admission === true, JSON.stringify(r.data.matches));
check('the warning creates nothing', (await nPatients()) === n0 && (await admit.get('/api/admissions')).data.filter((x) => x.patient.id === first.patient_id).length === 1);
r = await admit.post('/api/patients', { ...base, first_name: ' ' + base.first_name + '  ' });
check('surrounding spaces do not hide a match', r.status === 409 && r.data.code === 'duplicate_patient', show(r));
r = await admit.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: first.patient_id });
check('existing patient with an open admission: 409 duplicate_active, nothing added', r.status === 409 && r.data.error === 'duplicate_active' && /open admission/.test(r.data.message) && (await nPatients()) === n0, show(r));
r = await admit.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: 999999 });
check('forged existing_patient_id that does not exist is rejected (422)', r.status === 422 && !!r.data.errors.existing_patient_id, show(r));
const other = (await admit.post('/api/patients', person())).data;
n0 = await nPatients();
r = await admit.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: other.patient_id });
check('forged existing_patient_id of an unrelated patient is rejected (422), that patient is untouched', r.status === 422 && !!r.data.errors.existing_patient_id && (await nPatients()) === n0
  && (await admit.get('/api/admissions')).data.filter((x) => x.patient.id === other.patient_id).length === 1, show(r));
r = await admit.post('/api/patients', { ...base, resolution: 'existing' });
check('resolution existing without an id is 422', r.status === 422 && !!r.data.errors.existing_patient_id, show(r));
r = await admit.post('/api/patients', { ...base, resolution: 'merge' });
check('an unknown resolution is 422', r.status === 422 && !!r.data.errors.resolution, show(r));
r = await admit.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: 'abc' });
check('a non-numeric existing_patient_id is 422', r.status === 422, show(r));
n0 = await nPatients();
r = await admit.post('/api/patients', { ...base, contact_number: '09175550004', resolution: 'new', existing_patient_id: first.patient_id });
check('resolution new together with an existing_patient_id is rejected (422 errors.existing_patient_id), nothing created', r.status === 422 && !!r.data.errors.existing_patient_id && (await nPatients()) === n0, show(r));
r = await admit.post('/api/patients', { ...base, contact_number: '09175550004', resolution: 'new', existing_patient_id: other.patient_id });
check('resolution new with the id of an unrelated patient is also rejected (422)', r.status === 422 && !!r.data.errors.existing_patient_id && (await nPatients()) === n0, show(r));
r = await admit.post('/api/patients', { ...base, contact_number: '09175550003', resolution: 'new' });
check('Register as a New Patient while the match is admitted: new, distinct patient id, new admission', r.status === 201 && r.data.patient_id !== first.patient_id && r.data.patient_code !== first.patient_code && r.data.existing_patient === false && r.data.admissions_count === 1, show(r));
const second = r.data;
r = await assignTo(nurse, first.admission_id, 'PVT-101');
check('assign the first episode', r.status === 200, show(r));
r = await nurse.post(`/api/admissions/${first.admission_id}/discharge`);
check('discharge the first episode', r.status === 200 && r.data.status === 'DISCHARGED', show(r));
r = await admit.post('/api/patients', base);
check('multiple matches are all listed, with and without an open admission', r.status === 409 && r.data.matches.length === 2
  && r.data.matches.find((x) => x.id === first.patient_id).has_open_admission === false && r.data.matches.find((x) => x.id === second.patient_id).has_open_admission === true
  && r.data.matches[0].id < r.data.matches[1].id, show(r));
r = await admit.post('/api/patients', { ...base, resolution: 'existing', existing_patient_id: second.patient_id });
check('choosing a listed patient who has an open admission is rejected (409)', r.status === 409 && r.data.error === 'duplicate_active', show(r));
n0 = await nPatients();
r = await admit.post('/api/patients', { ...base, contact_number: '09175550009', sex: 'Female', first_name: base.first_name.toUpperCase(), is_stable: false, is_critical: true, resolution: 'existing', existing_patient_id: first.patient_id });
check('Select an Existing Patient: same patient id, a new admission, count 2', r.status === 201 && r.data.patient_id === first.patient_id && r.data.patient_code === first.patient_code && r.data.admission_id !== first.admission_id
  && r.data.admissions_count === 2 && r.data.existing_patient === true && (await nPatients()) === n0, show(r));
check('existing: contact, sex and condition flags come from the form; name and birth date are never changed', r.data.patient.contact_number === '09175550009' && r.data.patient.sex === 'Female' && r.data.patient.is_critical === true
  && r.data.patient.first_name === base.first_name && r.data.patient.last_name === base.last_name && r.data.patient.birth_date === '1985-03-02', show(r));
const eps = (await nurse.get(`/api/patients/${first.patient_id}/history`)).data;
check('the first episode is kept: two episodes, the first Discharged', eps.length === 2 && eps[0].status === 'DISCHARGED' && eps[0].admission_id === first.admission_id && eps[1].status === 'AWAITING_PLACEMENT', JSON.stringify(eps.map((e) => e.status)));
const rows = (await nurse.get('/api/patients')).data;
check('Patients list carries the Patient ID, one row per patient', rows.filter((x) => x.id === first.patient_id).length === 1 && rows.find((x) => x.id === first.patient_id).patient_code === first.patient_code);
const idsBefore = rows.map((x) => x.id);
r = await admit.post('/api/patients', { ...base, contact_number: base.contact_number, sex: base.sex, resolution: 'new' });
check('Register as a New Patient with every field identical: a separate record, no merge or overwrite', r.status === 201 && !idsBefore.includes(r.data.patient_id) && r.data.admissions_count === 1, show(r));
const third = r.data;
const rows2 = (await nurse.get('/api/patients')).data;
check('the earlier patients keep their own data after the identical new registration', rows2.length === idsBefore.length + 1 && rows2.find((x) => x.id === first.patient_id).contact_number === '09175550009' && rows2.find((x) => x.id === second.patient_id).contact_number === '09175550003');
r = await admit.post('/api/patients', { ...base, resolution: 'new', first_name: base.first_name.toUpperCase() });
check('new resolution always creates a patient, even while open matches exist', r.status === 201 && ![first.patient_id, second.patient_id, third.patient_id].includes(r.data.patient_id), show(r));
r = await admit.post('/api/patients', base);
check('three or more matches are all listed', r.status === 409 && r.data.matches.length === 4 && r.data.matches.map((x) => x.id).join() === [...r.data.matches.map((x) => x.id)].sort((a, b) => a - b).join(), show(r));
r = await admit.post('/api/patients', person({ resolution: 'existing', existing_patient_id: first.patient_id }));
check('resolution existing with no matching name is 422 (cannot attach a new name to an old id)', r.status === 422, show(r));
r = await admit.post('/api/patients', person({ resolution: 'new' }));
check('resolution new with no duplicate registers normally', r.status === 201, show(r));
}

finish();
