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

// ---- duplicates
const base = person({ first_name: 'Dupe', last_name: 'Check', birth_date: '1985-03-02', contact_number: '09175550001' });
r = await admit.post('/api/patients', base);
check('first registration 201', r.status === 201, show(r));
const first = r.data;
r = await admit.post('/api/patients', { ...base, first_name: 'DUPE', last_name: 'check' });
check('same person with open admission: 409 duplicate_active', r.status === 409 && r.data.error === 'duplicate_active', show(r));
r = await admit.post('/api/patients', { ...base, confirm_duplicate: true });
check('duplicate_active cannot be overridden', r.status === 409 && r.data.error === 'duplicate_active', show(r));
r = await admit.post('/api/patients', { ...base, birth_date: '1985-03-03' });
check('same name, different birth date registers normally', r.status === 201 && r.data.patient_id !== first.patient_id, show(r));
r = await admit.post('/api/patients', { ...base, contact_number: '09175550002' });
check('same name, different contact registers normally', r.status === 201 && r.data.patient_id !== first.patient_id, show(r));

// still awaiting: placing and discharging closes the episode
r = await assignTo(nurse, first.admission_id, 'PVT-101');
check('assign the first episode', r.status === 200, show(r));
r = await admit.post('/api/patients', base);
check('still blocked while admitted', r.status === 409 && r.data.error === 'duplicate_active', show(r));
r = await nurse.post(`/api/admissions/${first.admission_id}/discharge`);
check('discharge the first episode', r.status === 200 && r.data.status === 'DISCHARGED', show(r));
r = await admit.post('/api/patients', { ...base, is_stable: false, is_critical: true });
check('discharged match: 409 possible_duplicate warning', r.status === 409 && r.data.warning === 'possible_duplicate' && r.data.requires_confirmation === true && r.data.patient.id === first.patient_id, show(r));
r = await admit.post('/api/patients', { ...base, is_stable: false, is_critical: true, confirm_duplicate: true });
check('confirmed: new admission under the same patient id', r.status === 201 && r.data.patient_id === first.patient_id && r.data.admission_id !== first.admission_id && r.data.existing_patient === true, show(r));
check('admissions count for that patient is 2', r.data.admissions_count === 2, show(r));
check('flags were updated on the patient', r.data.patient.is_critical === true, show(r));
const people = (await nurse.get('/api/patients?q=dupe')).data.filter((p) => p.birth_date === '1985-03-02' && p.contact_number === '09175550001');
check('patient row not duplicated', people.length === 1 && people[0].admissions_count === 2, JSON.stringify(people));

finish();
