// Shared test helpers: cookie-jar client, accounts, unique patient data.
import { writeFileSync } from 'node:fs';
export const BASE = process.env.BASE || 'http://localhost:8000';

export const ACCOUNTS = {
  admitting: { username: 'admitting', password: 'Admitting2025!', role: 'admitting_staff' },
  supervisor: { username: 'supervisor', password: 'Supervisor2025!', role: 'supervisor_nurse' },
  admin: { username: 'admin', password: 'Admin2025!', role: 'hospital_admin' },
};

let failed = 0;
let passed = 0;
export function check(name, ok, detail = '') {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  (' + detail + ')' : ''}`);
}
export function finish() {
  console.log(`\n${passed} passed, ${failed} failed (SQLite)`);
  process.exit(failed ? 1 : 0);
}
export const show = (r) => `${r.status} ${JSON.stringify(r.data).slice(0, 160)}`;

export function client() {
  let cookie = '';
  const c = {
    async call(method, path, body, headers = {}) {
      const h = { 'X-Requested-With': 'occuaid', ...headers };
      if (body !== undefined) h['Content-Type'] = 'application/json';
      if (cookie) h.Cookie = cookie;
      const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
      const set = res.headers.getSetCookie?.() ?? [];
      for (const sc of set) {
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
  };
  return c;
}

export async function login(role) {
  const c = client();
  const a = ACCOUNTS[role];
  const r = await c.post('/api/auth/login', { username: a.username, password: a.password });
  if (r.status !== 200) throw new Error(`login ${role} failed: ${show(r)}`);
  return c;
}

let seq = 0;
const run = Date.now() % 1000000;
function letters(n) {
  let s = '';
  do { s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } while (n > 0);
  return s;
}
/** A unique, valid registration body. Override any field. */
export function person(over = {}) {
  seq++;
  const id = run * 100 + seq;
  const u = letters(id);
  return {
    first_name: 'Test' + u,
    last_name: 'Patient' + u,
    birth_date: '1990-05-17',
    sex: 'Male',
    contact_number: '09' + String(100000000 + (id % 899999999)).padStart(9, '0'),
    // Choosing Contagious or Critical unselects Stable, as the form does. Override is_stable to test invalid combinations.
    is_stable: !(over.is_contagious === true || over.is_critical === true),
    is_contagious: false,
    is_critical: false,
    ...over,
  };
}

export async function register(admitting, over = {}) {
  const r = await admitting.post('/api/patients', person(over));
  if (r.status !== 201) throw new Error('register failed: ' + show(r));
  return r.data;
}

export async function roomByNumber(c, number) {
  const rooms = (await c.get('/api/rooms')).data;
  return rooms.find((r) => r.room_number === number);
}
export const freeBed = (room) => room.beds.find((b) => !b.occupied);

/** Assign an admission to a room's first free bed. */
export async function assignTo(nurse, admissionId, roomNumber, extra = {}) {
  const room = await roomByNumber(nurse, roomNumber);
  return nurse.post(`/api/admissions/${admissionId}/assign`, { room_id: room.id, bed_id: freeBed(room).id, ...extra });
}

export const COND = {
  stable: { is_stable: true, is_contagious: false, is_critical: false },
  contagious: { is_stable: false, is_contagious: true, is_critical: false },
  critical: { is_stable: false, is_contagious: false, is_critical: true },
  both: { is_stable: false, is_contagious: true, is_critical: true },
};

/** Move an admission to a room's first free bed with a condition reassessment (default Stable). */
export async function moveTo(nurse, admissionId, roomNumber, cond = COND.stable, extra = {}) {
  const room = await roomByNumber(nurse, roomNumber);
  return nurse.post(`/api/admissions/${admissionId}/move`, { room_id: room.id, bed_id: freeBed(room).id, ...cond, ...extra });
}

/** Move the server clock forward (seconds) so a sign-in lock can run out without sleeping. Needs OCCUAID_CLOCK_OFFSET_FILE. */
export function advanceServerClock(seconds) {
  const file = process.env.OCCUAID_CLOCK_OFFSET_FILE;
  if (!file) throw new Error('OCCUAID_CLOCK_OFFSET_FILE is not set');
  writeFileSync(file, String(seconds));
}
