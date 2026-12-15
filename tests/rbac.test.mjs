// Authentication, sessions, CSRF guard and the role matrix for every endpoint.
import { ACCOUNTS, advanceServerClock, check, finish, client, login, show } from './helpers.mjs';

const anon = client();

// health is public and carries no data
let r = await anon.get('/api/health');
check('GET /api/health is public', r.status === 200 && r.data.ok === true && Object.keys(r.data).length === 1, show(r));

// ---- login
r = await anon.post('/api/auth/login', { username: 'admin', password: 'wrong' });
check('wrong password: 401 generic message', r.status === 401 && r.data.error === 'Invalid username or password.', show(r));
r = await anon.post('/api/auth/login', { username: 'nobody-here', password: 'x' });
check('unknown user: same generic 401', r.status === 401 && r.data.error === 'Invalid username or password.', show(r));
r = await anon.post('/api/auth/login', { username: 'inactive', password: 'Inactive2025!' });
check('inactive account cannot sign in (401)', r.status === 401, show(r));
r = await anon.post('/api/auth/login', {});
check('empty login body is 401', r.status === 401, show(r));

const jar = client();
r = await jar.post('/api/auth/login', { username: 'ADMIN@occuaid-hospital.ph', password: ACCOUNTS.admin.password });
check('login with email (any case) works', r.status === 200 && r.data.user.role === 'hospital_admin', show(r));
check('login response has no password hash', !JSON.stringify(r.data).includes('hash'));
check('the hospital_admin role is labelled Administrative Officer, key and credentials unchanged', r.data.user.full_name === 'Administrative Officer' && r.data.user.role === 'hospital_admin' && r.data.user.username === 'admin', show(r));
check('the other seeded labels are unchanged', (await (await login('admitting')).get('/api/auth/me')).data.user.full_name === 'Admitting Staff'
  && (await (await login('supervisor')).get('/api/auth/me')).data.user.full_name === 'Supervisor Nurse');
const sc = jar.lastSetCookie || '';
check('session cookie is HttpOnly, SameSite=Lax, Path=/', /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc) && /Path=\//i.test(sc), sc);
r = await jar.get('/api/auth/me');
check('GET /api/auth/me returns the user', r.status === 200 && r.data.user.username === 'admin', show(r));
r = await jar.post('/api/auth/logout');
check('logout 200', r.status === 200, show(r));
r = await jar.get('/api/auth/me');
check('after logout /me is 401', r.status === 401, show(r));

// ---- lockout: 5 consecutive failures lock the account for 30 seconds
let last;
for (let i = 0; i < 4; i++) {
  last = await anon.post('/api/auth/login', { username: 'throttle-me', password: 'bad' });
  check(`failure ${i + 1} of 5 is the generic 401`, last.status === 401 && last.data.error === 'Invalid username or password.', show(last));
}
last = await anon.post('/api/auth/login', { username: 'throttle-me', password: 'bad' });
check('5th failure returns 429 with retry_after_seconds <= 30 and Retry-After',
  last.status === 429 && last.data.retry_after_seconds >= 1 && last.data.retry_after_seconds <= 30
  && Number(last.headers.get('retry-after')) === last.data.retry_after_seconds, show(last) + ' ' + last.headers.get('retry-after'));

// username and email forms of one account share a single budget
for (let i = 0; i < 3; i++) await anon.post('/api/auth/login', { username: 'inactive', password: 'bad' });
for (let i = 0; i < 2; i++) await anon.post('/api/auth/login', { username: 'inactive@occuaid.local', password: 'bad' });
r = await anon.post('/api/auth/login', { username: 'INACTIVE', password: 'bad' });
check('username and email attempts share one lockout budget', r.status === 429, show(r));

// every role: lock, correct password refused during the lock, status route, new session, expiry, reset on success
let clockOffset = 0;
const later = (s) => { clockOffset += s; advanceServerClock(clockOffset); };
for (const role of Object.keys(ACCOUNTS)) {
  const a = ACCOUNTS[role];
  let x;
  for (let i = 0; i < 5; i++) x = await client().post('/api/auth/login', { username: a.username, password: 'wrong' + i });
  check(`${role}: 5th failure locks (429, Retry-After)`, x.status === 429 && x.data.retry_after_seconds <= 30 && x.headers.get('retry-after') === String(x.data.retry_after_seconds), show(x));
  const fresh = client(); // a new session (as after a reload or in another tab)
  x = await fresh.post('/api/auth/login', { username: a.username, password: a.password });
  check(`${role}: correct password during the lock is still 429 with the seconds left`, x.status === 429 && x.data.retry_after_seconds >= 1 && x.data.retry_after_seconds <= 30
    && x.headers.get('retry-after') === String(x.data.retry_after_seconds), show(x));
  x = await fresh.get(`/api/auth/lockout?username=${a.username}`);
  check(`${role}: lockout status is public and reports the countdown`, x.status === 200 && x.data.locked === true && x.data.retry_after_seconds >= 1 && x.data.retry_after_seconds <= 30, show(x));
  later(10);
  const mid = await fresh.get(`/api/auth/lockout?username=${a.username}`);
  check(`${role}: countdown shrinks as time passes`, mid.data.locked === true && mid.data.retry_after_seconds <= 20 && mid.data.retry_after_seconds >= 1, show(mid));
  later(25);
  x = await fresh.get(`/api/auth/lockout?username=${a.username}`);
  check(`${role}: status is clear once 30 seconds have passed`, x.status === 200 && x.data.locked === false && x.data.retry_after_seconds === 0, show(x));
  x = await fresh.post('/api/auth/login', { username: a.username, password: a.password });
  check(`${role}: signs in after the lock ends`, x.status === 200 && x.data.user.role === a.role, show(x));
  // success reset the count: four more failures do not lock
  for (let i = 0; i < 4; i++) x = await client().post('/api/auth/login', { username: a.username, password: 'again' + i });
  check(`${role}: success resets the failure count`, x.status === 401, show(x));
  x = await client().post('/api/auth/login', { username: a.username, password: a.password });
  check(`${role}: correct password clears the count`, x.status === 200, show(x));
}
r = await anon.get('/api/auth/lockout?username=ghost-account');
check('lockout status for an unknown name looks like any other', r.status === 200 && r.data.locked === false, show(r));
r = await anon.get('/api/auth/lockout');
check('lockout status without a name is not locked', r.status === 200 && r.data.locked === false, show(r));

// stale failures age out: 4 failures, then a long idle gap, then more failures
{
  const u = ACCOUNTS.admitting.username;
  let x;
  for (let i = 0; i < 4; i++) x = await client().post('/api/auth/login', { username: u, password: 'stale' + i });
  check('stale: 4 failures are still 401', x.status === 401, show(x));
  later(1000);
  x = await client().post('/api/auth/login', { username: u, password: 'stale-fifth' });
  check('stale: a failure after a long idle gap is 401, not a lock', x.status === 401, show(x));
  x = await client().get(`/api/auth/lockout?username=${u}`);
  check('stale: status is not locked after the idle gap', x.status === 200 && x.data.locked === false, show(x));
  for (let i = 0; i < 3; i++) x = await client().post('/api/auth/login', { username: u, password: 'fresh' + i });
  check('stale: 4 failures inside the window are still 401', x.status === 401, show(x));
  x = await client().post('/api/auth/login', { username: u, password: 'fresh-last' });
  check('stale: 5 failures inside the window still lock (429)', x.status === 429 && x.data.retry_after_seconds <= 30, show(x));
  later(40);
  x = await client().post('/api/auth/login', { username: u, password: ACCOUNTS.admitting.password });
  check('stale: signs in once the lock has run out', x.status === 200, show(x));
}

// ---- CSRF guard
const nurse = await login('supervisor');
r = await nurse.call('POST', '/api/auth/logout', {}, { 'X-Requested-With': '' });
check('mutating call without X-Requested-With is 403', r.status === 403, show(r));
r = await nurse.call('POST', '/api/admissions/1/discharge', undefined);
check('mutating call without JSON body/content-type is 415', r.status === 415, show(r));
check('session survives the rejected calls', (await nurse.get('/api/auth/me')).status === 200);

// ---- role matrix. Allowed roles must pass the gate (any status except 401/403).
const A = 'admitting', N = 'supervisor', H = 'admin';
const matrix = [
  ['GET', '/api/summary', [A, N, H]],
  ['GET', '/api/room-types', [A, N, H]],
  ['GET', '/api/rooms', [A, N, H]],
  ['GET', '/api/rooms/eligible?admission_id=999999', [N]],
  ['GET', '/api/rooms/1/beds', [A, N, H]],
  ['POST', '/api/rooms', [H], {}],
  ['PATCH', '/api/rooms/999999', [H], {}],
  ['PATCH', '/api/rooms/999999/amenities', [H], {}],
  ['PATCH', '/api/rooms/999999/status', [H], {}],
  ['DELETE', '/api/rooms/999999', [H]],
  ['POST', '/api/admin/reset-demo', [H], {}],
  ['GET', '/api/patients', [A, N]],
  ['POST', '/api/patients', [A], {}],
  ['GET', '/api/admissions', [A, N]],
  ['GET', '/api/admissions/999999/placements', [A, N]],
  ['POST', '/api/admissions/999999/assign', [N], {}],
  ['POST', '/api/admissions/999999/move', [N], {}],
  ['POST', '/api/admissions/999999/discharge', [N], {}],
  ['GET', '/api/auth/me', [A, N, H]],
  ['POST', '/api/auth/logout', [A, N, H], {}],
];
const sessions = { admitting: await login('admitting'), supervisor: await login('supervisor'), admin: await login('admin') };
for (const [method, path, allowed, body] of matrix) {
  const label = `${method} ${path.replace(/\?.*/, '')}`;
  const un = await anon.call(method, path, body);
  check(`${label}: unauthenticated is 401`, un.status === 401, show(un));
  for (const role of [A, N, H]) {
    if (path === '/api/auth/logout') continue; // would end the shared session; covered above
    const res = await sessions[role].call(method, path, body);
    if (allowed.includes(role)) check(`${label}: ${role} passes the gate`, res.status !== 401 && res.status !== 403, show(res));
    else check(`${label}: ${role} is 403`, res.status === 403, show(res));
  }
}
r = await anon.get('/api/nope');
check('unknown route needs no data: 401 or 404 only', r.status === 404 || r.status === 401, show(r));

// forged cookie
const forged = client();
forged.call = ((orig) => (m, p, b, h = {}) => orig(m, p, b, { ...h, Cookie: 'occuaid_session=' + 'a'.repeat(64) }))(forged.call);
r = await forged.get('/api/summary');
check('forged session cookie is 401', r.status === 401, show(r));

finish();
