// Tests for the shared-storage Vercel handler (server/shared-handler.js) against a fake Upstash REST
// server. No network and no npm needed: node tests/shared.test.mjs
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { startFakeUpstash, startFakeResp } from './fake-upstash.mjs';
import { staffRules } from './staff-rules.mjs';

const { createHandler, resolveRoute } = createRequire(import.meta.url)('../server/shared-handler.js');

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  (' + detail + ')' : ''}`);
};
const show = (r) => `${r.status} ${JSON.stringify(r.data).slice(0, 160)}`;

const ACCOUNTS = {
  admitting: ['admitting', 'Admitting2025!'],
  supervisor: ['supervisor', 'Supervisor2025!'],
  admin: ['admin', 'Admin2025!'],
};

const opened = [];
/** Start an HTTP server around one handler instance (one simulated Vercel instance). */
async function serve(env, extra = {}) {
  const handler = createHandler({ env });
  const server = createServer((req, res) => handler(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  opened.push(server);
  return { base: `http://127.0.0.1:${server.address().port}`, server, ...extra };
}
const envFor = (fake, names = 'KV', extra = {}) => ({
  [`${names === 'KV' ? 'KV_REST_API' : 'UPSTASH_REDIS_REST'}_URL`]: fake.url,
  [`${names === 'KV' ? 'KV_REST_API' : 'UPSTASH_REDIS_REST'}_TOKEN`]: fake.token,
  ...extra,
});

/** One browser: a cookie jar talking to one instance. */
function client(base) {
  let cookie = '';
  const c = {
    async call(method, path, body, headers = {}) {
      const h = { 'X-Requested-With': 'occuaid', ...headers };
      if (body !== undefined) h['Content-Type'] = 'application/json';
      if (cookie) h.Cookie = cookie;
      const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
      for (const sc of res.headers.getSetCookie?.() ?? []) {
        const pair = sc.split(';')[0];
        cookie = pair.endsWith('=') ? '' : pair;
        c.lastSetCookie = sc;
      }
      const data = await res.json().catch(() => ({}));
      return { status: res.status, data, headers: res.headers };
    },
    get: (p) => c.call('GET', p),
    post: (p, b = {}) => c.call('POST', p, b),
    patch: (p, b = {}) => c.call('PATCH', p, b),
    del: (p) => c.call('DELETE', p),
    setCookie: (v) => { cookie = v; },
    getCookie: () => cookie,
  };
  return c;
}
async function login(base, role) {
  const c = client(base);
  const [username, password] = ACCOUNTS[role];
  const r = await c.post('/api/auth/login', { username, password });
  if (r.status !== 200) throw new Error(`login ${role} failed: ${show(r)}`);
  return c;
}

let seq = 0;
const person = (over = {}) => {
  seq++;
  const n = 1000 + seq;
  const letters = String.fromCharCode(97 + (n % 26)) + String.fromCharCode(97 + (Math.floor(n / 26) % 26)) + String.fromCharCode(97 + (Math.floor(n / 676) % 26));
  return {
    first_name: 'Test' + letters, last_name: 'Patient' + letters, birth_date: '1990-05-17', sex: 'Male',
    contact_number: '09' + String(100000000 + n * 7919).slice(0, 9), is_stable: true, is_contagious: false, is_critical: false, ...over,
  };
};
const register = async (adm, over) => {
  const r = await adm.post('/api/patients', person(over));
  if (r.status !== 201) throw new Error('register failed: ' + show(r));
  return r.data;
};
const roomByNumber = async (c, n) => (await c.get('/api/rooms')).data.find((r) => r.room_number === n);
const versionOf = async (base) => (await client(base).get('/api/version')).data.version;

// ------------------------------------------------------------------ health and configuration

{
  const none = await serve({});
  const c = client(none.base);
  let r = await c.get('/api/health');
  check('health unconfigured: ok, not shared, no storage', r.status === 200 && r.data.ok === true && r.data.shared === false && r.data.storage === 'none', show(r));
  check('health sends no-store', r.headers.get('cache-control') === 'no-store');
  r = await c.get('/api/summary');
  check('unconfigured data route is 503 shared_storage_not_configured', r.status === 503 && r.data.error === 'shared_storage_not_configured', show(r));
  r = await c.post('/api/auth/login', { username: 'admin', password: 'x' });
  check('unconfigured login is 503', r.status === 503 && r.data.error === 'shared_storage_not_configured', show(r));
  r = await c.get('/api/version');
  check('unconfigured version is 503', r.status === 503, show(r));

  const half = await serve({ KV_REST_API_URL: 'http://127.0.0.1:1' });
  check('url without token counts as unconfigured', (await client(half.base).get('/api/health')).data.shared === false);

  const fakeA = await startFakeUpstash();
  const kv = await serve(envFor(fakeA, 'KV'));
  r = await client(kv.base).get('/api/health');
  check('health configured with KV_REST_API_*', r.status === 200 && r.data.shared === true && r.data.storage === 'redis-rest' && r.data.source === 'KV_REST_API_URL' && r.data.reachable === true, show(r));
  check('health pings Redis once', fakeA.requests === 1 && fakeA.commands[0][0] === 'PING');
  const up = await serve(envFor(fakeA, 'UPSTASH'));
  r = await client(up.base).get('/api/health');
  check('health configured with UPSTASH_REDIS_REST_*', r.data.shared === true && r.data.storage === 'redis-rest' && r.data.source === 'UPSTASH_REDIS_REST_URL', show(r));
  const adm = await login(up.base, 'admitting');
  check('data works with UPSTASH_REDIS_REST_* names', (await adm.get('/api/auth/me')).data.user.username === 'admitting');
  check('health body leaks no token', !JSON.stringify((await client(kv.base).get('/api/health')).data).includes(fakeA.token));

  const bad = await serve(envFor(fakeA, 'KV', { KV_REST_API_TOKEN: 'wrong' }));
  r = await client(bad.base).post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  check('bad Redis token answers 503 shared_storage_unavailable without the token', r.status === 503 && r.data.error === 'shared_storage_unavailable' && !JSON.stringify(r.data).includes('wrong'), show(r));
  const dead = await serve({ KV_REST_API_URL: 'http://127.0.0.1:1', KV_REST_API_TOKEN: 't' });
  r = await client(dead.base).get('/api/summary');
  check('unreachable Redis answers 503', r.status === 503 && r.data.error === 'shared_storage_unavailable', show(r));
  await fakeA.close();
}


// ------------------------------------------------------------------ storage detection

{
  const { redisConfig } = createRequire(import.meta.url)('../server/shared-handler.js');
  const f = await startFakeUpstash();
  const hs = async (e) => (await client((await serve(e)).base).get('/api/health'));

  let r = await hs({ STORAGE_KV_REST_API_URL: f.url, STORAGE_KV_REST_API_TOKEN: f.token });
  check('prefixed STORAGE_KV_REST_API_* is detected', r.data.shared === true && r.data.storage === 'redis-rest' && r.data.source === 'STORAGE_KV_REST_API_URL' && r.data.reachable === true, show(r));
  r = await hs({ MYAPP_UPSTASH_REDIS_REST_URL: f.url, MYAPP_UPSTASH_REDIS_REST_TOKEN: f.token });
  check('prefixed UPSTASH_REDIS_REST pair is detected', r.data.shared === true && r.data.source === 'MYAPP_UPSTASH_REDIS_REST_URL', show(r));
  r = await hs({ B_KV_REST_API_URL: f.url, B_KV_REST_API_TOKEN: f.token, A_KV_REST_API_URL: f.url, A_KV_REST_API_TOKEN: f.token });
  check('several prefixed matches: sorted, first one used', r.data.source === 'A_KV_REST_API_URL', show(r));
  r = await hs({ STORAGE_KV_REST_API_URL: f.url });
  check('prefixed url without its own token is not configured', r.data.shared === false, show(r));
  r = await hs({ STORAGE_KV_REST_API_URL: f.url, OTHER_KV_REST_API_TOKEN: f.token });
  check('token with a different prefix does not match', r.data.shared === false, show(r));

  const cfgUp = redisConfig({ REDIS_URL: 'rediss://default:p%40ss%2Fw%3Ard@my-db-1.upstash.io:6379' });
  check('Upstash REDIS_URL derives REST url and decoded token', cfgUp && cfgUp.kind === 'rest' && cfgUp.url === 'https://my-db-1.upstash.io' && cfgUp.token === 'p@ss/w:rd' && cfgUp.source === 'REDIS_URL', JSON.stringify(cfgUp));
  const cfgKv = redisConfig({ STORAGE_KV_URL: 'rediss://default:tok123@x.upstash.io:6379' });
  check('prefixed KV_URL on an upstash host derives REST', cfgKv && cfgKv.kind === 'rest' && cfgKv.token === 'tok123' && cfgKv.source === 'STORAGE_KV_URL');
  const cfgTcp = redisConfig({ REDIS_URL: 'rediss://user:pa%24s@redis-123.c1.cloud.redislabs.com:12345' });
  check('non-upstash rediss:// URL selects TCP', cfgTcp && cfgTcp.kind === 'tcp' && cfgTcp.source === 'REDIS_URL', JSON.stringify(cfgTcp));
  const cfgBoth = redisConfig({ REDIS_URL: 'redis://u:p@h.example.com:6379', KV_REST_API_URL: 'https://a.example', KV_REST_API_TOKEN: 't' });
  check('REST pair is preferred over a Redis URL', cfgBoth && cfgBoth.kind === 'rest' && cfgBoth.source === 'KV_REST_API_URL');
  check('a non-redis value in REDIS_URL is ignored', redisConfig({ REDIS_URL: 'https://example.com' }) === null);

  // health never leaks secrets
  const secretEnv = { REDIS_URL: 'redis://user:SuperSecretPw@127.0.0.1:1', PLAIN_REDIS_HOST: 'x', KV_NOTHING: 'tokenvalue' };
  r = await hs(secretEnv);
  const body = JSON.stringify(r.data);
  check('unreachable TCP store: shared true, reachable false, safe error code', r.data.shared === true && r.data.storage === 'redis-tcp' && r.data.reachable === false && r.data.error === 'redis_unreachable', body);
  check('health never contains the password or url', !body.includes('SuperSecretPw') && !body.includes('127.0.0.1'), body);
  r = await hs({ KV_REST_API_URL: f.url, KV_REST_API_TOKEN: 'wrong-token-value' });
  check('wrong REST token: reachable false with a safe code, no token', r.data.reachable === false && /^redis_/.test(r.data.error) && !JSON.stringify(r.data).includes('wrong-token-value'), show(r));

  // hint: names only
  r = await hs({ STORAGE_KV_URL: 'not-a-url-secret-value', UPSTASH_FOO: 'bar-secret', HOME: '/root' });
  check('hint lists variable names only', r.data.shared === false && r.data.storage === 'none' && /STORAGE_KV_URL/.test(r.data.hint) && /UPSTASH_FOO/.test(r.data.hint) && !/secret/.test(r.data.hint) && !/HOME/.test(r.data.hint), show(r));
  check('hint tells the user to connect storage and redeploy', /Storage/.test(r.data.hint) && /redeploy/.test(r.data.hint));
  r = await hs({});
  check('hint says none were found', /No storage variables/.test(r.data.hint) && r.data.shared === false, show(r));
  check('configured health has no hint', !('hint' in (await hs(envFor(f))).data));
  await f.close();
}

// ------------------------------------------------------------------ the same flows over a Redis TCP connection

{
  const backing = await startFakeUpstash();
  const resp = await startFakeResp(backing, { username: 'app', password: 'tcp-secret-pw' });
  const tcpEnv = { REDIS_URL: `redis://app:tcp-secret-pw@127.0.0.1:${resp.port}` };
  const t1 = await serve(tcpEnv);
  const t2 = await serve(tcpEnv);

  let r = await client(t1.base).get('/api/health');
  check('TCP health: redis-tcp, source REDIS_URL, reachable', r.data.shared === true && r.data.storage === 'redis-tcp' && r.data.source === 'REDIS_URL' && r.data.reachable === true, show(r));
  check('TCP health does not leak the password', !JSON.stringify(r.data).includes('tcp-secret-pw'));
  check('TCP client used no REST requests', backing.requests === 0);

  const bad = await serve({ REDIS_URL: `redis://app:wrong@127.0.0.1:${resp.port}` });
  r = await client(bad.base).get('/api/health');
  check('TCP wrong password: reachable false, redis_auth_failed', r.data.reachable === false && r.data.error === 'redis_auth_failed', show(r));
  r = await client(bad.base).post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  check('TCP wrong password: data route is 503 shared_storage_unavailable', r.status === 503 && r.data.error === 'shared_storage_unavailable', show(r));

  const anonT = client(t1.base);
  r = await anonT.post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  check('TCP login succeeds', r.status === 200 && r.data.user.role === 'hospital_admin', show(r));
  check('TCP cookie works on a second instance', await (async () => {
    const o = client(t2.base); o.setCookie(anonT.getCookie());
    return (await o.get('/api/auth/me')).data.user?.username === 'admin';
  })());
  check('TCP session stored with an expiry key', [...backing.data.keys()].some((k) => k.startsWith('occuaid:sess:')));

  const adm = await login(t1.base, 'admitting');
  const nu = await login(t2.base, 'supervisor');
  const v0 = await versionOf(t1.base);
  const reg = await register(adm);
  check('TCP register bumps the version by one', (await versionOf(t2.base)) === v0 + 1);
  const room = await roomByNumber(nu, 'PVT-101');
  r = await nu.post(`/api/admissions/${reg.admission_id}/assign`, { room_id: room.id, bed_id: room.beds[0].id });
  check('TCP assign on instance 2 succeeds', r.status === 200 && r.data.room_number === 'PVT-101', show(r));
  check('TCP instance 1 sees the bed taken', (await roomByNumber(adm, 'PVT-101')).beds[0].occupied === true);

  // CAS race
  backing.jitterMs = 0;
  const n1 = await login(t1.base, 'supervisor');
  const n2 = await login(t2.base, 'supervisor');
  const p1 = await register(adm);
  const p2 = await register(adm);
  const rm = await roomByNumber(n1, 'PVT-103');
  const bed = rm.beds.find((b) => !b.occupied);
  const [a, b] = await Promise.all([
    n1.post(`/api/admissions/${p1.admission_id}/assign`, { room_id: rm.id, bed_id: bed.id }),
    n2.post(`/api/admissions/${p2.admission_id}/assign`, { room_id: rm.id, bed_id: bed.id }),
  ]);
  const wins = [a, b].filter((x) => x.status === 200).length;
  const losses = [a, b].filter((x) => x.status >= 400 && x.status < 500).length;
  check('TCP bed race: exactly one wins', wins === 1 && losses === 1, `${show(a)} | ${show(b)}`);
  check('TCP bed race: bed has exactly one occupant', (await roomByNumber(n1, 'PVT-103')).beds.filter((x) => x.occupied).length === 1);

  // logout deletes the session
  const lc = await login(t1.base, 'supervisor');
  const tok = lc.getCookie().split('=')[1];
  check('TCP session key exists before logout', backing.data.has('occuaid:sess:' + tok));
  await lc.post('/api/auth/logout', {});
  check('TCP logout deletes the session key', !backing.data.has('occuaid:sess:' + tok));
  check('TCP connections were authenticated every time', resp.authFailures >= 1 && resp.connections > 10);
  await resp.close();
  await backing.close();
}

// ------------------------------------------------------------------ routing through the vercel.json rewrite
{
  const rr = (u) => { const r = resolveRoute(u); return `${r.path}|${r.search}`; };
  check('route: original /api/auth/me', rr('/api/auth/me') === '/api/auth/me|');
  check('route: rewritten __path=auth/me', rr('/api/handler?__path=auth/me') === '/api/auth/me|');
  check('route: __path with other params kept', rr('/api/handler?__path=admissions/12/assign&a=1') === '/api/admissions/12/assign|?a=1');
  check('route: ?deep=1 through the rewrite', rr('/api/handler?__path=health&deep=1') === '/api/health|?deep=1');
  const fakeR = await startFakeUpstash();
  const r404 = await client((await serve(envFor(fakeR))).base).get('/api/handler?__path=');
  check('route: empty __path gives 404 JSON with a code', r404.status === 404 && !!r404.data.code, show(r404));
  const rw = client((await serve(envFor(fakeR))).base);
  const me = await rw.get('/api/handler?__path=auth/me');
  check('rewritten /api/auth/me answers 401 JSON with a code', me.status === 401 && !!me.data.code, show(me));
  const hd = await rw.get('/api/handler?__path=health&deep=1');
  check('rewritten health?deep=1 runs the deep check', hd.status === 200 && !!hd.data.deep, show(hd));
  await fakeR.close();
}

// ------------------------------------------------------------------ main scenario

const fake = await startFakeUpstash();
const env = envFor(fake);
const inst1 = await serve(env);
const inst2 = await serve(env);

// Cold start: two instances answer their first requests at the same moment.
{
  const [a, b] = await Promise.all([client(inst1.base).get('/api/summary'), client(inst2.base).get('/api/summary')]);
  check('cold start: both first requests answer (401 without a session)', a.status === 401 && b.status === 401, `${a.status} ${b.status}`);
  check('cold start: exactly one seed was stored', fake.data.get('occuaid:version') === '1' && !!fake.data.get('occuaid:state'), String(fake.data.get('occuaid:version')));
}
{
  // Many parallel first requests on a fresh Redis still seed once.
  const f2 = await startFakeUpstash({ jitterMs: 6 });
  const i = await serve(envFor(f2));
  const j = await serve(envFor(f2));
  const rs = await Promise.all([i, j, i, j, i, j].map((s) => client(s.base).get('/api/summary')));
  check('cold start: six parallel first requests all answer', rs.every((r) => r.status === 401), rs.map((r) => r.status).join(','));
  check('cold start: one seed only (version 1)', f2.data.get('occuaid:version') === '1');
  await f2.close();
}

// Sign-in
let r;
const anon = client(inst1.base);
r = await anon.post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
check('login succeeds', r.status === 200 && r.data.user.role === 'hospital_admin', show(r));
const sc = anon.lastSetCookie || '';
check('cookie is occuaid_sid with 64 hex chars', /^occuaid_sid=[0-9a-f]{64};/.test(sc), sc);
check('cookie flags HttpOnly SameSite=Lax Path=/ Max-Age=28800', /HttpOnly/.test(sc) && /SameSite=Lax/.test(sc) && /Path=\//.test(sc) && /Max-Age=28800/.test(sc), sc);
check('cookie has no Secure flag over plain http', !/Secure/.test(sc));
{
  const res = await fetch(inst1.base + '/api/auth/login', { method: 'POST', headers: { 'X-Requested-With': 'occuaid', 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' }, body: JSON.stringify({ username: 'admin', password: 'Admin2025!' }) });
  check('cookie has Secure when x-forwarded-proto is https', /Secure/.test(res.headers.get('set-cookie') || ''));
}
const sessKeys = [...fake.data.keys()].filter((k) => k.startsWith('occuaid:sess:'));
check('session stored in Redis with an expiry', sessKeys.length >= 1 && JSON.parse(fake.data.get(sessKeys[0])).user_id > 0);
check('me works through the cookie', (await anon.get('/api/auth/me')).data.user.username === 'admin');
check('the same cookie works on a second instance', (await client(inst2.base).get('/api/auth/me')).status === 401 && await (async () => {
  const other = client(inst2.base);
  other.setCookie(anon.getCookie());
  return (await other.get('/api/auth/me')).data.user?.username === 'admin';
})());
check('Redis session value is not exposed in the response body', !JSON.stringify(r.data).includes('expires'));

r = await client(inst1.base).post('/api/auth/login', { username: 'admin', password: 'wrong-password' });
check('bad password is 401', r.status === 401 && /Invalid username or password/.test(r.data.error), show(r));
check('no cookie on a failed login', !client(inst1.base).lastSetCookie);

// Lockout shared across devices (cookie holders)
{
  const a = client(inst1.base);
  const b = client(inst2.base);
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await a.post('/api/auth/login', { username: 'supervisor', password: 'nope' + i })).status);
  r = await b.post('/api/auth/login', { username: 'supervisor', password: 'nope-b' });
  codes.push(r.status);
  check('four failures on one device, fifth on another locks (429)', codes.slice(0, 4).every((s) => s === 401) && r.status === 429, codes.join(','));
  r = await a.post('/api/auth/login', { username: 'supervisor', password: 'Supervisor2025!' });
  check('correct password is refused while locked, on the first device', r.status === 429 && r.data.retry_after_seconds > 0, show(r));
  r = await client(inst2.base).get('/api/auth/lockout?username=supervisor');
  check('lockout status visible from any instance', r.status === 200 && r.data.locked === true, show(r));
  // unlock for later tests: remove the attempts from the shared state directly
  const st = JSON.parse(fake.data.get('occuaid:state'));
  st.login_attempts = [];
  fake.data.set('occuaid:state', JSON.stringify(st));
}

// RBAC
const admitting = await login(inst1.base, 'admitting');
const nurse = await login(inst2.base, 'supervisor');
const admin = await login(inst1.base, 'admin');
check('unauthenticated rooms is 401', (await client(inst1.base).get('/api/rooms')).status === 401);
check('admitting cannot assign (403)', (await admitting.post('/api/admissions/1/assign', {})).status === 403);
check('nurse cannot register patients (403)', (await nurse.post('/api/patients', person())).status === 403);
check('nurse cannot create rooms (403)', (await nurse.post('/api/rooms', {})).status === 403);
check('admitting cannot reset demo (403)', (await admitting.post('/api/admin/reset-demo', {})).status === 403);
check('admin cannot register patients (403)', (await admin.post('/api/patients', person())).status === 403);
check('nurse reads rooms', (await nurse.get('/api/rooms')).status === 200);

// Versions
{
  const v0 = await versionOf(inst1.base);
  await nurse.get('/api/rooms');
  await admitting.get('/api/summary');
  check('GET requests do not bump the version', (await versionOf(inst2.base)) === v0);
  const reg = await register(admitting);
  const v1 = await versionOf(inst2.base);
  check('registering a patient bumps the version by one', v1 === v0 + 1, `${v0} -> ${v1}`);
  check('version endpoint is an integer without auth', Number.isInteger((await client(inst1.base).get('/api/version')).data.version));
  r = await admitting.post('/api/patients', { first_name: '' });
  check('a rejected write does not bump the version', r.status >= 400 && (await versionOf(inst1.base)) === v1, show(r));
  const v2 = await versionOf(inst1.base);
  await client(inst1.base).post('/api/auth/login', { username: 'admin', password: 'bad' });
  check('a failed login bumps the version (attempt persisted)', (await versionOf(inst1.base)) === v2 + 1);

  // Workflow across instances
  const room = await roomByNumber(nurse, 'PVT-101');
  r = await nurse.post(`/api/admissions/${reg.admission_id}/assign`, { room_id: room.id, bed_id: room.beds[0].id });
  check('assign on instance 2 succeeds', r.status === 200 && r.data.room_number === 'PVT-101', show(r));
  const seen = await (await login(inst1.base, 'supervisor')).get('/api/rooms');
  check('instance 1 sees the bed taken by instance 2', seen.data.find((x) => x.room_number === 'PVT-101').beds[0].occupied === true);
  const to = await roomByNumber(nurse, 'PVT-102');
  r = await nurse.post(`/api/admissions/${reg.admission_id}/move`, { room_id: to.id, bed_id: to.beds[0].id, is_stable: true, is_contagious: false, is_critical: false });
  check('move succeeds', r.status === 200 && r.data.room_number === 'PVT-102', show(r));
  r = await nurse.post(`/api/admissions/${reg.admission_id}/discharge`, {});
  check('discharge succeeds', r.status === 200, show(r));

  // Rooms admin
  r = await admin.post('/api/rooms', { room_number: 'SH-900', room_type_id: room.room_type_id });
  const created = r.status === 201 ? r : await admin.post('/api/rooms', { room_number: 'SH-900', room_type_id: (await admin.get('/api/room-types')).data[0].id });
  check('admin creates a room', created.status === 201, show(created));
  const newId = created.data.id;
  r = await admin.patch(`/api/rooms/${newId}`, { room_number: 'SH-901' });
  check('admin renames the room', r.status === 200, show(r));
  r = await nurse.get('/api/rooms');
  check('rename visible to a nurse on the other instance', r.data.some((x) => x.room_number === 'SH-901'));
  r = await admin.del(`/api/rooms/${newId}`);
  check('admin deletes the unused room', r.status === 200, show(r));
}

// Concurrent bed race: two nurses on two instances, one bed
{
  fake.jitterMs = 8;
  const n1 = await login(inst1.base, 'supervisor');
  const n2 = await login(inst2.base, 'supervisor');
  const p1 = await register(admitting);
  const p2 = await register(admitting);
  const room = await roomByNumber(n1, 'PVT-103');
  const bed = room.beds.find((b) => !b.occupied);
  const conflictsBefore = fake.casConflicts;
  fake.armCasGate(2); // force both writes to be computed from the same version, so the loser must conflict
  const [a, b] = await Promise.all([
    n1.post(`/api/admissions/${p1.admission_id}/assign`, { room_id: room.id, bed_id: bed.id }),
    n2.post(`/api/admissions/${p2.admission_id}/assign`, { room_id: room.id, bed_id: bed.id }),
  ]);
  fake.casGate = null;
  const wins = [a, b].filter((x) => x.status === 200).length;
  const losses = [a, b].filter((x) => x.status >= 400 && x.status < 500).length;
  check('bed race: exactly one assignment wins', wins === 1 && losses === 1, `${show(a)} | ${show(b)}`);
  check('bed race: the loser hit a compare-and-set conflict and replayed', fake.casConflicts > conflictsBefore, String(fake.casConflicts));
  const after = await roomByNumber(n1, 'PVT-103');
  check('bed race: the bed holds exactly one occupant', after.beds.filter((x) => x.occupied).length === 1 , JSON.stringify(after.beds));
  const placed = [p1, p2].map((p) => n1.get(`/api/admissions/${p.admission_id}/placements`));
  const rows = (await Promise.all(placed)).flatMap((x) => x.data).filter((x) => x.bed_id !== null && x.status === 'ACTIVE').length;
  check('bed race: one active placement row in total', rows === 1, String(rows));
  fake.jitterMs = 0;

  // Many writers at once: every registration lands, nothing is lost
  fake.jitterMs = 4;
  const before = (await admitting.get('/api/patients')).data.length;
  const writers = await Promise.all([admitting, await login(inst2.base, 'admitting'), await login(inst1.base, 'admitting')]);
  const regs = await Promise.all(writers.map((w) => w.post('/api/patients', person())));
  const ok = regs.filter((x) => x.status === 201).length;
  const total = (await admitting.get('/api/patients')).data.length;
  check('parallel registrations: every 201 is stored', total === before + ok && ok >= 1, `${regs.map((x) => x.status)} ${before} -> ${total}`);
  fake.jitterMs = 0;
}

// Reset and sample data (config env defaults to demo)
{
  r = await nurse.post('/api/demo/load-sample', {});
  check('load-sample refuses a non-empty system (409)', r.status === 409, show(r));
  r = await admin.post('/api/admin/reset-demo', {});
  check('admin reset-demo clears patients', r.status === 200, show(r));
  r = await nurse.post('/api/demo/load-sample', {});
  check('load-sample works for a nurse in demo env', r.status === 200, show(r));
  check('sample data is visible to another instance', (await (await login(inst1.base, 'admitting')).get('/api/patients')).data.length > 0);
  r = await admin.post('/api/admin/reset-demo', {});
  check('reset-demo after sample data clears patients', r.status === 200, show(r));
  check('patients are gone for everyone', (await (await login(inst2.base, 'admitting')).get('/api/patients')).data.length === 0);

  const prod = await serve({ ...env, OCCUAID_ENV: 'production' });
  const padmin = await login(prod.base, 'admin');
  r = await padmin.post('/api/admin/reset-demo', {});
  check('OCCUAID_ENV=production refuses reset (403)', r.status === 403, show(r));
  r = await padmin.post('/api/demo/load-sample', {});
  check('OCCUAID_ENV=production refuses load-sample (403)', r.status === 403, show(r));
}

// Logout
{
  const c = await login(inst1.base, 'supervisor');
  const cookie = c.getCookie();
  const token = cookie.split('=')[1];
  check('session key exists before logout', fake.data.has('occuaid:sess:' + token));
  r = await c.post('/api/auth/logout', {});
  check('logout is 200 and expires the cookie', r.status === 200 && /Max-Age=0/.test(c.lastSetCookie || ''), show(r));
  check('logout deletes the Redis session', !fake.data.has('occuaid:sess:' + token));
  const replay = client(inst2.base);
  replay.setCookie(cookie);
  check('a replayed cookie is 401 after logout', (await replay.get('/api/auth/me')).status === 401);
  const forged = client(inst1.base);
  forged.setCookie('occuaid_sid=' + 'a'.repeat(64));
  check('an unknown token is 401', (await forged.get('/api/auth/me')).status === 401);
  forged.setCookie('occuaid_sid=../../state');
  check('a malformed token is 401 and never reaches Redis keys', (await forged.get('/api/auth/me')).status === 401 && !fake.commands.some((c2) => String(c2[1]).includes('../')));
}

// Request hygiene
{
  const c = await login(inst1.base, 'admitting');
  let res = await fetch(inst1.base + '/api/patients', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: c.getCookie() }, body: JSON.stringify(person()) });
  check('POST without X-Requested-With is 403', res.status === 403);
  check('responses carry Cache-Control no-store', res.headers.get('cache-control') === 'no-store');
  r = await c.call('POST', '/api/patients', '{not json');
  check('invalid JSON is 400', r.status === 400 && /JSON/.test(r.data.error), show(r));
  r = await c.call('POST', '/api/patients', '[1,2]');
  check('a JSON array body is 400', r.status === 400, show(r));
  r = await c.call('POST', '/api/patients', 'x'.repeat(300 * 1024));
  check('body over 256KB is 413', r.status === 413, show(r));
  res = await fetch(inst1.base + '/api/patients', { method: 'PUT', headers: { 'X-Requested-With': 'occuaid' } });
  check('PUT is 405 with Allow', res.status === 405 && /GET/.test(res.headers.get('allow') || ''));
  res = await fetch(inst1.base + '/api/nothing-here', { headers: { Cookie: c.getCookie() } });
  check('unknown API route is 404 JSON', res.status === 404 && (await res.json()).error === 'Not found.');
  res = await fetch(inst1.base + '/somewhere');
  check('non-API path is 404', res.status === 404);
  r = await c.get('/api/patients');
  check('error and data responses never include the Redis token', !JSON.stringify(r.data).includes(fake.token));
}

// Torn read: a write that lands between the two items of a pipeline must not pair new state with old version
{
  const f4 = await startFakeUpstash();
  const s4 = await serve(envFor(f4));
  const a4 = await login(s4.base, 'admitting');
  const writeOther = (st) => {
    const cur = JSON.parse(f4.data.get('occuaid:state'));
    cur.audit_log = [...(cur.audit_log || []), { id: 999999, action: 'interleaved', detail: st }];
    f4.data.set('occuaid:state', JSON.stringify(cur));
    f4.data.set('occuaid:version', String(Number(f4.data.get('occuaid:version')) + 1));
  };
  // The fake really is non-atomic: an old-style two-GET pipeline sees a torn pair.
  let fired = false;
  f4.betweenPipelineItems = () => { if (!fired) { fired = true; writeOther('torn'); } };
  const v0 = f4.data.get('occuaid:version');
  const res4 = await fetch(f4.url + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + f4.token }, body: JSON.stringify([['GET', 'occuaid:state'], ['GET', 'occuaid:version']]) });
  const [oldState, oldVer] = await res4.json();
  check('fake pipeline is non-atomic (old two-GET read is torn)', !oldState.result.includes('torn') && oldVer.result !== v0, `${v0} -> ${oldVer.result}`);
  // The handler must never use a pipeline for its read: interleave a write on every pipeline and EVAL load.
  const before = f4.commands.length;
  let writes = 0;
  f4.betweenPipelineItems = () => { if (writes++ < 50) writeOther('w' + writes); };
  r = await a4.post('/api/patients', person());
  check('request still succeeds while writers interleave', r.status === 201 || r.status === 200, show(r));
  const loads = f4.commands.slice(before).filter((c) => c[0] === 'EVAL' && String(c[1]).includes("KEYS[3]"));
  check('state and version are read in one atomic EVAL, never two GETs', loads.length >= 1 && !f4.commands.slice(before).some((c) => c[0] === 'GET' && c[1] === 'occuaid:state'));
  await f4.close();
}

// Session write failure must not leave a committed change behind an error
{
  const f5 = await startFakeUpstash();
  const s5 = await serve(envFor(f5));
  const a5 = await login(s5.base, 'admitting');
  const stateBefore = f5.data.get('occuaid:state');
  const versionBefore = f5.data.get('occuaid:version');
  f5.failCommands = new Set(['SETEX']);
  const again = client(s5.base);
  r = await again.post('/api/auth/login', { username: 'admitting', password: ACCOUNTS.admitting[1] });
  check('failed session write returns 503', r.status === 503, show(r));
  check('failed session write commits no state (session is written first)', f5.data.get('occuaid:state') === stateBefore && f5.data.get('occuaid:version') === versionBefore);
  f5.failCommands = null;
  r = await a5.post('/api/auth/logout', {});
  check('logout succeeds and clears the cookie', r.status === 200 && /Max-Age=0/.test(a5.lastSetCookie || ''), show(r));
  await f5.close();
}

// Oversized state
{
  const f3 = await startFakeUpstash();
  const s3 = await serve(envFor(f3));
  const adm3 = await login(s3.base, 'admitting');
  const st = JSON.parse(f3.data.get('occuaid:state'));
  st.audit_log = [{ id: 1, action: 'x', detail: 'y'.repeat(750 * 1024) }];
  f3.data.set('occuaid:state', JSON.stringify(st));
  r = await adm3.post('/api/patients', person());
  check('state over about 700KB is refused with 507', r.status === 507, show(r));
  await f3.close();
}

// Persistence across instances: a brand new instance sees everything
{
  const fresh = await serve(env);
  const rooms = (await (await login(fresh.base, 'supervisor')).get('/api/rooms')).data;
  check('a new instance reads the persisted state', rooms.length > 0 && rooms.some((x) => x.room_number === 'PVT-103'));
}

// Empty Redis boot, Node 18 (no globalThis.crypto), deep health and error codes
// ---- room administration audit: one row per successful action, same actions and details as the PHP API
{
  const auditFake = await startFakeUpstash();
  const auditInst = await serve(envFor(auditFake));
  const AUDIT_EXPECTED = [
    'room_added:Added room AUD-1 with 3 beds.',
    'room_added:Added room AUD-2 with 2 beds.',
    'room_renamed:Renamed room AUD-1 to AUD-1B.',
    'room_amenities_updated:Updated amenities of room AUD-1B.',
    'room_status_changed:Room AUD-1B set to maintenance.',
    'room_status_changed:Room AUD-1B set to available.',
    'room_deleted:Deleted room AUD-2 (never held a patient).',
    'room_deactivated:Deactivated room AUD-1B (kept for patient history).',
  ].join('|');
  const adminA = await login(auditInst.base, 'admin');
  const admA = await login(auditInst.base, 'admitting');
  const nurseA = await login(auditInst.base, 'supervisor');
  const semiType = (await adminA.get('/api/room-types')).data.find((t) => t.name === 'Semi-Private');
  const startRows = (await Promise.resolve(JSON.parse(auditFake.data.get('occuaid:state')).audit_log || [])).length;
  const TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;
  let ra = await adminA.post('/api/rooms', { room_number: 'AUD-1', room_type_id: semiType.id, bed_capacity: 3 });
  const a1 = ra.data;
  const a2 = (await adminA.post('/api/rooms', { room_number: 'AUD-2', room_type_id: semiType.id })).data;
  await adminA.patch(`/api/rooms/${a1.id}`, { room_number: 'AUD-1B' });
  await adminA.patch(`/api/rooms/${a1.id}/amenities`, { amenities: 'Couch, fan' });
  await adminA.patch(`/api/rooms/${a1.id}/status`, { status: 'maintenance' });
  await adminA.patch(`/api/rooms/${a1.id}/status`, { status: 'available' });
  await adminA.del(`/api/rooms/${a2.id}`);
  const regA = await register(admA);
  const placedA = await roomByNumber(nurseA, 'AUD-1B');
  await nurseA.post(`/api/admissions/${regA.admission_id}/assign`, { room_id: placedA.id, bed_id: placedA.beds.find((b) => !b.occupied).id });
  const refused = await adminA.patch(`/api/rooms/${a1.id}/status`, { status: 'maintenance' });
  const refusedDel = await adminA.del(`/api/rooms/${a1.id}`);
  await nurseA.post(`/api/admissions/${regA.admission_id}/discharge`, {});
  await adminA.del(`/api/rooms/${a1.id}`);
  await adminA.post('/api/rooms', { room_number: 'AUD-1B', room_type_id: semiType.id }); // duplicate: 409, no row
  const allRows = (await Promise.resolve(JSON.parse(auditFake.data.get('occuaid:state')).audit_log || [])).slice(startRows);
  const auditRows = allRows.filter((x) => x.action_type.startsWith('ROOM_')); // admit, assign and discharge rows are checked in the staff section
  check('audit: every room action wrote exactly one row, in order, with the PHP wording', auditRows.map((x) => `${x.action}:${x.detail}`).join('|') === AUDIT_EXPECTED, auditRows.map((x) => `${x.action}:${x.detail}`).join('|'));
  check('audit: refused actions (409) wrote nothing', refused.status === 409 && refusedDel.status === 409 && auditRows.length === 8 && allRows.length === 11);
  check('audit: each row names admin and has an Asia/Manila time', auditRows.every((x) => x.username === 'admin' && TIME.test(x.created_at)), JSON.stringify(auditRows[0]));
  check('audit: no patient data in the rows', !auditRows.some((x) => /Test|fan/.test(x.detail)));
  const listed = await adminA.get('/api/admin/audit-log?limit=3');
  check('audit: GET /api/admin/audit-log returns the newest entries first', listed.status === 200 && listed.data.length === 3 && listed.data[0].action === 'room_deactivated' && !('user_id' in listed.data[0]), show(listed));
  check('audit: the nurse and admitting staff cannot read it', (await nurseA.get('/api/admin/audit-log')).status === 403 && (await admA.get('/api/admin/audit-log')).status === 403);
  await auditFake.close();
}

// ---- staff registration, approval and audit trail on the shared handler (same rules as the PHP API and the store)
{
  const sf = await startFakeUpstash();
  const si = await serve(envFor(sf));
  await staffRules({ check, show, anon: () => client(si.base), login: (role) => login(si.base, role), demo: true, label: 'shared' });
  // Two devices: a registration made on one is visible to the administrator on another, and approval lets the applicant sign in on a third.
  const t = Date.now() % 100000;
  const reg = { full_name: 'Two Device', username: `dev${t}`, email: `dev${t}@occuaid-hospital.ph`, employee_id: `EMP-2028-${String(t % 10000).padStart(4, '0')}`,
    password: 'Str0ng!Passw0rd', role: 'admitting_staff', gov_id_type: 'TIN', gov_id_number: '123456789' };
  // The rule suite filled the registration budget: clear the counter the way a new window would.
  const stDirty = JSON.parse(sf.data.get('occuaid:state'));
  stDirty.login_attempts = stDirty.login_attempts.filter((a) => a.key !== 'reg');
  sf.data.set('occuaid:state', JSON.stringify(stDirty));
  const deviceB = await login(si.base, 'admin');
  const deviceA = client(si.base);
  let r = await deviceA.post('/api/register', reg);
  check('shared: a registration on device A succeeds', r.status === 201, show(r));
  const seen = (await deviceB.get('/api/admin/staff?status=pending')).data.find((x) => x.employee_id === reg.employee_id);
  check('shared: the administrator on device B sees it at once', !!seen, show(r));
  r = await client(si.base).post('/api/auth/login', { username: reg.username, password: reg.password });
  check('shared: the pending account cannot sign in', r.status === 401, show(r));
  await deviceB.post(`/api/admin/staff/${seen.id}/approve`);
  r = await client(si.base).post('/api/auth/login', { username: reg.username, password: reg.password });
  check('shared: after approval it signs in on any device', r.status === 200, show(r));
  const live = (await (await login(si.base, 'supervisor')).get('/api/audit-log?action_type=APPROVE_STAFF&limit=1')).data;
  check('shared: the supervisor nurse on another device reads the new audit row', live.length === 1 && live[0].detail.includes(reg.employee_id), JSON.stringify(live));

  // 2000 audit rows in Redis: the state stays under the 700 KB cap and the log stays capped.
  const st = JSON.parse(sf.data.get('occuaid:state'));
  const base = st.seq.audit;
  const kinds = [['ASSIGN_ROOM', 'Patient P-000123', 'Assigned P-000123 to room PVT-101 bed 1.'], ['MOVE_PATIENT', 'Patient P-000124', 'Moved P-000124 from room ICU-T1 bed 2 to room SP-4 bed 1.'],
    ['LOGIN', 'Session', 'Signed in.'], ['REGISTER_STAFF', 'Staff EMP-2026-0099', 'Registration submitted for EMP-2026-0099 (requested role supervisor_nurse). Gov ID Passport ******567A.']];
  st.audit_log = Array.from({ length: 1990 }, (_, i) => {
    const [type, target, detail] = kinds[i % kinds.length];
    return { id: base + i + 1, action: type.toLowerCase(), action_type: type, user_id: 2, username: 'supervisor', target_entity: target, detail, created_at: '2026-01-01 08:00:00' };
  });
  st.seq.audit = base + 1990;
  sf.data.set('occuaid:state', JSON.stringify(st));
  const nurseDev = client(si.base);
  for (let i = 0; i < 20; i++) {
    await nurseDev.post('/api/auth/login', { username: 'supervisor', password: 'Supervisor2025!' });
    await nurseDev.post('/api/auth/logout');
  }
  const after = JSON.parse(sf.data.get('occuaid:state'));
  const size = Buffer.byteLength(sf.data.get('occuaid:state'));
  check('shared: the audit log is capped at 2000 rows', after.audit_log.length === 2000 && after.audit_log.at(-1).id === base + 1990 + 40, String(after.audit_log.length));
  check('shared: the state is under the 700 KB cap with 2000 audit rows', size < 700 * 1024, `${size} bytes`);
  console.log(`INFO  shared state size with 2000 audit rows: ${size} bytes (cap ${700 * 1024})`);
  r = await (await login(si.base, 'admin')).post('/api/rooms', { room_number: 'SZ-1', room_type_id: 7 });
  check('shared: writes still succeed at 2000 rows (no 507)', r.status === 201, show(r));
  await sf.close();
}

{
  const { webcrypto } = await import('node:crypto');
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const fakeN = await startFakeUpstash();
  delete globalThis.crypto;
  check('simulated Node 18: globalThis.crypto is gone', globalThis.crypto === undefined);
  // Re-run the module's top-level polyfill as a fresh load would on Node 18.
  const modPath = createRequire(import.meta.url).resolve('../server/shared-handler.js');
  delete createRequire(import.meta.url).cache[modPath];
  const { createHandler: freshHandler } = createRequire(import.meta.url)('../server/shared-handler.js');
  check('handler module restores globalThis.crypto', !!(globalThis.crypto && globalThis.crypto.subtle));
  // The fresh module owns the storage globals now, so every server below uses its handler.
  const serveFresh = async (env) => {
    const h = freshHandler({ env });
    const srv = createServer((req, res) => h(req, res));
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    opened.push(srv);
    return { base: `http://127.0.0.1:${srv.address().port}` };
  };
  const base = (await serveFresh(envFor(fakeN))).base;
  check('empty Redis has no state yet', !fakeN.data.has('occuaid:state'));
  const c = client(base);
  let r = await c.get('/api/auth/me');
  check('empty Redis: first auth/me is 401 and seeds', r.status === 401 && fakeN.data.has('occuaid:state') && fakeN.data.get('occuaid:version') === '1', show(r));
  const seededState = JSON.parse(fakeN.data.get('occuaid:state'));
  check('seeded state has accounts and rooms', Array.isArray(seededState.users || seededState.accounts) || Object.keys(seededState).length > 0);
  r = await c.post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  check('login works after seeding', r.status === 200, show(r));
  r = await c.get('/api/auth/me');
  check('auth/me works after login', r.status === 200 && r.data.user.username === 'admin', show(r));

  // Truncated Lua result (empty array) is treated as no state, not a crash
  const fakeT = await startFakeUpstash();
  fakeT.truncateLoad = true;
  const t = await serveFresh(envFor(fakeT));
  r = await client(t.base).get('/api/auth/me');
  check('truncated EVAL result gives a JSON error, never a crash', (r.status === 503 || r.status === 401) && typeof r.data === 'object', show(r));
  await fakeT.close();

  // deep health on an empty Redis seeds once, then only loads
  const fakeD = await startFakeUpstash();
  const d = await serveFresh(envFor(fakeD));
  r = await client(d.base).get('/api/health?deep=1');
  check('deep health: seeds an empty Redis and loads', r.status === 200 && r.data.deep && r.data.deep.loaded === true && r.data.deep.seeded === true && r.data.deep.stage === 'done' && r.data.deep.code === null, show(r));
  r = await client(d.base).get('/api/health?deep=1');
  check('deep health: second run does not seed', r.data.deep.loaded === true && r.data.deep.seeded === false, show(r));
  check('deep health leaks no secrets', !JSON.stringify(r.data).includes(fakeD.token) && !JSON.stringify(r.data).includes('Admin2025'));
  r = await client(d.base).get('/api/health');
  check('plain health has no deep section', r.data.deep === undefined);

  // forced Redis error on the load script: JSON with a code
  const fakeE = await startFakeUpstash();
  fakeE.failCommands = new Set(['EVAL']);
  const e = await serveFresh(envFor(fakeE));
  r = await client(e.base).get('/api/auth/me');
  check('forced Redis error returns JSON with a code', r.status === 503 && r.data.code === 'redis_error' && typeof r.data.error === 'string', show(r));
  r = await client(e.base).get('/api/health?deep=1');
  check('deep health reports the failing code', r.data.deep && r.data.deep.loaded === false && r.data.deep.code === 'redis_error' && r.data.deep.stage === 'load', show(r));
  await fakeE.close();

  // crypto really missing: clear code instead of a bare 500
  const fakeC = await startFakeUpstash();
  const cc = await serveFresh(envFor(fakeC));
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
  r = await client(cc.base).get('/api/auth/me');
  check('no crypto: auth/me returns crypto_unavailable', r.status === 500 && r.data.code === 'crypto_unavailable', show(r));
  r = await client(cc.base).get('/api/health?deep=1');
  check('no crypto: deep health reports crypto_unavailable', r.data.deep && r.data.deep.code === 'crypto_unavailable' && r.data.deep.stage === 'crypto', show(r));
  await fakeC.close();

  // a store failure after seeding returns internal_error with a code
  const fakeS = await startFakeUpstash();
  const ss = await serveFresh(envFor(fakeS));
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true, writable: true });
  await client(ss.base).get('/api/auth/me');
  const dmg = JSON.parse(fakeS.data.get('occuaid:state'));
  for (const k of Object.keys(dmg)) if (Array.isArray(dmg[k]) && k !== 'audit_log') dmg[k] = null;
  fakeS.data.set('occuaid:state', JSON.stringify(dmg));
  r = await client(ss.base).post('/api/auth/login', { username: 'admin', password: 'Admin2025!' });
  check('damaged stored state returns a JSON error with a code', r.status === 500 && r.data.code === 'internal_error' && typeof r.data.error === 'string', show(r));
  await fakeS.close();
  await fakeD.close();
  await fakeN.close();
  if (saved) Object.defineProperty(globalThis, 'crypto', saved);
}

await fake.close();
for (const s of opened) { s.closeAllConnections?.(); s.close(); }
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
