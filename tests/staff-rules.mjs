// Staff registration, approval and audit-trail rules, written once and run against all three layers:
// the PHP API (tests/staff.test.mjs), the in-browser store (tests/store.test.mjs) and the shared handler
// (tests/shared.test.mjs). A client is { get, post, patch, del } resolving to { status, data }.
//
// ctx: { check, show, anon(), login(role), demo (true when Reset/Load/Quick Tap are allowed), label }

const MESSAGE = 'Your registration was submitted. An Administrative Officer must approve it before you can sign in.';
const letters = (n) => { let s = ''; do { s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } while (n > 0); return s; };

export async function staffRules(ctx) {
  const { check, show, anon, login, demo, label } = ctx;
  const L = (t) => `${label}: ${t}`;
  const admin = await login('admin');
  const nurse = await login('supervisor');
  const admitting = await login('admitting');

  let n = Number(ctx.start || 0);
  const uniq = () => String(++n).padStart(4, '0');
  const body = (over = {}) => {
    const t = uniq();
    return {
      full_name: 'Maria Santos', username: `reg${t}`, email: `reg${t}@occuaid-hospital.ph`, employee_id: `EMP-2027-${t}`,
      password: 'Str0ng!Passw0rd', role: 'admitting_staff', gov_id_type: 'PhilHealth', gov_id_number: '123456789012', ...over,
    };
  };
  const staff = async () => (await admin.get('/api/admin/staff')).data;
  const audit = async (q = '') => (await admin.get(`/api/audit-log?limit=200${q}`)).data;
  const lastId = async () => {
    const r = (await admin.get('/api/audit-log?limit=1')).data;
    return r.length ? r[0].id : 0;
  };
  /** Rows an action added: run fn, then read everything newer than the last id. */
  async function added(fn) {
    const since = await lastId();
    const res = await fn();
    const rows = (await admin.get(`/api/audit-log?limit=200&since_id=${since}`)).data;
    return { res, rows };
  }
  const futureYear = new Date().getFullYear() + 3;

  // ---------------------------------------------------------------- validation, one rule at a time
  const before = (await staff()).length;
  const bad = [
    ['an empty body', null, 'employee_id'],
    ['employee id without the EMP-YYYY-NNNN shape', { employee_id: 'EMP-26-1' }, 'employee_id'],
    ['employee id with letters in the number', { employee_id: 'EMP-2027-12AB' }, 'employee_id'],
    ['a personal email domain', { email: 'nurse@gmail.com' }, 'email'],
    ['a look-alike email domain', { email: 'nurse@occuaid-hospital.ph.evil.com' }, 'email'],
    ['no email', { email: '' }, 'email'],
    ['a password shorter than 10', { password: 'Ab1!xyz' }, 'password'],
    ['a password without a symbol', { password: 'Abcdefghij12' }, 'password'],
    ['a password without an upper case letter', { password: 'abcdefghij1!' }, 'password'],
    ['a password without a digit', { password: 'Abcdefghij!!' }, 'password'],
    ['a username that is too short', { username: 'ab' }, 'username'],
    ['a username with spaces', { username: 'two words' }, 'username'],
    ['an unknown role', { role: 'janitor' }, 'role'],
    ['a name with digits', { full_name: 'Maria 3' }, 'full_name'],
    ['a Supervisor Nurse without a PRC license', { role: 'supervisor_nurse' }, 'prc_license_no'],
    ['a Supervisor Nurse with a 6-digit PRC license', { role: 'supervisor_nurse', prc_license_no: '123456', prc_expiry_date: `${futureYear}-01-01` }, 'prc_license_no'],
    ['a Supervisor Nurse with an 8-digit PRC license', { role: 'supervisor_nurse', prc_license_no: '12345678', prc_expiry_date: `${futureYear}-01-01` }, 'prc_license_no'],
    ['a PRC license with letters', { role: 'supervisor_nurse', prc_license_no: '12345A7', prc_expiry_date: `${futureYear}-01-01` }, 'prc_license_no'],
    ['a Supervisor Nurse without an expiry date', { role: 'supervisor_nurse', prc_license_no: '1234567' }, 'prc_expiry_date'],
    ['an expired PRC license', { role: 'supervisor_nurse', prc_license_no: '1234567', prc_expiry_date: '2020-01-01' }, 'prc_expiry_date'],
    ['an impossible expiry date', { role: 'supervisor_nurse', prc_license_no: '1234567', prc_expiry_date: `${futureYear}-02-31` }, 'prc_expiry_date'],
    ['an expiry date in the wrong format', { role: 'supervisor_nurse', prc_license_no: '1234567', prc_expiry_date: '12/31/2099' }, 'prc_expiry_date'],
    ['a PRC license on another role without an expiry', { prc_license_no: '1234567' }, 'prc_expiry_date'],
    ['no government ID type', { gov_id_type: '' }, 'gov_id_type'],
    ['an unknown government ID type', { gov_id_type: 'Library Card' }, 'gov_id_type'],
    ['a PhilHealth number of 11 digits', { gov_id_type: 'PhilHealth', gov_id_number: '12345678901' }, 'gov_id_number'],
    ['a PhilHealth number with letters', { gov_id_type: 'PhilHealth', gov_id_number: '12345678901A' }, 'gov_id_number'],
    ['an SSS number of 9 digits', { gov_id_type: 'SSS', gov_id_number: '123456789' }, 'gov_id_number'],
    ['a Pag-IBIG number of 11 digits', { gov_id_type: 'Pag-IBIG', gov_id_number: '12345678901' }, 'gov_id_number'],
    ['a TIN of 10 digits', { gov_id_type: 'TIN', gov_id_number: '1234567890' }, 'gov_id_number'],
    ['a Passport number that is too short', { gov_id_type: 'Passport', gov_id_number: 'AB123' }, 'gov_id_number'],
    ['a National ID with symbols', { gov_id_type: 'National ID', gov_id_number: '!!!!!!!!' }, 'gov_id_number'],
    ["a Driver's License number that is too long", { gov_id_type: "Driver's License", gov_id_number: 'A'.repeat(21) }, 'gov_id_number'],
    ['no government ID number', { gov_id_number: '' }, 'gov_id_number'],
    ['a badge UID that is not hex', { badge_rfid_uid: 'not-a-badge' }, 'badge_rfid_uid'],
  ];
  for (const [what, over, field] of bad) {
    const r = await anon().post('/api/register', over === null ? {} : body(over));
    check(L(`register refuses ${what} (422 on ${field})`), r.status === 422 && !!r.data.errors && !!r.data.errors[field], show(r));
  }
  check(L('refused registrations created no account'), (await staff()).length === before);

  // ---------------------------------------------------------------- accepted shapes
  const good = [
    ['a TIN of 9 digits', { gov_id_type: 'TIN', gov_id_number: '123456789' }],
    ['a hyphenated SSS number', { gov_id_type: 'SSS', gov_id_number: '12-3456789-0' }],
  ];
  const accepted = [];
  for (const [what, over] of good) {
    const o = body(over);
    const r = await anon().post('/api/register', o);
    check(L(`register accepts ${what}`), r.status === 201 && r.data.status === 'pending', show(r));
    accepted.push(o);
  }
  const sup = body({ role: 'supervisor_nurse', prc_license_no: '7654321', prc_expiry_date: `${futureYear}-12-31`, gov_id_type: 'Passport', gov_id_number: 'p1234567a', two_factor_enabled: true });
  let r = await anon().post('/api/register', sup);
  check(L('a Supervisor Nurse with a 7-digit PRC license and a future expiry is accepted'), r.status === 201, show(r));
  check(L('the response is the fixed message, status pending, and has no password or hash'),
    r.data.message === MESSAGE && r.data.status === 'pending' && !/password|hash|salt/i.test(JSON.stringify(r.data)), show(r));

  // ---------------------------------------------------------------- uniqueness
  const dup = async (what, over, field) => {
    const x = await anon().post('/api/register', body(over));
    check(L(`register refuses a duplicate ${what} (409 on ${field})`), x.status === 409 && !!x.data.errors && !!x.data.errors[field], show(x));
  };
  await dup('username', { username: sup.username.toUpperCase() }, 'username');
  await dup('username of a seeded account', { username: 'admin' }, 'username');
  await dup('email in another case', { email: sup.email.toUpperCase() }, 'email');
  await dup('email of a seeded account', { email: 'admin@occuaid-hospital.ph' }, 'email');
  await dup('employee id', { employee_id: sup.employee_id }, 'employee_id');
  await dup('employee id of a seeded account', { employee_id: 'EMP-2026-0001' }, 'employee_id');
  const badgeBody = body({ badge_rfid_uid: '04:aa:bb:cc:01' });
  r = await anon().post('/api/register', badgeBody);
  check(L('a badge UID is normalised and accepted'), r.status === 201, show(r));
  await dup('badge UID', { badge_rfid_uid: '04AABBCC01' }, 'badge_rfid_uid');

  // ---------------------------------------------------------------- admin only
  for (const [who, c] of [['admitting staff', admitting], ['supervisor nurse', nurse]]) {
    check(L(`${who} cannot list staff (403)`), (await c.get('/api/admin/staff')).status === 403);
  }
  check(L('an anonymous caller cannot list staff (401)'), (await anon().get('/api/admin/staff')).status === 401);
  const list = await staff();
  const supRow = list.find((x) => x.employee_id === sup.employee_id);
  check(L('the list shows pending registrations first'), list[0].status === 'pending' && list.some((x) => x.status === 'active'), JSON.stringify(list.map((x) => x.status)));
  check(L('the pending row has no password material and the gov ID is masked to its last 4'),
    !!supRow && supRow.status === 'pending' && supRow.is_active === false && supRow.gov_id_masked.endsWith('567A') && !/P1234567A/i.test(supRow.gov_id_masked) && supRow.gov_id_masked.startsWith('*')
    && !/password|hash|salt|gov_id_number/i.test(JSON.stringify(list)), JSON.stringify(supRow));
  check(L('the full government ID never appears in the staff list'), !JSON.stringify(list).includes('123456789012') && !JSON.stringify(list).toUpperCase().includes('P1234567A'));
  check(L('two-factor is kept as a stored flag'), supRow.two_factor_enabled === true);
  check(L('the list can be filtered to pending'), (await admin.get('/api/admin/staff?status=pending')).data.every((x) => x.status === 'pending'));
  for (const [who, c] of [['admitting staff', admitting], ['supervisor nurse', nurse], ['an anonymous caller', anon()]]) {
    const a = await c.post(`/api/admin/staff/${supRow.id}/approve`);
    const j = await c.post(`/api/admin/staff/${supRow.id}/reject`);
    check(L(`${who} cannot approve or reject`), [401, 403].includes(a.status) && a.status === j.status, `${a.status} ${j.status}`);
  }
  check(L('after those refusals the account is still pending'), (await staff()).find((x) => x.id === supRow.id).status === 'pending');

  // ---------------------------------------------------------------- a pending account cannot sign in, and the attempt counts toward the lock
  const generic = (await anon().post('/api/auth/login', { username: 'nobody-here', password: 'Wrong-pass1!' })).data.error;
  const t = anon();
  const first = await t.post('/api/auth/login', { username: sup.username, password: sup.password });
  check(L('a pending account gets the same generic 401 as a wrong password'), first.status === 401 && first.data.error === generic && first.data.error === 'Invalid username or password.', show(first));
  const byEmail = await t.post('/api/auth/login', { username: sup.email, password: sup.password });
  check(L('and by email too'), byEmail.status === 401 && byEmail.data.error === generic, show(byEmail));
  check(L('a pending account has no session'), (await t.get('/api/auth/me')).status === 401);
  let last = byEmail;
  for (let i = 0; i < 3; i++) last = await t.post('/api/auth/login', { username: sup.username, password: sup.password });
  check(L('the fifth attempt on a pending account hits the sign-in lock (429)'), last.status === 429 && last.data.retry_after_seconds >= 1, show(last));
  const rejectedLogin = await anon().post('/api/auth/login', { username: sup.username, password: sup.password });
  check(L('and the lock also holds the right password'), rejectedLogin.status === 429, show(rejectedLogin));

  // ---------------------------------------------------------------- approve, then the account signs in
  const target = accepted[0];
  const targetRow = (await staff()).find((x) => x.employee_id === target.employee_id);
  const pendingTry = await anon().post('/api/auth/login', { username: target.username, password: target.password });
  check(L('the account to approve cannot sign in yet'), pendingTry.status === 401, show(pendingTry));
  let o = await added(() => admin.post(`/api/admin/staff/${targetRow.id}/approve`));
  check(L('approve: 200 and the account is active'), o.res.status === 200 && o.res.data.status === 'active' && o.res.data.is_active === true, show(o.res));
  check(L('approve: exactly one APPROVE_STAFF audit row naming the employee id'),
    o.rows.length === 1 && o.rows[0].action_type === 'APPROVE_STAFF' && o.rows[0].username === 'admin' && o.rows[0].detail.includes(target.employee_id) && o.rows[0].target_entity.includes(target.employee_id), JSON.stringify(o.rows));
  const fresh = anon();
  r = await fresh.post('/api/auth/login', { username: target.email, password: target.password });
  check(L('approved account signs in with its own password'), r.status === 200 && r.data.user.username === target.username && r.data.user.role === 'admitting_staff' && r.data.user.employee_id === target.employee_id, show(r));
  check(L('the approved admitting account can read the audit log (every role can)'), (await fresh.get('/api/audit-log')).status === 200);
  o = await added(() => admin.post(`/api/admin/staff/${targetRow.id}/approve`));
  check(L('approving twice is refused (409) and writes no audit row'), o.res.status === 409 && o.rows.length === 0, show(o.res));
  o = await added(() => admin.post(`/api/admin/staff/${targetRow.id}/reject`));
  check(L('rejecting an active account is refused (409) and writes no audit row'), o.res.status === 409 && o.rows.length === 0, show(o.res));
  check(L('approve of an unknown id is 404'), (await admin.post('/api/admin/staff/999999/approve')).status === 404);
  check(L('approve of a bad id is 400'), (await admin.post('/api/admin/staff/abc/approve')).status === 400);

  // ---------------------------------------------------------------- reject
  const rej = accepted[1];
  const rejRow = (await staff()).find((x) => x.employee_id === rej.employee_id);
  o = await added(() => admin.post(`/api/admin/staff/${rejRow.id}/reject`));
  check(L('reject: 200 and the account is gone from the list'), o.res.status === 200 && !(await staff()).some((x) => x.employee_id === rej.employee_id), show(o.res));
  check(L('reject: exactly one REJECT_STAFF audit row'), o.rows.length === 1 && o.rows[0].action_type === 'REJECT_STAFF' && o.rows[0].detail.includes(rej.employee_id), JSON.stringify(o.rows));
  r = await anon().post('/api/auth/login', { username: rej.username, password: rej.password });
  check(L('a rejected account cannot sign in'), r.status === 401, show(r));
  r = await anon().post('/api/register', rej);
  check(L('a rejected applicant can register again with the same details'), r.status === 201, show(r));
  const registerRows = (await audit('&action_type=REGISTER_STAFF')).filter((x) => x.employee_id === rej.employee_id);
  check(L('the first REGISTER_STAFF row of a rejected applicant still shows employee id and role'), registerRows.length === 2 && registerRows.every((x) => x.actor_role === 'admitting_staff'), JSON.stringify(registerRows));

  // ---------------------------------------------------------------- audit content of registration
  const regRows = (await audit('&action_type=REGISTER_STAFF')).filter((x) => x.employee_id === sup.employee_id);
  check(L('REGISTER_STAFF row: one row, the applicant as actor, masked gov ID, no full number or password'),
    regRows.length === 1 && regRows[0].username === sup.username && regRows[0].actor_role === 'supervisor_nurse' && regRows[0].detail.includes('Passport ****') && regRows[0].detail.endsWith('567A.')
    && !regRows[0].detail.toUpperCase().includes('P1234567A') && !JSON.stringify(regRows).includes(sup.password), JSON.stringify(regRows));

  // ---------------------------------------------------------------- Quick Tap
  if (demo) {
    r = await anon().post('/api/auth/badge', { uid: '04A3F21B01' });
    check(L('Quick Tap resolves a demo badge to a username'), r.status === 200 && r.data.username === 'admitting' && Object.keys(r.data).length === 1, show(r));
    const tap = anon();
    r = await tap.post('/api/auth/badge', { uid: '04:a3:f2:1b:02' });
    check(L('Quick Tap accepts separators and any case'), r.status === 200 && r.data.username === 'supervisor', show(r));
    check(L('Quick Tap never signs anyone in'), (await tap.get('/api/auth/me')).status === 401);
    check(L('Quick Tap: an unknown badge is 404'), (await anon().post('/api/auth/badge', { uid: 'FFFFFFFFFF' })).status === 404);
    check(L('Quick Tap: a malformed badge is 404'), (await anon().post('/api/auth/badge', { uid: "x' OR 1=1 --" })).status === 404 && (await anon().post('/api/auth/badge', {})).status === 404);
    check(L('Quick Tap: a pending account badge is not resolved'), (await anon().post('/api/auth/badge', { uid: '04AABBCC01' })).status === 404);
    const badgeRow = (await staff()).find((x) => x.badge_rfid_uid === '04AABBCC01');
    await admin.post(`/api/admin/staff/${badgeRow.id}/approve`);
    check(L('Quick Tap: it resolves once the account is approved'), (await anon().post('/api/auth/badge', { uid: '04AABBCC01' })).data.username === badgeRow.username);
  }

  // ---------------------------------------------------------------- audit read access
  check(L('GET /api/audit-log: admitting staff 200 (every role can read it)'), (await admitting.get('/api/audit-log')).status === 200);
  check(L('GET /api/audit-log: anonymous 401'), (await anon().get('/api/audit-log')).status === 401);
  check(L('GET /api/audit-log: supervisor nurse 200'), (await nurse.get('/api/audit-log')).status === 200);
  check(L('GET /api/audit-log: administrative officer 200'), (await admin.get('/api/audit-log')).status === 200);
  check(L('GET /api/admin/audit-log still works for the administrator and stays closed to the nurse'),
    (await admin.get('/api/admin/audit-log')).status === 200 && (await nurse.get('/api/admin/audit-log')).status === 403 && (await admitting.get('/api/admin/audit-log')).status === 403);
  const rows = await audit();
  const KEYS = ['id', 'log_id', 'timestamp', 'actor_name', 'actor_role', 'employee_id', 'action_type', 'target_entity', 'detail'];
  check(L('audit rows carry the documented fields and a display id AUD-000123'), rows.length > 5 && rows.every((x) => KEYS.every((k) => k in x) && /^AUD-\d{6}$/.test(x.log_id) && x.log_id === `AUD-${String(x.id).padStart(6, '0')}`), JSON.stringify(rows[0]));
  check(L('audit rows are newest first with Asia/Manila style timestamps'), rows.every((x, i) => i === 0 || rows[i - 1].id > x.id) && rows.every((x) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(x.timestamp)));
  check(L('the default limit is 50 and the maximum 200'), (await admin.get('/api/audit-log')).data.length <= 50 && (await admin.get('/api/audit-log?limit=100000')).data.length <= 200 && (await admin.get('/api/audit-log?limit=2')).data.length === 2);
  check(L('filter action_type'), (await audit('&action_type=APPROVE_STAFF')).every((x) => x.action_type === 'APPROVE_STAFF') && (await audit('&action_type=APPROVE_STAFF')).length >= 2);
  check(L('filter actor_role'), (await audit('&actor_role=hospital_admin')).length > 0 && (await audit('&actor_role=hospital_admin')).every((x) => x.actor_role === 'hospital_admin'));
  check(L('filter q finds by employee id'), (await audit(`&q=${encodeURIComponent(rej.employee_id.toLowerCase())}`)).length >= 2);
  check(L('filter q treats % as text, not a wildcard'), (await audit('&q=%25')).length === 0);
  const top = rows[0].id;
  check(L('filter since_id returns only newer rows'), (await audit(`&since_id=${top - 2}`)).length === 2 && (await audit(`&since_id=${top}`)).length === 0);
  check(L('every actor of a sign-in row has the account employee id'), (await audit('&action_type=LOGIN')).every((x) => /^EMP-\d{4}-\d{4}$/.test(x.employee_id || '')));

  // ---------------------------------------------------------------- audit is read-only
  const total = (await audit()).length;
  const attempts = [];
  for (const m of ['post', 'patch', 'del']) {
    attempts.push((await admin[m]('/api/audit-log', {})).status, (await admin[m](`/api/audit-log/${top}`, {})).status, (await admin[m](`/api/admin/audit-log/${top}`, {})).status);
  }
  check(L('there is no route that writes, edits or deletes an audit row'), attempts.every((s) => s === 404 || s === 405), attempts.join());
  check(L('and the log is unchanged by those attempts'), (await audit()).length === total && (await audit())[0].id === top);

  // ---------------------------------------------------------------- one audit row per action, none for refused ones
  const adm = await login('admitting');
  const nu = await login('supervisor');
  const ad = await login('admin');
  o = await added(() => anon().post('/api/auth/login', { username: 'admitting', password: 'Admitting2025!' }));
  check(L('LOGIN: one row naming the account and the employee id'), o.res.status === 200 && o.rows.length === 1 && o.rows[0].action_type === 'LOGIN' && o.rows[0].username === 'admitting' && o.rows[0].employee_id === 'EMP-2026-0001' && o.rows[0].actor_role === 'admitting_staff', JSON.stringify(o.rows));
  o = await added(() => anon().post('/api/auth/login', { username: 'admitting', password: 'wrong-Password1!' }));
  check(L('failed sign-in: no audit row (decision: failed attempts are not logged, so anyone cannot fill the log; the lockout counter records them)'), o.res.status === 401 && o.rows.length === 0, JSON.stringify(o.rows));
  const outClient = await login('admitting');
  o = await added(() => outClient.post('/api/auth/logout'));
  check(L('LOGOUT: one row'), o.res.status === 200 && o.rows.length === 1 && o.rows[0].action_type === 'LOGOUT' && o.rows[0].username === 'admitting', JSON.stringify(o.rows));

  const person = () => {
    const t = letters(100 + n++);
    return { first_name: `Quincy${t}`, last_name: `Auditor${t}`, birth_date: '1985-03-09', sex: 'Male', contact_number: `0917${String(1000000 + n * 37).slice(0, 7)}`, is_stable: true, is_contagious: false, is_critical: false };
  };
  const bodyP = person();
  o = await added(() => adm.post('/api/patients', { ...bodyP, first_name: '' }));
  check(L('a refused registration of a patient writes no row'), o.res.status === 422 && o.rows.length === 0);
  o = await added(() => adm.post('/api/patients', bodyP));
  const code = o.res.data.patient_code;
  const admissionId = o.res.data.admission_id;
  check(L('ADMIT_PATIENT: one row with the patient code and no name'), o.res.status === 201 && o.rows.length === 1 && o.rows[0].action_type === 'ADMIT_PATIENT' && o.rows[0].detail.includes(code)
    && o.rows[0].target_entity.includes(code) && !JSON.stringify(o.rows).includes(bodyP.first_name) && !JSON.stringify(o.rows).includes(bodyP.last_name), JSON.stringify(o.rows));
  check(L('the admitted patient row is attributed to admitting staff'), o.rows[0].actor_role === 'admitting_staff');
  const elig = (await nu.get(`/api/rooms/eligible?admission_id=${admissionId}`)).data;
  const roomA = elig[0];
  const roomB = elig.find((x) => x.id !== roomA.id);
  const bedOf = async (room) => (await nu.get(`/api/rooms/${room.id}/beds`)).data.beds.find((b) => !b.occupied);
  const bedA = await bedOf(roomA);
  o = await added(() => nu.post(`/api/admissions/${admissionId}/assign`, { room_id: roomA.id, bed_id: bedA.id + 100000 }));
  check(L('a refused assignment writes no row'), o.res.status >= 400 && o.rows.length === 0, show(o.res));
  o = await added(() => nu.post(`/api/admissions/${admissionId}/assign`, { room_id: roomA.id, bed_id: bedA.id }));
  check(L('ASSIGN_ROOM: one row with patient code, room and bed number'), o.res.status === 200 && o.rows.length === 1 && o.rows[0].action_type === 'ASSIGN_ROOM'
    && o.rows[0].detail.includes(code) && o.rows[0].detail.includes(roomA.room_number) && o.rows[0].detail.includes(`bed ${bedA.bed_number}`) && !JSON.stringify(o.rows).includes(bodyP.last_name), JSON.stringify(o.rows));
  const bedB = await bedOf(roomB);
  o = await added(() => nu.post(`/api/admissions/${admissionId}/move`, { room_id: roomB.id, bed_id: bedB.id, is_stable: true, is_contagious: false, is_critical: false }));
  check(L('MOVE_PATIENT: one row naming both rooms'), o.res.status === 200 && o.rows.length === 1 && o.rows[0].action_type === 'MOVE_PATIENT'
    && o.rows[0].detail.includes(roomA.room_number) && o.rows[0].detail.includes(roomB.room_number) && o.rows[0].detail.includes(code), JSON.stringify(o.rows));
  o = await added(() => adm.post(`/api/admissions/${admissionId}/discharge`));
  check(L('discharge by admitting staff is refused and writes no row'), o.res.status === 403 && o.rows.length === 0);
  o = await added(() => nu.post(`/api/admissions/${admissionId}/discharge`));
  check(L('DISCHARGE: one row with the patient code and the room'), o.res.status === 200 && o.rows.length === 1 && o.rows[0].action_type === 'DISCHARGE' && o.rows[0].detail.includes(code) && o.rows[0].detail.includes(roomB.room_number), JSON.stringify(o.rows));
  o = await added(() => nu.post(`/api/admissions/${admissionId}/discharge`));
  check(L('a second discharge (409) writes no row'), o.res.status === 409 && o.rows.length === 0);

  const types = (await ad.get('/api/room-types')).data;
  const semi = types.find((x) => x.name === 'Semi-Private');
  const rn = `ST-${uniq()}`;
  o = await added(() => ad.post('/api/rooms', { room_number: rn, room_type_id: semi.id }));
  const roomId = o.res.data.id;
  check(L('ROOM_ADD: one row'), o.res.status === 201 && o.rows.length === 1 && o.rows[0].action_type === 'ROOM_ADD' && o.rows[0].detail.includes(rn) && o.rows[0].target_entity === `Room ${rn}`, JSON.stringify(o.rows));
  o = await added(() => ad.patch(`/api/rooms/${roomId}/status`, { status: 'maintenance' }));
  check(L('ROOM_MAINTENANCE: one row'), o.rows.length === 1 && o.rows[0].action_type === 'ROOM_MAINTENANCE', JSON.stringify(o.rows));
  o = await added(() => ad.patch(`/api/rooms/${roomId}/amenities`, { amenities: 'Fan' }));
  check(L('ROOM_UPDATE (amenities): one row'), o.rows.length === 1 && o.rows[0].action_type === 'ROOM_UPDATE', JSON.stringify(o.rows));
  o = await added(() => ad.patch(`/api/rooms/${roomId}`, { room_number: `${rn}B` }));
  check(L('ROOM_UPDATE (rename): one row'), o.rows.length === 1 && o.rows[0].action_type === 'ROOM_UPDATE', JSON.stringify(o.rows));
  o = await added(() => ad.del(`/api/rooms/${roomId}`));
  check(L('ROOM_REMOVE: one row'), o.rows.length === 1 && o.rows[0].action_type === 'ROOM_REMOVE', JSON.stringify(o.rows));
  o = await added(() => nu.post('/api/rooms', { room_number: 'NOPE-1', room_type_id: semi.id }));
  check(L('a room action by the wrong role writes no row'), o.res.status === 403 && o.rows.length === 0);
  check(L('no audit detail holds a patient name or a full government ID'),
    !JSON.stringify(await audit()).includes(bodyP.first_name) && !JSON.stringify(await audit()).includes('123456789012'));

  // ---------------------------------------------------------------- Reset keeps staff and audit, Load writes one summary row
  if (demo) {
    const staffBefore = (await staff()).length;
    const auditBefore = (await audit()).length;
    o = await added(() => ad.post('/api/admin/reset-demo'));
    check(L('Reset Demo Data writes exactly one RESET_DEMO row'), o.res.status === 200 && o.rows.length === 1 && o.rows[0].action_type === 'RESET_DEMO', show(o.res));
    check(L('Reset Demo Data keeps every staff account'), (await staff()).length === staffBefore);
    check(L('Reset Demo Data keeps the audit log (and only adds to it)'), (await audit()).length === Math.min(200, auditBefore + 1));
    o = await added(() => nu.post('/api/demo/load-sample'));
    check(L('Load Simulated Data writes exactly one LOAD_SAMPLE summary row, not one per patient'), o.res.status === 200 && o.rows.length === 1 && o.rows[0].action_type === 'LOAD_SAMPLE' && /Loaded 19 patients/.test(o.rows[0].detail), `${show(o.res)} rows=${o.rows.length}`);
    await ad.post('/api/admin/reset-demo');
  }

  // ---------------------------------------------------------------- rate limit (last: it fills the registration budget)
  let limited = null;
  let created = 0;
  for (let i = 0; i < 14 && !limited; i++) {
    const x = await anon().post('/api/register', body());
    if (x.status === 201) created++;
    if (x.status === 429) limited = x;
  }
  check(L('registration is rate limited (429 with retry_after_seconds)'), !!limited && limited.data.retry_after_seconds > 0, `created ${created}`);
  check(L('and an invalid body is still a 429 while the budget is spent (checked first)'), (await anon().post('/api/register', {})).status === 429);
}
