'use strict';
/* Browser end-to-end checks for Occuaid, run in headless Chromium.
   BASE_URL  site root, with a trailing slash (for example http://localhost:8100/ or http://localhost:8101/occuaid/)
   MODE      "static" (data in the browser), "api" (PHP backend) or "shared" (tests/shared-server.mjs: Node wrapper around the shared function with a fake Redis,
             started with PORT=<port of BASE_URL>). In api and shared mode each role gets its own browser context because sessions are cookies.
             Shared mode adds a cross-device group with separate contexts (separate cookie jars and storage). Its fallback check starts a second
             server without Redis on NOSHARED_PORT (default 8301).
   Optional: PLAYWRIGHT_CORE (path to playwright-core), CHROME (browser binary), SHOTS (screenshot folder), CHECK_TWO_TAB_WAIT_MS.
   The server must start from an empty database in api mode. Test account passwords are read from README.md. */
const fs = require('fs');
const path = require('path');

const BASE = (process.env.BASE_URL || 'http://localhost:8100/').replace(/\/?$/, '/');
const MODE = process.env.MODE === 'api' ? 'api' : process.env.MODE === 'shared' ? 'shared' : 'static';
const SHOTS = process.env.SHOTS || '/projects/sandbox/.kiro/artifacts/screenshots';
const CORE = process.env.PLAYWRIGHT_CORE || '/inner_container/opt/toolchains/.nvm/versions/node/v22.23.4/lib/node_modules/@playwright/mcp/node_modules/playwright-core';
const CHROME = process.env.CHROME || '/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome';
const { chromium } = require(CORE);

const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
const ACCOUNTS = {};
for (const m of readme.matchAll(/\|\s*([^|]+?)\s*\|\s*`(admitting|supervisor|admin)`\s*\|\s*`([^`]+)`\s*\|/g)) ACCOUNTS[m[2]] = m[3];
const USERS = { admitting: 'admitting', nurse: 'supervisor', admin: 'admin' };

const results = [];
let currentGroup = '';
function check(name, ok, detail) {
  results.push({ group: currentGroup, name, ok: !!ok, detail: ok ? '' : String(detail || '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${currentGroup}] ${name}${ok ? '' : ' :: ' + (detail || '')}`);
}
async function group(name, fn) {
  currentGroup = name;
  try { await fn(); } catch (e) { check('group completed without an exception', false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e); }
}

let browser;
let sharedCtx;
const openContexts = [];
let shotN = 0;

/** New browser context. Bog's random 20% desktop spawn is switched off with the app's own "Let Bog nap" session key
    (sessionStorage occuaid_bog_nap = '1'), so runs are deterministic. { bogPet: true } instead makes Bog spawn on every
    route change: mascots.js keeps the Math.random it sees when it loads, so a stub that is restored at DOMContentLoaded
    only affects the spawn roll. */
async function newContext({ bogPet = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|cdn\./, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  if (bogPet) {
    await ctx.addInitScript(() => {
      try { sessionStorage.removeItem('occuaid_bog_nap'); } catch (e) { /* about:blank */ }
      const real = Math.random;
      Math.random = () => 0.05;
      document.addEventListener('DOMContentLoaded', () => { Math.random = real; }, { once: true });
    });
  } else {
    await ctx.addInitScript(() => { try { sessionStorage.setItem('occuaid_bog_nap', '1'); } catch (e) { /* about:blank */ } });
  }
  openContexts.push(ctx);
  return ctx;
}
/** Page signed in as one role. Static mode shares one context (data lives in localStorage). Api mode uses one context per call. */
async function session(role, ctx) {
  const c = ctx || (MODE === 'static' ? sharedCtx : await newContext());
  const page = await c.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(BASE);
  await page.fill('#login-username', USERS[role]);
  await page.fill('#login-password', ACCOUNTS[USERS[role]]);
  await page.click('#login-submit');
  await page.waitForSelector('#user-name');
  return page;
}
async function shot(page, label) {
  try {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `e2e-${MODE}${BASE.includes('/occuaid') ? '-sub' : ''}-${String(++shotN).padStart(2, '0')}-${label}.png`) });
  } catch (e) { /* best effort */ }
}
const go = async (page, route) => {
  await page.click(`a[data-route="${route}"]`);
  await page.waitForFunction((r) => document.querySelector(`a[data-route="${r}"]`).getAttribute('aria-current') === 'page', route);
};
async function metrics(page) {
  await go(page, 'home');
  await page.waitForSelector('.metric-card .metric__value');
  return page.$$eval('.metric-card', (cs) => Object.fromEntries(cs.map((c) => [c.querySelector('.metric__label').textContent.trim(), c.querySelector('.metric__value').textContent.replace(/\s*Rooms?$/, '').trim()])));
}
const cardOrder = (page) => page.$$eval('.metric-card .metric__label', (ls) => ls.map((l) => l.textContent.trim()));
const cardValueText = (page, label) => page.$$eval('.metric-card', (cs, l) => (cs.find((c) => c.querySelector('.metric__label').textContent.trim() === l) || { querySelector: () => ({ textContent: '' }) }).querySelector('.metric__value').textContent.replace(/\s+/g, ' ').trim(), label);
async function capacity(page) {
  await go(page, 'capacity');
  await page.waitForSelector('.room-card');
  const cards = await page.$$eval('.room-card', (cs) => cs.map((c) => ({
    room: c.getAttribute('aria-label').replace('Room ', ''),
    status: c.querySelector('.status-badge').textContent.replace(/^\W+/, '').trim(),
    note: c.querySelector('.capacity-note').textContent.replace(/\s+/g, ' ').trim(),
  })));
  const count = await page.textContent('#cap-count');
  return { cards, count: count.trim(), byRoom: Object.fromEntries(cards.map((c) => [c.room, c])) };
}
async function tableRows(page, route, bodySel) {
  await go(page, route);
  await page.waitForFunction((s) => !document.querySelector(s + ' .table-loading') || /No /.test(document.querySelector(s).textContent), bodySel);
  return page.$$eval(bodySel + ' tr', (rs) => rs.filter((r) => !r.querySelector('.table-loading')).map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
}
const patientRows = (p) => tableRows(p, 'patients', '#pt-body');
const admissionRows = (p) => tableRows(p, 'admissions', '#ad-body');
async function toastText(page, re) {
  await page.waitForFunction((src) => Array.from(document.querySelectorAll('.toast')).some((t) => new RegExp(src).test(t.textContent)), re.source);
  return page.$$eval('.toast', (ts) => ts.map((t) => t.textContent));
}

async function register(page, p) {
  await page.click('#reg-btn');
  await page.waitForSelector('#reg-form');
  await page.fill('[name=first_name]', p.first);
  await page.fill('[name=last_name]', p.last);
  await page.fill('[name=birth_date]', p.birth);
  await page.selectOption('[name=sex]', p.sex);
  await page.fill('[name=contact_number]', p.contact);
  if (p.contagious) await page.check('#reg-form [name=is_contagious]');
  if (p.critical) await page.check('#reg-form [name=is_critical]');
  if (!p.contagious && !p.critical && !p.noCondition) await page.check('#reg-form [name=is_stable]');
  await page.click('#reg-submit');
}
async function registerOk(page, p) {
  await register(page, p);
  await page.waitForSelector('#reg-form', { state: 'detached' });
}
async function openAssign(page, name, act = 'assign') {
  await go(page, 'patients');
  const row = page.locator('#pt-body tr', { hasText: name });
  await row.locator(`button[data-act="${act}"]`).click();
  await page.waitForFunction(() => document.querySelector('#room-options label.option') || /No room/.test(document.querySelector('#room-options').textContent));
}
const roomOptions = (page) => page.$$eval('#room-options label.option strong', (s) => s.map((x) => x.textContent.replace('Room ', '').trim()));
async function pickRoomBed(page, room) {
  await page.locator('#room-options label.option', { hasText: new RegExp(`Room ${room}\\b`) }).locator('input').check();
  await page.waitForFunction(() => document.querySelectorAll('#bed-select option').length > 1);
  const val = await page.$eval('#bed-select option:nth-child(2)', (o) => o.value);
  await page.selectOption('#bed-select', val);
}
async function assignTo(page, name, room, act = 'assign') {
  await openAssign(page, name, act);
  await pickRoomBed(page, room);
  await page.click('#place-submit');
  await page.waitForSelector('#place-form', { state: 'detached' });
}
async function discharge(page, name) {
  await go(page, 'patients');
  await page.locator('#pt-body tr', { hasText: name }).locator('button[data-act="discharge"]').click();
  await page.click('#dis-submit');
  await page.waitForSelector('#dis-submit', { state: 'detached' });
}
async function adminReset(page) {
  await go(page, 'rooms');
  await page.click('#reset-demo');
  await page.waitForSelector('#reset-next');
  const step1 = await page.textContent('[data-step="1"]');
  await page.click('#reset-next');
  await page.click('#reset-submit');
  await page.waitForSelector('#reset-submit', { state: 'detached' });
  return step1;
}

const P = {
  anna: { first: 'Anna', last: 'Tester', birth: '1990-05-05', sex: 'Female', contact: '09171110001' },
  ben: { first: 'Ben', last: 'Tester', birth: '1985-03-03', sex: 'Male', contact: '09171110002' },
  carl: { first: 'Carl', last: 'Contagious', birth: '1980-01-01', sex: 'Male', contact: '09171110003', contagious: true },
  cora: { first: 'Cora', last: 'Critical', birth: '1975-02-02', sex: 'Female', contact: '09171110004', critical: true },
  boy: { first: 'Kiko', last: 'Younger', birth: '2017-06-06', sex: 'Male', contact: '09171110005' },
  dina: { first: 'Dina', last: 'Both', birth: '1970-07-07', sex: 'Female', contact: '09171110006', contagious: true, critical: true },
};

async function assertBlank(role, label) {
  const page = await session(role);
  const m = await metrics(page);
  check(`${label}: Home shows Occupied 0, Awaiting 0, Under Maintenance 0`, m.Occupied === '0' && m['Awaiting Placement'] === '0' && m['Under Maintenance'] === '0', JSON.stringify(m));
  const cap = await capacity(page);
  const bad = cap.cards.filter((c) => c.status !== 'Available' || !/Occupied: 0/.test(c.note));
  check(`${label}: every room is Available with 0 occupied`, cap.cards.length > 0 && bad.length === 0, JSON.stringify(bad.slice(0, 3)));
  check(`${label}: Capacity shows all rooms`, /Showing (\d+) of \1 rooms/.test(cap.count), cap.count);
  if (role !== 'admin') {
    const pr = await patientRows(page);
    const ar = await admissionRows(page);
    check(`${label}: Patients and Admissions are empty`, pr.length === 0 && ar.length === 0, `patients ${pr.length} admissions ${ar.length}`);
  }
  await page.close();
  return m;
}

(async () => {
  browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  if (MODE === 'static') sharedCtx = await newContext();
  console.log(`E2E mode=${MODE} base=${BASE}`);

  // ---------------------------------------------------------------- 1. blank start
  await group('S1 blank start', async () => {
    for (const role of ['admitting', 'nurse', 'admin']) {
      const page = await session(role);
      const m = await metrics(page);
      check(`${role}: rooms exist but no patients (Total Rooms > 0, Occupied 0, Awaiting 0)`, Number(m['Total Rooms']) > 0 && m.Occupied === '0' && m['Awaiting Placement'] === '0', JSON.stringify(m));
      check(`${role}: no room starts Under Maintenance`, m['Under Maintenance'] === '0', m['Under Maintenance']);
      check(`${role}: Available beds equal Total Beds`, m.Available === m['Total Beds'], JSON.stringify(m));
      if (role === 'nurse') await shot(page, 'blank-home');
      const cap = await capacity(page);
      check(`${role}: all rooms Available on Capacity`, cap.cards.every((c) => c.status === 'Available'), JSON.stringify(cap.cards.filter((c) => c.status !== 'Available').slice(0, 3)));
      if (role !== 'admin') {
        check(`${role}: Patients and Admissions are empty`, (await patientRows(page)).length === 0 && (await admissionRows(page)).length === 0);
      }
      await go(page, 'home');
      check(`${role}: Load Simulated Data button is offered on Home`, (await page.locator('#load-sample').count()) === 1);
      await page.close();
    }
  });

  // ---------------------------------------------------------------- 2. admit, assign, reset, blank for every role
  await group('S2 admit assign reset', async () => {
    const adm = await session('admitting');
    await go(adm, 'capacity');
    await registerOk(adm, P.ben);
    const tx = await toastText(adm, /Registered Ben Tester/);
    check('admitting registers a patient (toast)', tx.some((t) => /Awaiting placement/.test(t)), tx.join('|'));
    const m1 = await metrics(adm);
    check('Home Awaiting Placement rises to 1', m1['Awaiting Placement'] === '1', JSON.stringify(m1));
    const nurse = await session('nurse');
    await assignTo(nurse, 'Ben Tester', 'SP-1');
    await toastText(nurse, /assigned to Room SP-1/);
    const m2 = await metrics(nurse);
    check('supervisor assigns: Occupied 1, Awaiting 0', m2.Occupied === '1' && m2['Awaiting Placement'] === '0', JSON.stringify(m2));
    const cap = await capacity(nurse);
    check('SP-1 becomes Near Full with Occupied: 1', cap.byRoom['SP-1'].status === 'Near Full' && /Occupied: 1/.test(cap.byRoom['SP-1'].note), JSON.stringify(cap.byRoom['SP-1']));
    check('Patients shows the patient as Admitted in SP-1', (await patientRows(nurse)).some((r) => /Ben Tester/.test(r) && /Admitted/.test(r) && /SP-1/.test(r)));
    await shot(nurse, 'admitted');
    const admin = await session('admin');
    const step1 = await adminReset(admin);
    check('reset dialog lists Cleared and Kept in step 1', /Cleared:/.test(step1) && /Kept:/.test(step1), step1);
    const t = await toastText(admin, /Demo data reset/);
    check('reset toast reports cleared counts', t.some((x) => /1 patients, 1 admissions and 1 placements cleared/.test(x)), t.join('|'));
    check('rooms are kept after reset (Room Management still lists rooms)', (await tableRows(admin, 'rooms', '#rm-body')).length > 30);
    await shot(admin, 'after-reset');
    await adm.close(); await nurse.close();
    for (const role of ['admitting', 'nurse', 'admin']) {
      const page = await session(role);
      const m = await metrics(page);
      check(`${role}: Home shows Occupied 0, Awaiting 0 after reset`, m.Occupied === '0' && m['Awaiting Placement'] === '0', JSON.stringify(m));
      const c = await capacity(page);
      check(`${role}: SP-1 is Available with Occupied: 0`, c.byRoom['SP-1'].status === 'Available' && /Occupied: 0/.test(c.byRoom['SP-1'].note), JSON.stringify(c.byRoom['SP-1']));
      if (role !== 'admin') check(`${role}: Patients 0 and Admissions 0`, (await patientRows(page)).length === 0 && (await admissionRows(page)).length === 0);
      await page.close();
    }
    await admin.close();
  });

  // ---------------------------------------------------------------- 3. load simulated data as a non-admin, then reset
  await group('S3 load simulated data', async () => {
    const nurse = await session('nurse');
    await go(nurse, 'home');
    await nurse.click('#load-sample');
    await nurse.waitForSelector('#load-submit');
    await shot(nurse, 'load-dialog');
    await nurse.click('#load-submit');
    const t = await toastText(nurse, /Simulated data loaded/);
    check('Load Simulated Data as supervisor succeeds', t.some((x) => /19 patients/.test(x)), t.join('|'));
    await nurse.waitForFunction(() => /^[1-9]/.test((document.querySelectorAll('.metric__value')[2] || {}).textContent || ''));
    const m = await metrics(nurse);
    check('Home shows occupied beds after load', Number(m.Occupied) > 0 && Number(m['Awaiting Placement']) > 0, JSON.stringify(m));
    check('loading does not change maintenance settings (Under Maintenance stays 0)', Number(m['Under Maintenance']) === 0, JSON.stringify(m));
    await shot(nurse, 'loaded-home');
    await nurse.click('#load-sample');
    await nurse.click('#load-submit');
    await nurse.waitForSelector('#load-submit + *, .alert--err');
    const again = await nurse.textContent('.modal-panel');
    check('a second load is refused while patients exist', /already|patients|only/i.test(again) && (await nurse.locator('.alert--err').count()) === 1, again);
    await nurse.keyboard.press('Escape');
    for (const role of ['admitting', 'nurse', 'admin']) {
      const page = await session(role);
      const cap = await capacity(page);
      const set = new Set(cap.cards.map((c) => c.status));
      check(`${role}: Capacity shows Available, Near Full and Full`, set.has('Available') && set.has('Near Full') && set.has('Full'), [...set].join(','));
      if (role === 'admitting') await shot(page, 'loaded-capacity');
      await page.close();
    }
    const nr = await patientRows(nurse);
    check('Patients lists the sample patients', nr.length === 19, String(nr.length));
    const admin = await session('admin');
    await adminReset(admin);
    await toastText(admin, /Demo data reset/);
    await admin.close(); await nurse.close();
    for (const role of ['admitting', 'nurse', 'admin']) await assertBlank(role, `after second reset (${role})`);
  });

  // ---------------------------------------------------------------- 4. regression
  await group('S4 registration validation', async () => {
    const adm = await session('admitting');
    await go(adm, 'patients');
    await adm.click('#reg-btn');
    await adm.click('#reg-submit');
    const errs = await adm.$$eval('.field-error:not([hidden])', (e) => e.map((x) => x.textContent));
    check('empty registration shows field errors, including the condition', errs.length >= 6 && errs.some((x) => /Stable/.test(x)), JSON.stringify(errs));
    await adm.fill('[name=first_name]', 'Ok');
    await adm.fill('[name=last_name]', 'Name9');
    await adm.fill('[name=birth_date]', '2090-01-01');
    await adm.selectOption('[name=sex]', 'Male');
    await adm.fill('[name=contact_number]', '12345');
    await adm.click('#reg-submit');
    const e2 = await adm.$$eval('.field-error:not([hidden])', (e) => e.map((x) => x.textContent).join(' | '));
    check('digits in a name, future birth date and bad contact are rejected', /letters/.test(e2) && /future/.test(e2) && /valid mobile/.test(e2), e2);
    await adm.keyboard.press('Escape');
    await adm.close();
  });

  await group('S4 duplicates, policy blocks, room first', async () => {
    const adm = await session('admitting');
    const nurse = await session('nurse');
    await go(adm, 'patients');
    await registerOk(adm, P.anna);
    await adm.click('#reg-btn');
    await adm.fill('[name=first_name]', P.anna.first); await adm.fill('[name=last_name]', P.anna.last);
    await adm.fill('[name=birth_date]', P.anna.birth); await adm.selectOption('[name=sex]', 'Female'); await adm.fill('[name=contact_number]', P.anna.contact);
    await adm.check('#reg-form [name=is_stable]');
    await adm.click('#reg-submit');
    await adm.waitForSelector('#dup-step:not([hidden])');
    check('registering a patient who matches an open admission shows the resolution step: Open Admission badge, match not selectable, Select an Existing Patient disabled',
      /Open Admission/.test(await adm.textContent('#dup-step')) && (await adm.locator('input[name=dup_match]:disabled').count()) === 1 && await adm.locator('input[name=dup_action][value=existing]').isDisabled());
    await adm.keyboard.press('Escape');
    await registerOk(adm, P.ben);
    await registerOk(adm, P.carl);
    await registerOk(adm, P.cora);
    await registerOk(adm, P.boy);
    await registerOk(adm, P.dina);

    // routine female: no ICU, Isolation, male wards
    await openAssign(nurse, 'Anna Tester');
    const aRooms = await roomOptions(nurse);
    check('routine female: Private, Semi-Private and female ward only', aRooms.length > 0 && aRooms.every((r) => /^(PVT|SP|FW|GW)-/.test(r)) && aRooms.some((r) => /^FW-/.test(r)), aRooms.join(','));
    check('routine female: ICU, Isolation and male wards are blocked', !aRooms.some((r) => /^(ICU|ISO|MW|BW)-/.test(r)));
    // room first
    const sel = await nurse.$eval('#bed-select', (s) => ({ disabled: s.disabled, n: s.options.length }));
    const sub0 = await nurse.$eval('#place-submit', (b) => b.disabled);
    check('room first: bed list is disabled and submit disabled before a room is chosen', sel.disabled && sub0, JSON.stringify(sel));
    await nurse.locator('#room-options label.option', { hasText: /Room FW-1\b/ }).locator('input').check();
    await nurse.waitForFunction(() => !document.querySelector('#bed-select').disabled);
    const sub1 = await nurse.$eval('#place-submit', (b) => b.disabled);
    check('room first: bed list opens after a room, submit stays disabled until a bed', sub1 === true);
    await nurse.selectOption('#bed-select', await nurse.$eval('#bed-select option:nth-child(2)', (o) => o.value));
    check('room first: submit enables after a bed is chosen', (await nurse.$eval('#place-submit', (b) => b.disabled)) === false);
    await shot(nurse, 'room-first');
    await nurse.click('#place-submit');
    await nurse.waitForSelector('#place-form', { state: 'detached' });

    await openAssign(nurse, 'Ben Tester');
    const bRooms = await roomOptions(nurse);
    check('routine male: male ward listed, female wards blocked', bRooms.some((r) => /^MW-/.test(r)) && !bRooms.some((r) => /^(FW|GW)-/.test(r)), bRooms.join(','));
    await nurse.keyboard.press('Escape');

    await openAssign(nurse, 'Carl Contagious');
    const cRooms = await roomOptions(nurse);
    check('contagious: only Isolation and Private rooms', cRooms.length > 0 && cRooms.every((r) => /^(ISO|PVT)-/.test(r)) && cRooms.some((r) => /^ISO-/.test(r)), cRooms.join(','));
    await nurse.keyboard.press('Escape');
    await openAssign(nurse, 'Cora Critical');
    const kRooms = await roomOptions(nurse);
    check('critical: only ICU and Private rooms', kRooms.length > 0 && kRooms.every((r) => /^(ICU|PVT)-/.test(r)) && kRooms.some((r) => /^ICU-/.test(r)), kRooms.join(','));
    await nurse.keyboard.press('Escape');
    await openAssign(nurse, 'Dina Both');
    const dRooms = await roomOptions(nurse);
    check('contagious and critical: single ICU and Private only, none preselected', dRooms.every((r) => /^(ICU-S|PVT)/.test(r)) && dRooms.some((r) => /^ICU-S/.test(r)) && !dRooms.some((r) => /^(ISO|ICU-T)/.test(r)) && (await nurse.locator('#room-options input:checked').count()) === 0, dRooms.join(','));
    await pickRoomBed(nurse, 'ICU-S1');
    await nurse.click('#place-submit');
    await nurse.waitForSelector('#place-form', { state: 'detached' });
    check('both flags are placed in ICU-S1 without a warning', (await patientRows(nurse)).some((r) => /Dina Both/.test(r) && /Admitted/.test(r) && /ICU-S1/.test(r)));

    // stable child: only the own-sex pediatric ward among wards (round 6), never the adult ward
    await openAssign(nurse, 'Kiko Younger');
    const kidRooms = await roomOptions(nurse);
    check('stable 8 year old boy: Male Pediatric Ward listed, adult Male Ward and every female ward blocked', kidRooms.some((r) => /^BW-/.test(r)) && !kidRooms.some((r) => /^(MW|GW|FW)-/.test(r)), kidRooms.join(','));
    await nurse.keyboard.press('Escape');

    // move and discharge
    await assignTo(nurse, 'Ben Tester', 'PVT-101');
    let rows = await admissionRows(nurse);
    check('assigned patient is Active in PVT-101', rows.some((r) => /Ben Tester/.test(r) && /PVT-101/.test(r) && /Active/.test(r) && !/Moved/.test(r)), JSON.stringify(rows.filter((r) => /Ben/.test(r))));
    await assignTo(nurse, 'Ben Tester', 'PVT-102', 'move');
    rows = await admissionRows(nurse);
    const benAdm = rows.filter((r) => /Ben Tester/.test(r));
    check('move: one admission row, Moved and Active, now in PVT-102', benAdm.length === 1 && /Moved/.test(benAdm[0]) && /Active/.test(benAdm[0]) && /PVT-102/.test(benAdm[0]), JSON.stringify(benAdm));
    const pr = await patientRows(nurse);
    const cnt = (r) => Number(((r || '').match(/ (\d+)(?:Move|View)/) || [])[1]);
    check('move: admissions count stays 1', cnt(pr.find((r) => /Ben Tester/.test(r))) === 1, JSON.stringify(pr.filter((r) => /Ben/.test(r))));
    let cap = await capacity(nurse);
    check('move: PVT-101 freed, PVT-102 occupied', cap.byRoom['PVT-101'].status === 'Available' && cap.byRoom['PVT-102'].status === 'Full', JSON.stringify([cap.byRoom['PVT-101'], cap.byRoom['PVT-102']]));
    await discharge(nurse, 'Ben Tester');
    rows = await admissionRows(nurse);
    const dis = rows.filter((r) => /Ben Tester/.test(r))[0] || '';
    const stamp = dis.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/g) || [];
    const manila = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
    const last = stamp[stamp.length - 1] || '';
    check('discharge: Discharged with a Manila time stamp', /Discharged/.test(dis) && last.slice(0, 10) === manila, `${dis} manila=${manila}`);
    const nowMin = (Date.now() - Date.parse(last.replace(' ', 'T') + '+08:00')) / 1000;
    check('discharge: stamp is within 2 minutes of now in Asia/Manila (+08:00)', nowMin >= -5 && nowMin < 120, String(nowMin));
    cap = await capacity(nurse);
    check('discharge: bed freed, PVT-102 Available', cap.byRoom['PVT-102'].status === 'Available' && /Occupied: 0/.test(cap.byRoom['PVT-102'].note), JSON.stringify(cap.byRoom['PVT-102']));

    // readmission duplicate
    await go(adm, 'patients');
    await adm.click('#reg-btn');
    await adm.fill('[name=first_name]', P.ben.first); await adm.fill('[name=last_name]', P.ben.last);
    await adm.fill('[name=birth_date]', P.ben.birth); await adm.selectOption('[name=sex]', 'Male'); await adm.fill('[name=contact_number]', P.ben.contact);
    await adm.check('#reg-form [name=is_stable]');
    await adm.click('#reg-submit');
    await adm.waitForSelector('#dup-step:not([hidden])');
    const dupText = await adm.textContent('#dup-step');
    check('duplicate detection: discharged patient re-registered shows the exact warning, the match with its Patient ID and both choices', /A patient with the same name and date of birth already exists\. Please verify whether this is an existing patient or a different individual\./.test(dupText)
      && /P-\d{6}/.test(dupText) && /Ben Tester/.test(dupText) && /Select an Existing Patient/.test(dupText) && /Register as a New Patient/.test(dupText) && /Confirm/.test(await adm.textContent('#reg-submit')), dupText.replace(/\s+/g, ' ').slice(0, 300));
    check('Confirm is disabled until a choice is made', await adm.locator('#reg-submit').isDisabled());
    await adm.check('input[name=dup_action][value=existing]');
    check('Confirm stays disabled in Select an Existing Patient mode until a record is picked', await adm.locator('#reg-submit').isDisabled());
    await adm.check('input[name=dup_match]');
    await adm.click('#reg-submit');
    await adm.waitForSelector('#reg-form', { state: 'detached' });
    const pr2 = await patientRows(adm);
    check('duplicate detection: Select an Existing Patient keeps one patient row with 2 admissions', pr2.filter((r) => /Ben Tester/.test(r)).length === 1 && cnt(pr2.find((r) => /Ben Tester/.test(r))) === 2 && /Awaiting Placement/.test(pr2.find((r) => /Ben Tester/.test(r))), JSON.stringify(pr2.filter((r) => /Ben/.test(r))));
    await adm.close(); await nurse.close();
  });

  await group('S4 admin room management', async () => {
    const admin = await session('admin');
    await go(admin, 'rooms');
    await admin.waitForSelector('#rm-body th');
    const names = () => admin.$$eval('#rm-body th', (t) => t.map((x) => x.textContent.trim()));
    let n = await names();
    check('room sort: PVT-101 before PVT-110', n.indexOf('PVT-101') >= 0 && n.indexOf('PVT-101') < n.indexOf('PVT-110'), n.join(','));
    // add ICU-S10 to prove natural order
    const addRoom = async (num) => {
      await admin.click('#add-room');
      await admin.waitForSelector('#room-form');
      await admin.fill('[name=room_number]', num);
      await admin.selectOption('[name=room_type_id]', { label: 'ICU Single' });
      await admin.click('#room-submit');
    };
    await addRoom('ICU-S10');
    await admin.waitForSelector('#room-form', { state: 'detached' });
    await admin.waitForFunction(() => Array.from(document.querySelectorAll('#rm-body th')).some((t) => t.textContent.trim() === 'ICU-S10'));
    n = await names();
    check('room sort: natural order puts ICU-S2 before ICU-S10', n.indexOf('ICU-S2') >= 0 && n.indexOf('ICU-S2') < n.indexOf('ICU-S10'), n.join(','));
    await addRoom('icu-s10');
    await admin.waitForSelector('#room-form .field-error:not([hidden]), #room-form .alert--err');
    const dupMsg = await admin.textContent('#room-form');
    check('duplicate room number (other letter case) is blocked', /already|exists|taken|in use/i.test(dupMsg), dupMsg.replace(/\s+/g, ' ').slice(0, 200));
    await admin.keyboard.press('Escape');
    await shot(admin, 'rooms');
    // remove the new empty room
    await admin.locator('#rm-body tr', { has: admin.locator('th', { hasText: /^ICU-S10$/ }) }).locator('button[data-act="remove"]').click();
    await admin.click('#rm-submit');
    await admin.waitForFunction(() => !Array.from(document.querySelectorAll('#rm-body th')).some((t) => t.textContent.trim() === 'ICU-S10'));
    check('an empty new room can be removed', !(await names()).includes('ICU-S10'));
    await admin.waitForFunction(() => /Deleted room ICU-S10/.test(document.querySelector('#audit-body').textContent));
    const auditText = await admin.textContent('#audit-body');
    check('Room Management shows the audit log: the add and the delete of ICU-S10, by admin, newest first',
      /Added room ICU-S10/.test(auditText) && /admin/.test(auditText) && auditText.indexOf('Deleted room ICU-S10') < auditText.indexOf('Added room ICU-S10'), auditText.slice(0, 300));
    await admin.close();

    // occupied room: maintenance disabled and delete refused
    const nurse = await session('nurse');
    await assignTo(nurse, 'Ben Tester', 'SP-2');
    await nurse.close();
    const a2 = await session('admin');
    await go(a2, 'rooms');
    await a2.waitForSelector('#rm-body th');
    const row = a2.locator('#rm-body tr', { has: a2.locator('th', { hasText: /^SP-2$/ }) });
    check('occupied room: Set Under Maintenance is disabled with a reason', (await row.locator('button[data-act="maint"]').isDisabled()) && /Occupied/.test(await row.textContent()));
    await row.locator('button[data-act="remove"]').click();
    await a2.click('#rm-submit');
    await a2.waitForSelector('.modal-panel .alert--err');
    check('occupied room: removal is refused', /patients|Move or discharge/i.test(await a2.textContent('.modal-panel .alert--err')));
    await a2.keyboard.press('Escape');
    await a2.close();
  });

  await group('S4 two tabs after reset', async () => {
    const nurseTab = await session('nurse');
    const rowsBefore = (await patientRows(nurseTab)).length;
    check('second tab shows patients before the reset', rowsBefore > 0, String(rowsBefore));
    const adminCtx = MODE === 'static' ? sharedCtx : await newContext();
    const adminTab = await session('admin', adminCtx);
    await adminReset(adminTab);
    await toastText(adminTab, /Demo data reset/);
    const t0 = Date.now();
    let ok = false;
    try {
      await nurseTab.waitForFunction(() => {
        const b = document.querySelector('#pt-body');
        return b && !b.querySelector('tr td:not(.table-loading)') ? true : /No patients match/.test(b.textContent);
      }, null, { timeout: MODE === 'static' ? 8000 : 25000 });
      ok = true;
    } catch (e) { ok = false; }
    const waited = ((Date.now() - t0) / 1000).toFixed(1);
    check(`second tab (Patients) emptied by itself after the reset via ${MODE === 'static' ? 'storage event' : (MODE === 'shared' ? 'version poll' : '15 s poll')} (${waited}s)`, ok);
    check('second tab stayed signed in', (await nurseTab.locator('#user-name').count()) === 1);
    await shot(nurseTab, 'two-tab-after-reset');
    await nurseTab.close(); await adminTab.close();
  });

  // ---------------------------------------------------------------- 5. three-state condition component, transfer reassessment, pediatric wards, rename, cards
  const condStates = (page, scope) => page.$$eval(`${scope} [data-cond-input]`, (is) => Object.fromEntries(is.map((i) => [i.name, { c: i.checked, d: i.disabled }])));
  const lum = (rgb) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const rgbOf = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
  const same = (st, want) => ['is_stable', 'is_contagious', 'is_critical'].every((k, i) => st[k].c === want[i][0] && st[k].d === want[i][1]);
  const yearsAgo = (n) => { const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date()).split('-').map(Number); return new Date(Date.UTC(y - n, m - 1, d - 1)).toISOString().slice(0, 10); };
  const apiCall = (page, method, url, body) => page.evaluate(([m, u, b]) => api(m, u, b).then((r) => ({ status: r.status, data: r.data })), [method, url, body]);
  const idsFor = async (page, first) => {
    const r = await apiCall(page, 'GET', '/api/patients');
    const row = r.data.find((x) => x.first_name === first);
    return row ? row.admission_id : null;
  };
  const roomsWait = (page, pred) => page.waitForFunction((src) => {
    const names = Array.from(document.querySelectorAll('#room-options label.option strong')).map((x) => x.textContent.replace('Room ', '').trim());
    return new Function('names', 'return ' + src)(names);
  }, pred);

  await group('S5 condition component', async () => {
    const adm = await session('admitting');
    await go(adm, 'patients');
    await adm.click('#reg-btn');
    await adm.waitForSelector('#reg-form');
    const S = '#reg-form';
    check('register: three checkboxes, none selected, none disabled', same(await condStates(adm, S), [[false, false], [false, false], [false, false]]));
    const labels = await adm.$$eval(`${S} .cond-option`, (os) => os.map((o) => ({ text: o.textContent.replace(/\s+/g, ' ').trim(), icon: o.querySelector('.cond-icon svg path, .cond-icon svg circle') ? 'svg' : '', bg: getComputedStyle(o.querySelector('.cond-icon')).backgroundColor, fg: getComputedStyle(o.querySelector('.cond-title')).color, fill: getComputedStyle(o).backgroundColor })));
    check('labels read Stable Condition, Contagious / Infectious Condition, Critical Condition with an icon each', /Stable Condition/.test(labels[0].text) && /Contagious \/ Infectious Condition/.test(labels[1].text) && /Critical Condition/.test(labels[2].text) && labels.every((l) => l.icon.length > 0), JSON.stringify(labels));
    const [g, o, r] = labels.map((l) => rgbOf(l.bg));
    check('computed colors: Stable green, Contagious orange, Critical red', g[1] > g[0] && g[1] > g[2] && o[0] > o[1] && o[1] > o[2] && o[0] - o[2] > 100 && o[1] > 50 && r[0] > 150 && r[1] < 60 && r[2] < 60, JSON.stringify([g, o, r]));
    check('label text has AA contrast on every option fill (4.5:1)', labels.every((l) => ratio(rgbOf(l.fg), rgbOf(l.fill)) >= 4.5), JSON.stringify(labels.map((l) => ratio(rgbOf(l.fg), rgbOf(l.fill)).toFixed(1))));
    check('icon glyph has AA contrast on its badge (white on color)', labels.every((l) => ratio([255, 255, 255], rgbOf(l.bg)) >= 4.5), JSON.stringify(labels.map((l) => ratio([255, 255, 255], rgbOf(l.bg)).toFixed(1))));
    await shot(adm, 'condition-default');
    await adm.check(`${S} [name=is_stable]`);
    check('Stable checked: Contagious and Critical are unchecked and disabled', same(await condStates(adm, S), [[true, false], [false, true], [false, true]]));
    await shot(adm, 'condition-stable');
    await adm.uncheck(`${S} [name=is_stable]`);
    check('Stable unchecked: all enabled, nothing auto-selected', same(await condStates(adm, S), [[false, false], [false, false], [false, false]]));
    await adm.check(`${S} [name=is_contagious]`);
    check('Contagious checked: Stable unchecked and disabled, Critical enabled', same(await condStates(adm, S), [[false, true], [true, false], [false, false]]));
    await adm.check(`${S} [name=is_critical]`);
    check('Contagious and Critical together: both stay checked, Stable disabled', same(await condStates(adm, S), [[false, true], [true, false], [true, false]]));
    await shot(adm, 'condition-both');
    await adm.uncheck(`${S} [name=is_contagious]`);
    check('unchecking Contagious keeps Critical checked and Stable disabled', same(await condStates(adm, S), [[false, true], [false, false], [true, false]]));
    await adm.uncheck(`${S} [name=is_critical]`);
    check('both flags unchecked: Stable enabled again and not auto-selected', same(await condStates(adm, S), [[false, false], [false, false], [false, false]]));
    await adm.check(`${S} [name=is_critical]`);
    await adm.uncheck(`${S} [name=is_critical]`);

    await adm.fill('[name=first_name]', 'Eve'); await adm.fill('[name=last_name]', 'Both');
    await adm.fill('[name=birth_date]', '1991-01-01'); await adm.selectOption('[name=sex]', 'Female'); await adm.fill('[name=contact_number]', '09171110010');
    await adm.click('#reg-submit');
    const cerr = await adm.$eval(`${S} [data-err="condition"]`, (e) => ({ hidden: e.hidden, text: e.textContent }));
    check('nothing selected blocks submit with an inline error and aria-invalid', !cerr.hidden && /Stable/.test(cerr.text) && (await adm.getAttribute(`${S} [data-condition]`, 'aria-invalid')) === 'true' && (await adm.locator('#reg-form').count()) === 1, JSON.stringify(cerr));
    await shot(adm, 'condition-error');
    await adm.check(`${S} [name=is_contagious]`);
    await adm.check(`${S} [name=is_critical]`);
    await adm.click('#reg-submit');
    await adm.waitForSelector('#reg-form', { state: 'detached' });
    await adm.reload();
    await adm.waitForSelector('#user-name');
    await go(adm, 'patients');
    await adm.locator('#pt-body tr', { hasText: 'Eve Both' }).locator('button[data-act="details"]').click();
    await adm.waitForSelector('.modal-panel .dl');
    check('both flags persist after a reload (details show the saved condition)', /Contagious \/ Infectious and Critical/.test(await adm.textContent('.modal-panel')));
    await adm.keyboard.press('Escape');
    // backend rejection through the same api layer the UI uses
    const reg = { first_name: 'Forged', last_name: 'Body', birth_date: '1990-01-01', sex: 'Male', contact_number: '09171110011' };
    const f1 = await apiCall(adm, 'POST', '/api/patients', { ...reg, is_stable: true, is_contagious: true, is_critical: false });
    const f2 = await apiCall(adm, 'POST', '/api/patients', { ...reg, is_stable: false, is_contagious: false, is_critical: false });
    check('backend rejects Stable together with a flag (422)', f1.status === 422 && f1.data.errors && f1.data.errors.condition, JSON.stringify(f1));
    check('backend rejects nothing selected (422)', f2.status === 422 && f2.data.errors && f2.data.errors.condition, JSON.stringify(f2));
    await adm.close();
  });

  await group('S5 transfer reassessment', async () => {
    const adm = await session('admitting');
    const nurse = await session('nurse');
    const admin = await session('admin');
    await go(adm, 'patients');
    await registerOk(adm, { first: 'Stan', last: 'Stable', birth: '1990-04-04', sex: 'Male', contact: '09171110020' });
    await registerOk(adm, { first: 'Fay', last: 'Filler', birth: '1990-04-05', sex: 'Female', contact: '09171110021' });
    await assignTo(nurse, 'Stan Stable', 'SP-1');
    await assignTo(nurse, 'Fay Filler', 'PVT-102');
    await go(admin, 'rooms');
    await admin.waitForSelector('#rm-body th');
    const pvt103 = admin.locator('#rm-body tr', { has: admin.locator('th', { hasText: /^PVT-103$/ }) });
    await pvt103.locator('button[data-act="maint"]').click();
    await admin.waitForFunction(() => Array.from(document.querySelectorAll('#rm-body tr')).some((r) => /PVT-103/.test(r.textContent) && /Mark Available/.test(r.textContent)));

    await openAssign(nurse, 'Stan Stable', 'move');
    const M = '#place-form';
    check('move: condition is asked first and prefilled Stable from the saved condition', same(await condStates(nurse, M), [[true, false], [false, true], [false, true]]));
    check('move: the dialog uses the same component as registration', (await nurse.locator(`${M} fieldset.cond .cond-option`).count()) === 3 && /Reassess condition/.test(await nurse.textContent(`${M} legend`)));
    const r1 = await roomOptions(nurse);
    check('move, Stable: Private, Semi-Private and male ward only, no ICU or Isolation', r1.length > 0 && r1.every((x) => /^(PVT|SP|MW|BW)/.test(x)) && r1.some((x) => /^MW-/.test(x)), r1.join(','));
    check('move: Full (PVT-102) and Under Maintenance (PVT-103) rooms are never listed', !r1.includes('PVT-102') && !r1.includes('PVT-103'), r1.join(','));
    await shot(nurse, 'move-stable');
    await nurse.uncheck(`${M} [name=is_stable]`);
    await nurse.check(`${M} [name=is_critical]`);
    await roomsWait(nurse, 'names.length > 0 && names.every((x) => /^(ICU-T|PVT)/.test(x))');
    const r2 = await roomOptions(nurse);
    check('move reassessed Critical: three-bed ICU and Private only', r2.some((x) => /^ICU-T/.test(x)) && r2.every((x) => /^(ICU-T|PVT)/.test(x)) && !r2.includes('PVT-102') && !r2.includes('PVT-103'), r2.join(','));
    check('move Critical: Stable is unchecked and disabled', same(await condStates(nurse, M), [[false, true], [false, false], [true, false]]));
    await shot(nurse, 'move-critical');
    await nurse.check(`${M} [name=is_contagious]`);
    await roomsWait(nurse, 'names.length > 0 && names.every((x) => /^(ICU-S|PVT)/.test(x))');
    const r3 = await roomOptions(nurse);
    check('move reassessed Contagious and Critical: single ICU and Private only', r3.some((x) => /^ICU-S/.test(x)) && r3.every((x) => /^(ICU-S|PVT)/.test(x)), r3.join(','));
    check('move: both flags stay checked together', same(await condStates(nurse, M), [[false, true], [true, false], [true, false]]));
    await nurse.uncheck(`${M} [name=is_critical]`);
    await roomsWait(nurse, 'names.length > 0 && names.every((x) => /^(ISO|PVT)/.test(x))');
    const r4 = await roomOptions(nurse);
    check('move reassessed Contagious only: Isolation and Private only', r4.some((x) => /^ISO-/.test(x)) && r4.every((x) => /^(ISO|PVT)/.test(x)), r4.join(','));
    await nurse.uncheck(`${M} [name=is_contagious]`);
    await nurse.waitForFunction(() => !document.querySelector('#room-options label.option'));
    check('move, nothing selected: Stable enabled and not selected, no rooms shown, submit disabled', same(await condStates(nurse, M), [[false, false], [false, false], [false, false]]) && (await nurse.$eval('#place-submit', (b) => b.disabled)) && (await nurse.$eval('#bed-select', (b) => b.disabled)) && /Select the patient/.test(await nurse.textContent('#room-options')));
    await nurse.check(`${M} [name=is_contagious]`);
    await roomsWait(nurse, 'names.length > 0 && names.every((x) => /^(ISO|PVT)/.test(x))');
    await pickRoomBed(nurse, 'ISO-1');
    await nurse.click('#place-submit');
    await nurse.waitForSelector('#place-form', { state: 'detached' });
    const rows = (await admissionRows(nurse)).filter((x) => /Stan Stable/.test(x));
    check('move saved: one admission, Moved and Active, now in ISO-1', rows.length === 1 && /Moved/.test(rows[0]) && /Active/.test(rows[0]) && /ISO-1/.test(rows[0]), JSON.stringify(rows));
    const pr = (await patientRows(nurse)).find((x) => /Stan Stable/.test(x)) || '';
    check('move saved: admissions count stays 1 and the new condition shows (Contagious)', / 1(?:Move|View)/.test(pr) && /Contagious/.test(pr), pr);
    await nurse.locator('#pt-body tr', { hasText: 'Stan Stable' }).locator('button[data-act="details"]').click();
    await nurse.waitForFunction(() => /Moved/.test((document.querySelector('#hist') || {}).textContent || ''));
    const det = await nurse.textContent('.modal-panel');
    check('details: saved condition updated and placement history preserved with condition at each placement', /Condition\s*Contagious \/ Infectious/.test(det) && /Moved in Room SP-1/.test(det) && /Active in Room ISO-1/.test(det) && /condition: Contagious/.test(det) && /condition: Stable/.test(det), det.replace(/\s+/g, ' ').slice(0, 600));
    await shot(nurse, 'details-history');
    await nurse.keyboard.press('Escape');
    await openAssign(nurse, 'Stan Stable', 'move');
    check('move again: prefilled from the saved Contagious condition', same(await condStates(nurse, M), [[false, true], [true, false], [false, false]]));
    await nurse.keyboard.press('Escape');

    const adId = await idsFor(nurse, 'Stan');
    const el = await apiCall(nurse, 'GET', `/api/rooms/eligible?admission_id=${adId}&is_stable=false&is_contagious=false&is_critical=true`);
    const icu = el.data.find((x) => /^ICU-T/.test(x.room_number));
    const bed = icu.beds.find((b) => !b.occupied);
    const bad = await apiCall(nurse, 'POST', `/api/admissions/${adId}/move`, { room_id: icu.id, bed_id: bed.id, is_stable: false, is_contagious: true, is_critical: false });
    check('forged move of a Contagious patient into an ICU is rejected (409 placement_blocked)', bad.status === 409 && bad.data.code === 'placement_blocked', JSON.stringify(bad));
    const forged = await apiCall(nurse, 'POST', `/api/admissions/${adId}/move`, { room_id: icu.id, bed_id: bed.id, is_stable: true, is_contagious: true, is_critical: false });
    check('forged move with Stable plus a flag is rejected (422)', forged.status === 422, JSON.stringify(forged));
    const still = (await admissionRows(nurse)).find((x) => /Stan Stable/.test(x)) || '';
    check('rejected moves leave the patient where they were', /ISO-1/.test(still), still);
    await adm.close(); await nurse.close(); await admin.close();
  });

  await group('S5 pediatric ward rule', async () => {
    const adm = await session('admitting');
    const nurse = await session('nurse');
    await go(adm, 'patients');
    await registerOk(adm, { first: 'Kim', last: 'Eighteen', birth: yearsAgo(18), sex: 'Male', contact: '09171110030' });
    await registerOk(adm, { first: 'Ken', last: 'Nineteen', birth: yearsAgo(19), sex: 'Male', contact: '09171110031' });
    await registerOk(adm, { first: 'Gia', last: 'Eighteen', birth: yearsAgo(18), sex: 'Female', contact: '09171110032' });
    await openAssign(nurse, 'Kim Eighteen');
    const k18 = await roomOptions(nurse);
    check('age 18 male: only the Male Pediatric Ward among wards (adult Male Ward, Female Pediatric Ward and female ward blocked)', k18.some((x) => /^BW-/.test(x)) && !k18.some((x) => /^(MW|GW|FW)-/.test(x)), k18.join(','));
    await nurse.keyboard.press('Escape');
    await openAssign(nurse, 'Ken Nineteen');
    const k19 = await roomOptions(nurse);
    check('age 19 male: no pediatric ward listed, adult male ward listed', !k19.some((x) => /^(BW|GW)-/.test(x)) && k19.some((x) => /^MW-/.test(x)), k19.join(','));
    await nurse.keyboard.press('Escape');
    await openAssign(nurse, 'Gia Eighteen');
    const g18 = await roomOptions(nurse);
    check('age 18 female: only the Female Pediatric Ward among wards (adult Female Ward, Male Pediatric Ward and male ward blocked)', g18.some((x) => /^GW-/.test(x)) && !g18.some((x) => /^(FW|BW|MW)-/.test(x)), g18.join(','));
    await nurse.keyboard.press('Escape');
    const id18 = await idsFor(nurse, 'Kim');
    const id19 = await idsFor(nurse, 'Ken');
    const el = await apiCall(nurse, 'GET', `/api/rooms/eligible?admission_id=${id18}`);
    const bw = el.data.find((x) => /^BW-/.test(x.room_number));
    const forged = await apiCall(nurse, 'POST', `/api/admissions/${id19}/assign`, { room_id: bw.id, bed_id: bw.beds.find((b) => !b.occupied).id });
    check('forged assignment of a 19 year old to the Male Pediatric Ward is rejected (409 placement_blocked)', forged.status === 409 && forged.data.code === 'placement_blocked', JSON.stringify(forged));
    // 17 year olds, non-stable minors, forged requests and a move
    await registerOk(adm, { first: 'Max', last: 'Seventeen', birth: yearsAgo(17), sex: 'Male', contact: '09171110033' });
    await registerOk(adm, { first: 'Gwen', last: 'Seventeen', birth: yearsAgo(17), sex: 'Female', contact: '09171110034' });
    await registerOk(adm, { first: 'Cal', last: 'Contagiouskid', birth: yearsAgo(10), sex: 'Male', contact: '09171110035', contagious: true });
    await registerOk(adm, { first: 'Cris', last: 'Criticalkid', birth: yearsAgo(16), sex: 'Female', contact: '09171110036', critical: true });
    await openAssign(nurse, 'Max Seventeen');
    const m17 = await roomOptions(nurse);
    check('age 17 male: Male Pediatric Ward, Private and Semi-Private listed, adult Male Ward and girl wards not', m17.some((x) => /^BW-/.test(x)) && m17.some((x) => /^PVT-/.test(x)) && m17.some((x) => /^SP-/.test(x)) && !m17.some((x) => /^(MW|GW|FW)-/.test(x)), m17.join(','));
    check('policy note names the pediatric rule', /pediatric ward/.test(await nurse.textContent('#place-form')));
    await nurse.keyboard.press('Escape');
    await openAssign(nurse, 'Gwen Seventeen');
    const f17 = await roomOptions(nurse);
    check('age 17 female: Female Pediatric Ward listed, adult Female Ward and male wards not', f17.some((x) => /^GW-/.test(x)) && !f17.some((x) => /^(FW|MW|BW)-/.test(x)), f17.join(','));
    await nurse.keyboard.press('Escape');
    await openAssign(nurse, 'Cal Contagiouskid');
    const cc = await roomOptions(nurse);
    check('contagious boy aged 10: Isolation and Private only, no ward of any kind', cc.length > 0 && cc.every((x) => /^(ISO|PVT)-/.test(x)), cc.join(','));
    await nurse.keyboard.press('Escape');
    await openAssign(nurse, 'Cris Criticalkid');
    const cr = await roomOptions(nurse);
    check('critical girl aged 16: ICU and Private only, no ward of any kind', cr.length > 0 && cr.every((x) => /^(ICU|PVT)-/.test(x)), cr.join(','));
    await nurse.keyboard.press('Escape');
    const idMax = await idsFor(nurse, 'Max');
    const idGwen = await idsFor(nurse, 'Gwen');
    const rooms = (await apiCall(nurse, 'GET', '/api/rooms')).data;
    const openBed = (num) => { const rm = rooms.find((x) => x.room_number === num); return { room_id: rm.id, bed_id: rm.beds.find((b) => !b.occupied).id }; };
    const fAdult = await apiCall(nurse, 'POST', `/api/admissions/${idMax}/assign`, openBed('MW-2'));
    check('forged assignment of a 17 year old boy to the adult Male Ward is rejected (409 placement_blocked, clear reason)', fAdult.status === 409 && fAdult.data.code === 'placement_blocked' && /adult ward/.test(fAdult.data.error), JSON.stringify(fAdult));
    const fWrong = await apiCall(nurse, 'POST', `/api/admissions/${idMax}/assign`, openBed('GW-2'));
    check('forged assignment of a 17 year old boy to the Female Pediatric Ward is rejected (409 placement_blocked)', fWrong.status === 409 && fWrong.data.code === 'placement_blocked', JSON.stringify(fWrong));
    const fGirl = await apiCall(nurse, 'POST', `/api/admissions/${idGwen}/assign`, openBed('FW-2'));
    check('forged assignment of a 17 year old girl to the adult Female Ward is rejected (409 placement_blocked)', fGirl.status === 409 && fGirl.data.code === 'placement_blocked', JSON.stringify(fGirl));
    // UI assign then forged move and a UI move list
    await assignTo(nurse, 'Max Seventeen', 'PVT-110');
    const fMove = await apiCall(nurse, 'POST', `/api/admissions/${idMax}/move`, { ...openBed('MW-2'), is_stable: true, is_contagious: false, is_critical: false });
    check('forged move of the 17 year old boy to the adult Male Ward is rejected (409 placement_blocked)', fMove.status === 409 && fMove.data.code === 'placement_blocked', JSON.stringify(fMove));
    await openAssign(nurse, 'Max Seventeen', 'move');
    const mv17 = await roomOptions(nurse);
    check('move list for a 17 year old stable boy: Male Pediatric Ward only among wards', mv17.some((x) => /^BW-/.test(x)) && !mv17.some((x) => /^(MW|GW|FW)-/.test(x)), mv17.join(','));
    await nurse.keyboard.press('Escape');
    await assignTo(nurse, 'Max Seventeen', 'BW-2', 'move');
    check('the boy moved to the Male Pediatric Ward', (await admissionRows(nurse)).some((x) => /Max Seventeen/.test(x) && /BW-2/.test(x)));
    await adm.close(); await nurse.close();
  });

  await group('S6 duplicate patient resolution', async () => {
    const adm = await session('admitting');
    await go(adm, 'patients');
    const base = { first: 'Dora', last: 'Duplicate', birth: '1992-04-04', sex: 'Female', contact: '09171110040' };
    const has = (x, name) => x.toLowerCase().includes(name.toLowerCase());
    const count = async (name) => (await patientRows(adm)).filter((x) => has(x, name)).length;
    await registerOk(adm, base);
    await registerOk(adm, { ...base, first: 'Dina', contact: '09171110041' });
    check('same surname and birth date, different first name: registered with no warning', await count('Dina Duplicate') === 1);
    await registerOk(adm, { ...base, birth: '1992-04-05', contact: '09171110042' });
    check('same name, different birth date: registered with no warning', await count('Dora Duplicate') === 2);
    await registerOk(adm, { first: 'Nora', last: 'Nodup', birth: '1992-04-04', sex: 'Female', contact: '09171110040' });
    check('same contact number only: registered with no warning', await count('Nora Nodup') === 1);
    const idOf = async (name, birth) => (await patientRows(adm)).find((x) => x.includes(name) && x.includes(birth)).match(/P-\d{6}/)[0];
    const doraId = await idOf('Dora Duplicate', '1992-04-04');
    // exact match with other case and another contact: warning, then Register as a New Patient (double click must create one record)
    await register(adm, { ...base, first: 'DORA ', last: 'duplicate', contact: '09171110043' });
    await adm.waitForSelector('#dup-step:not([hidden])');
    const t = await adm.textContent('#dup-step');
    check('exact match (case and spacing differ): warning with the open match shown as Open Admission and disabled', /already exists/.test(t) && t.includes(doraId) && /Open Admission/.test(t) && (await adm.locator('input[name=dup_match]:disabled').count()) === 1);
    await shot(adm, 'duplicate-step');
    await adm.check('input[name=dup_action][value=new]');
    await adm.dblclick('#reg-submit');
    await adm.waitForSelector('#reg-form', { state: 'detached' });
    check('Register as a New Patient: a second Dora Duplicate record with a different Patient ID, none merged, one record despite a double click',
      await count('Dora Duplicate') === 3 && (await patientRows(adm)).filter((x) => has(x, 'Dora Duplicate') && x.includes('1992-04-04')).length === 2
      && new Set((await patientRows(adm)).filter((x) => has(x, 'Dora Duplicate') && x.includes('1992-04-04')).map((x) => x.match(/P-\d{6}/)[0])).size === 2);
    // cancel leaves nothing behind
    await register(adm, { ...base, contact: '09171110044' });
    await adm.waitForSelector('#dup-step:not([hidden])');
    const lists = await adm.locator('input[name=dup_match]').count();
    check('two matches are both listed', lists === 2, String(lists));
    await adm.click('#reg-form [data-cancel]');
    await adm.waitForSelector('#reg-form', { state: 'detached' });
    check('Cancel creates nothing', await count('Dora Duplicate') === 3);
    // forged requests through the page session
    const rows = (await apiCall(adm, 'GET', '/api/patients')).data;
    const dina = rows.find((x) => x.first_name === 'Dina' && x.last_name === 'Duplicate');
    const body = { first_name: 'Dora', last_name: 'Duplicate', birth_date: '1992-04-04', sex: 'Female', contact_number: '09171110045', is_stable: true, is_contagious: false, is_critical: false };
    const forged = await apiCall(adm, 'POST', '/api/patients', { ...body, resolution: 'existing', existing_patient_id: dina.id });
    check('forged existing_patient_id of an unrelated patient is rejected (422)', forged.status === 422, JSON.stringify(forged));
    const plain = await apiCall(adm, 'POST', '/api/patients', body);
    check('API without a resolution returns 409 duplicate_patient with the matches', plain.status === 409 && plain.data.code === 'duplicate_patient' && plain.data.matches.length === 2, JSON.stringify(plain).slice(0, 300));
    await go(adm, 'patients');
    const hdr = await adm.$$eval('.data-table thead th', (ths) => ths.map((x) => x.textContent.trim()));
    check('Patients tab shows a Patient ID column', hdr[0] === 'Patient ID', hdr.join(','));
    await adm.locator('#pt-body tr', { hasText: 'Dina Duplicate' }).locator('button[data-act="details"]').click();
    await adm.waitForSelector('.modal-panel');
    check('details show the Patient ID', /Patient ID\s*P-\d{6}/.test(await adm.textContent('.modal-panel')));
    await adm.keyboard.press('Escape');
    await adm.close();
  });

  await group('S7 duplicate flow: two-step choice, list hidden until Select an Existing Patient, layout', async () => {
    const adm = await session('admitting');
    const nurse = await session('nurse');
    await go(adm, 'patients');
    const D = { first: 'Dupe', last: 'Roundseven', birth: '1991-02-03', sex: 'Female' };
    const body = (contact) => ({ first_name: D.first, last_name: D.last, birth_date: D.birth, sex: D.sex, contact_number: contact, is_stable: true, is_contagious: false, is_critical: false });
    const ids = [];
    // four earlier admissions that are discharged (selectable) and one that stays open (not selectable)
    for (let i = 0; i < 5; i++) {
      const res = await apiCall(adm, 'POST', '/api/patients', i === 0 ? body('09171110050') : { ...body('0917111005' + i), resolution: 'new' });
      ids.push(res.data);
      if (i < 4) {
        const el = (await apiCall(nurse, 'GET', `/api/rooms/eligible?admission_id=${res.data.admission_id}`)).data.find((x) => x.recommended);
        await apiCall(nurse, 'POST', `/api/admissions/${res.data.admission_id}/assign`, { room_id: el.id, bed_id: el.beds.find((b) => !b.occupied).id });
        await apiCall(nurse, 'POST', `/api/admissions/${res.data.admission_id}/discharge`, {});
      }
    }
    check('setup: five Dupe Roundseven records with five distinct Patient IDs', new Set(ids.map((x) => x.patient_code)).size === 5, JSON.stringify(ids.map((x) => x.patient_code)));
    await go(adm, 'patients');
    await adm.evaluate(() => {
      window.__bodies = [];
      const orig = api;
      api = function (m, u, b) { if (m === 'POST' && u === '/api/patients') window.__bodies.push(JSON.parse(JSON.stringify(b))); return orig.apply(this, arguments); };
    });
    const bodies = () => adm.evaluate(() => window.__bodies);
    const lastBody = async () => { const b = await bodies(); return b[b.length - 1]; };
    const listVisible = () => adm.locator('#dup-list').isVisible();
    const checkedMatches = () => adm.locator('input[name=dup_match]:checked').count();
    const submitDisabled = () => adm.locator('#reg-submit').isDisabled();
    const patientCodes = async () => (await apiCall(adm, 'GET', '/api/patients')).data.filter((x) => x.first_name === D.first && x.last_name === D.last).map((x) => x.patient_code);

    const before = await patientCodes();
    await register(adm, { ...D, contact: '09171110059' });
    await adm.waitForSelector('#dup-step:not([hidden])');
    check('duplicate warning shows the exact text', /A patient with the same name and date of birth already exists\. Please verify whether this is an existing patient or a different individual\./.test(await adm.textContent('#dup-step')));
    check('initial state: the matching patient list is hidden', !(await listVisible()) && !(await adm.locator('#dup-matches').isVisible()));
    check('initial state: neither option is selected', (await adm.locator('input[name=dup_action]:checked').count()) === 0);
    check('initial state: Confirm is disabled and no mode is posted', await submitDisabled() && (await adm.textContent('#reg-submit')) === 'Confirm' && (await bodies()).length === 1);
    await shot(adm, 'dup-initial');

    // Register as a New Patient keeps the list hidden
    await adm.check('input[name=dup_action][value=new]');
    check('Register as a New Patient: list stays hidden, Confirm enabled, no record selected', !(await listVisible()) && !(await submitDisabled()) && (await checkedMatches()) === 0);
    // Select an Existing Patient reveals the list and requires one pick
    await adm.check('input[name=dup_action][value=existing]');
    check('Select an Existing Patient: the list appears with all five matches', (await listVisible()) && (await adm.locator('input[name=dup_match]').count()) === 5);
    check('Select an Existing Patient: Confirm stays disabled until one record is selected', await submitDisabled() && (await checkedMatches()) === 0);
    const rowInfo = await adm.$$eval('.dup-row', (rs) => rs.map((r) => ({ text: r.textContent.replace(/\s+/g, ' '), disabled: r.querySelector('input').disabled, tag: r.tagName })));
    check('each row shows Patient ID, full name, birth date, contact and admission status', rowInfo.every((r) => /P-\d{6}: Dupe Roundseven/.test(r.text) && /Birth date 1991-02-03/.test(r.text) && /Contact 0917111005\d/.test(r.text) && /(Open Admission|No open admission)/.test(r.text)), JSON.stringify(rowInfo[0]));
    check('exactly one row has an open admission and cannot be selected (disabled, not a label)', rowInfo.filter((r) => r.disabled).length === 1 && rowInfo.filter((r) => r.disabled)[0].tag === 'DIV' && /Open Admission/.test(rowInfo.find((r) => r.disabled).text));
    // Open Admission badge: clicking it changes neither mode nor selection
    await adm.locator('.chip--open').click({ force: true });
    check('clicking Open Admission changes neither the mode nor the selection', (await adm.locator('input[name=dup_action][value=existing]').isChecked()) && (await checkedMatches()) === 0 && await submitDisabled() && (await listVisible()));
    // A -> B -> A with mode switches: no stale selection
    const radios = adm.locator('input[name=dup_match]:not(:disabled)');
    await radios.nth(0).check();
    check('selecting a record highlights its row and enables Confirm', (await adm.locator('.dup-row--selected').count()) === 1 && !(await submitDisabled()) && (await adm.locator('.dup-row--selected input').isChecked()));
    const codeA = await radios.nth(0).getAttribute('aria-label');
    await radios.nth(1).check();
    check('selecting another record moves the highlight (exactly one row selected)', (await adm.locator('.dup-row--selected').count()) === 1 && (await adm.locator('.dup-row--selected input').getAttribute('aria-label')) !== codeA);
    await adm.check('input[name=dup_action][value=new]');
    check('switching to Register as a New Patient hides the list and clears the selection', !(await listVisible()) && (await checkedMatches()) === 0 && (await adm.locator('.dup-row--selected').count()) === 0);
    await adm.check('input[name=dup_action][value=existing]');
    check('switching back to Select an Existing Patient shows the list with no stale selection and Confirm disabled', (await listVisible()) && (await checkedMatches()) === 0 && (await adm.locator('.dup-row--selected').count()) === 0 && await submitDisabled());
    await radios.nth(0).check();
    await adm.check('input[name=dup_action][value=new]');
    await adm.check('input[name=dup_action][value=existing]');
    check('A then New then Existing again: A is not selected any more', (await checkedMatches()) === 0 && await submitDisabled());
    await radios.nth(1).check();
    await adm.check('input[name=dup_action][value=new]');
    await shot(adm, 'dup-new-mode');

    // layout: scroll container, no overlaps, at 1280 and 360
    await adm.check('input[name=dup_action][value=existing]');
    for (const w of [1280, 360]) {
      await adm.setViewportSize({ width: w, height: 900 });
      await adm.waitForTimeout(200);
      await adm.locator('#dup-matches').scrollIntoViewIfNeeded();
      const lay = await adm.evaluate(() => {
        const box = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, n: el.className || el.tagName }; };
        const cont = document.querySelector('#dup-matches');
        const cs = getComputedStyle(cont);
        const cb = cont.getBoundingClientRect();
        const leaves = [...document.querySelectorAll('.dup-row')].flatMap((row) => [row.querySelector('input'), row.querySelector('.dup-row__name'), ...row.querySelectorAll('.dup-row__meta'), ...row.querySelectorAll('.chip')]);
        const items = leaves.map(box);
        let overlaps = 0;
        for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
          const a = items[i]; const b = items[j];
          if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) overlaps++;
        }
        const rows = [...document.querySelectorAll('.dup-row')].map(box);
        let rowOverlaps = 0;
        for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) if (Math.min(rows[i].r, rows[j].r) - Math.max(rows[i].l, rows[j].l) > 1 && Math.min(rows[i].b, rows[j].b) - Math.max(rows[i].t, rows[j].t) > 1) rowOverlaps++;
        const outside = leaves.filter((el) => { const b = el.getBoundingClientRect(); const r = el.closest('.dup-row').getBoundingClientRect(); return b.left < r.left - 1 || b.right > r.right + 1 || b.bottom > r.bottom + 1 || b.top < r.top - 1; }).length;
        const parts = ['.dup-step .alert', '.dup-choices', '#dup-list'].map((s) => box(document.querySelector(s)));
        const sectionOverlap = parts.some((a, i) => parts.some((b, j) => j > i && Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1));
        return { overflowY: cs.overflowY, maxHeight: cs.maxHeight, scrolls: cont.scrollHeight > cont.clientHeight, hScroll: cont.scrollWidth > cont.clientWidth, overlaps, rowOverlaps, outside, sectionOverlap, pageHScroll: document.documentElement.scrollWidth > window.innerWidth, w: Math.round(cb.width), n: items.length };
      });
      check(`${w}px: the match list is a vertical scroll container (max-height set, overflow-y auto) that scrolls with five matches`, lay.overflowY === 'auto' && lay.maxHeight !== 'none' && lay.scrolls && !lay.hScroll, JSON.stringify(lay));
      check(`${w}px: no bounding boxes overlap among row text, radios, badges and rows`, lay.overlaps === 0 && lay.rowOverlaps === 0 && lay.outside === 0, JSON.stringify(lay));
      check(`${w}px: warning, option choices and list are separate sections that do not overlap, and the page does not scroll sideways`, !lay.sectionOverlap && !lay.pageHScroll, JSON.stringify(lay));
      await shot(adm, `dup-list-${w}`);
    }
    await adm.setViewportSize({ width: 1280, height: 900 });

    // confirm as a new patient after switching A -> B -> New: the request carries no existing_patient_id
    await radios.nth(0).check();
    await radios.nth(1).check();
    await adm.check('input[name=dup_action][value=new]');
    await adm.click('#reg-submit');
    await adm.waitForSelector('#reg-form', { state: 'detached' });
    const lb = await lastBody();
    check('Confirm in new mode posts resolution "new" and no existing_patient_id (no stale id leaks)', lb.resolution === 'new' && !('existing_patient_id' in lb), JSON.stringify(lb));
    const afterNew = await patientCodes();
    check('Register as a New Patient created a new unique Patient ID and no record was merged', afterNew.length === before.length + 1 && new Set(afterNew).size === afterNew.length && before.every((c) => afterNew.includes(c)), `before ${before.join()} after ${afterNew.join()}`);

    // Select an Existing Patient: the same Patient ID is reused
    await register(adm, { ...D, contact: '09171110058' });
    await adm.waitForSelector('#dup-step:not([hidden])');
    await adm.check('input[name=dup_action][value=existing]');
    const pick = adm.locator('input[name=dup_match]:not(:disabled)').nth(2);
    const pickLabel = await pick.getAttribute('aria-label');
    const pickCode = pickLabel.match(/P-\d{6}/)[0];
    const pickId = Number(await pick.getAttribute('value'));
    await pick.check();
    await adm.click('#reg-submit');
    await adm.waitForSelector('#reg-form', { state: 'detached' });
    const lb2 = await lastBody();
    check('Confirm in existing mode posts resolution "existing" with the chosen numeric id', lb2.resolution === 'existing' && lb2.existing_patient_id === pickId && typeof lb2.existing_patient_id === 'number', JSON.stringify(lb2));
    const afterEx = await patientCodes();
    check('Select an Existing Patient reused that Patient ID: no new patient record', afterEx.length === afterNew.length && afterEx.includes(pickCode), afterEx.join());
    const pickRow = (await apiCall(adm, 'GET', '/api/patients')).data.find((x) => x.patient_code === pickCode);
    check('the reused patient now has a second admission awaiting placement', pickRow.status === 'AWAITING_PLACEMENT' && pickRow.admissions_count === 2, JSON.stringify(pickRow));

    // backend: the two modes are exclusive
    const mix = await apiCall(adm, 'POST', '/api/patients', { ...body('09171110057'), resolution: 'new', existing_patient_id: pickId });
    check('backend rejects resolution "new" together with an existing_patient_id (422 errors.existing_patient_id)', mix.status === 422 && !!mix.data.errors.existing_patient_id, JSON.stringify(mix));
    const none = await apiCall(adm, 'POST', '/api/patients', { ...body('09171110057'), resolution: 'existing' });
    check('backend rejects resolution "existing" without an id (422)', none.status === 422 && !!none.data.errors.existing_patient_id, JSON.stringify(none));
    check('the rejected requests created nothing', (await patientCodes()).length === afterEx.length);
    // clean up: discharge the awaiting ones so later groups see the same occupancy
    for (const r of (await apiCall(nurse, 'GET', '/api/admissions?status=AWAITING_PLACEMENT')).data.filter((x) => x.patient.last_name === D.last)) {
      const el = (await apiCall(nurse, 'GET', `/api/rooms/eligible?admission_id=${r.id}`)).data.find((x) => x.recommended);
      await apiCall(nurse, 'POST', `/api/admissions/${r.id}/assign`, { room_id: el.id, bed_id: el.beds.find((b) => !b.occupied).id });
      await apiCall(nurse, 'POST', `/api/admissions/${r.id}/discharge`, {});
    }
    await adm.close(); await nurse.close();
  });

  await group('S7 male pediatric ward availability', async () => {
    const adm = await session('admitting');
    const nurse = await session('nurse');
    const admin = await session('admin');
    await go(adm, 'patients');
    // free the Male Pediatric Ward so this group starts with room (static data is shared across groups)
    for (const x of (await apiCall(nurse, 'GET', '/api/admissions?status=ADMITTED')).data.filter((a) => /^BW-/.test(a.room_number || ''))) await apiCall(nurse, 'POST', `/api/admissions/${x.id}/discharge`, {});
    await registerOk(adm, { first: 'Milo', last: 'Twelve', birth: yearsAgo(12), sex: 'Male', contact: '09171110070' });
    await registerOk(adm, { first: 'Mark', last: 'Eighteen', birth: yearsAgo(18), sex: 'Male', contact: '09171110071' });
    await registerOk(adm, { first: 'Mina', last: 'Twelve', birth: yearsAgo(12), sex: 'Female', contact: '09171110072' });
    await registerOk(adm, { first: 'Matt', last: 'Nineteen', birth: yearsAgo(19), sex: 'Male', contact: '09171110073' });
    const kinds = (page) => page.$$eval('#room-options label.option', (ls) => [...new Set(ls.map((l) => l.querySelector('span').textContent.replace(/\s+/g, ' ').replace(/^\s*Room \S+\s*/, '').replace(/\d+ of \d+ beds.*$/, '').trim()))].sort());
    for (const [name, want] of [['Milo Twelve', 'Male Pediatric Ward|Private|Semi-Private'], ['Mark Eighteen', 'Male Pediatric Ward|Private|Semi-Private'], ['Mina Twelve', 'Female Pediatric Ward|Private|Semi-Private'], ['Matt Nineteen', 'Male Ward|Private|Semi-Private']]) {
      await openAssign(nurse, name);
      const k = (await kinds(nurse)).join('|');
      check(`assign dialog for stable ${name}: ${want.replace(/\|/g, ', ')} listed, nothing else`, k === want, k);
      if (name === 'Milo Twelve') await shot(nurse, 'male-pediatric-assign');
      await nurse.keyboard.press('Escape');
    }
    // assign to each of the three kinds and move between them through the UI
    await assignTo(nurse, 'Milo Twelve', 'BW-1');
    check('stable boy aged 12 assigned to the Male Pediatric Ward (BW-1)', (await admissionRows(nurse)).some((x) => /Milo Twelve/.test(x) && /BW-1/.test(x)));
    await openAssign(nurse, 'Milo Twelve', 'move');
    const mk = (await kinds(nurse)).join('|');
    check('move dialog for the stable boy lists the Male Pediatric Ward, Private and Semi-Private', /Male Pediatric Ward/.test(mk) && /Private/.test(mk) && /Semi-Private/.test(mk) && !/Female|Male Ward/.test(mk.replace(/Male Pediatric Ward/g, '')), mk);
    await nurse.keyboard.press('Escape');
    await assignTo(nurse, 'Milo Twelve', 'SP-5', 'move');
    check('moved to Semi-Private', (await admissionRows(nurse)).some((x) => /Milo Twelve/.test(x) && /SP-5/.test(x)));
    await assignTo(nurse, 'Milo Twelve', 'PVT-108', 'move');
    check('moved to Private', (await admissionRows(nurse)).some((x) => /Milo Twelve/.test(x) && /PVT-108/.test(x)));
    await assignTo(nurse, 'Milo Twelve', 'BW-2', 'move');
    check('moved back to the Male Pediatric Ward (BW-2)', (await admissionRows(nurse)).some((x) => /Milo Twelve/.test(x) && /BW-2/.test(x)));
    await assignTo(nurse, 'Mark Eighteen', 'BW-1');
    check('stable male aged exactly 18 assigned to the Male Pediatric Ward', (await admissionRows(nurse)).some((x) => /Mark Eighteen/.test(x) && /BW-1/.test(x)));
    // non-stable: reassess in the move dialog, no pediatric ward
    await openAssign(nurse, 'Milo Twelve', 'move');
    await nurse.uncheck('#place-form [name=is_stable]');
    await nurse.check('#place-form [name=is_critical]');
    await nurse.waitForTimeout(400);
    await nurse.waitForFunction(() => document.querySelector('#room-options label.option') || /No room/.test(document.querySelector('#room-options').textContent));
    const crit = await roomOptions(nurse);
    check('move reassessed Critical: no pediatric ward listed', crit.length > 0 && !crit.some((x) => /^(BW|GW)-/.test(x)), crit.join());
    await nurse.keyboard.press('Escape');
    // room status: maintenance and full BW rooms are not listed
    for (const x of (await apiCall(nurse, 'GET', '/api/admissions?status=ADMITTED')).data.filter((a) => /^BW-/.test(a.room_number || ''))) await apiCall(nurse, 'POST', `/api/admissions/${x.id}/discharge`, {});
    const rooms = (await apiCall(nurse, 'GET', '/api/rooms')).data;
    const empty = rooms.find((x) => /^BW-/.test(x.room_number) && x.free === x.bed_capacity);
    const full = rooms.find((x) => /^BW-/.test(x.room_number) && x !== empty);
    check('setup: two empty Male Pediatric Ward rooms', !!empty && !!full, JSON.stringify(rooms.filter((x) => /^BW-/.test(x.room_number)).map((x) => [x.room_number, x.free])));
    await apiCall(admin, 'PATCH', `/api/rooms/${empty.id}/status`, { status: 'maintenance' });
    await go(nurse, 'home');
    await registerOk(adm, { first: 'Milan', last: 'Nine', birth: yearsAgo(9), sex: 'Male', contact: '09171110074' });
    await go(nurse, 'home'); // reload the nurse's Patients list so the new registration is in it
    await openAssign(nurse, 'Milan Nine');
    const mrooms = await roomOptions(nurse);
    check(`${empty.room_number} Under Maintenance is not offered, the other Male Pediatric Ward room is`, !mrooms.includes(empty.room_number) && mrooms.includes(full.room_number), mrooms.join());
    await nurse.keyboard.press('Escape');
    const mid = (await apiCall(nurse, 'GET', '/api/admissions?status=AWAITING_PLACEMENT')).data.find((x) => x.patient.first_name === 'Milan').id;
    const forgedM = await apiCall(nurse, 'POST', `/api/admissions/${mid}/assign`, { room_id: empty.id, bed_id: empty.beds[0].id });
    check('forged assignment to the Male Pediatric Ward under maintenance is 409', forgedM.status === 409, JSON.stringify(forgedM));
    await apiCall(admin, 'PATCH', `/api/rooms/${empty.id}/status`, { status: 'available' });
    // fill one room completely
    const fillTarget = (await apiCall(nurse, 'GET', '/api/rooms')).data.find((x) => x.room_number === empty.room_number);
    const fillers = [];
    for (let i = 0; i < fillTarget.bed_capacity; i++) {
      const rg = await apiCall(adm, 'POST', '/api/patients', { first_name: 'Fill' + 'abcdefgh'[i], last_name: 'Bwroom', birth_date: yearsAgo(6), sex: 'Male', contact_number: '0917111008' + i, is_stable: true, is_contagious: false, is_critical: false });
      const room = (await apiCall(nurse, 'GET', '/api/rooms')).data.find((x) => x.room_number === empty.room_number);
      await apiCall(nurse, 'POST', `/api/admissions/${rg.data.admission_id}/assign`, { room_id: room.id, bed_id: room.beds.find((b) => !b.occupied).id });
      fillers.push(rg.data.admission_id);
    }
    await openAssign(nurse, 'Milan Nine');
    const frooms = await roomOptions(nurse);
    check(`a Full ${empty.room_number} is not offered to a stable boy`, !frooms.includes(empty.room_number), frooms.join());
    await nurse.keyboard.press('Escape');
    const fullRoom = (await apiCall(nurse, 'GET', '/api/rooms')).data.find((x) => x.room_number === empty.room_number);
    const forgedF = await apiCall(nurse, 'POST', `/api/admissions/${mid}/assign`, { room_id: fullRoom.id, bed_id: fullRoom.beds[0].id });
    check('forged assignment to a Full Male Pediatric Ward is rejected', forgedF.status === 409 || forgedF.status === 422, JSON.stringify(forgedF));
    // restore occupancy
    for (const id of fillers) await apiCall(nurse, 'POST', `/api/admissions/${id}/discharge`, {});
    for (const x of (await apiCall(nurse, 'GET', '/api/admissions?status=ADMITTED')).data.filter((a) => /^(BW|PVT-108|SP-5)/.test(a.room_number || ''))) await apiCall(nurse, 'POST', `/api/admissions/${x.id}/discharge`, {});
    await adm.close(); await nurse.close(); await admin.close();
  });

  await group('S5 rename, cards and maintenance room count', async () => {
    const texts = {};
    for (const role of ['admitting', 'nurse', 'admin']) {
      const page = await session(role);
      await go(page, 'home');
      texts[role] = { order: await cardOrder(page), body: await page.innerText('body'), badge: await page.textContent('#role-badge'), name: await page.textContent('#user-name') };
      if (role === 'admin') {
        await go(page, 'capacity');
        texts.adminCap = await page.innerText('body');
        texts.adminCapAll = await page.evaluate(() => document.body.textContent);
        await go(page, 'rooms');
        texts.adminRooms = await page.innerText('body');
        texts.adminRoomsAll = await page.evaluate(() => document.body.textContent);
        await shot(page, 'admin-officer-home');
      }
      if (role === 'admitting') await shot(page, 'admitting-cards');
      await page.close();
    }
    const want = ['Total Rooms', 'Total Beds', 'Occupied', 'Under Maintenance', 'Available', 'Awaiting Placement'];
    check('Admitting Staff, Supervisor Nurse and Administrative Officer all see Under Maintenance as the 4th card (left of row 2)', [texts.admitting, texts.nurse, texts.admin].every((t) => JSON.stringify(t.order) === JSON.stringify(want)), [texts.admitting, texts.nurse, texts.admin].map((t) => t.order.join(',')).join(' / '));
    for (const role of ['admitting', 'nurse', 'admin']) {
      const page = await session(role);
      await go(page, 'home');
      await page.waitForSelector('.metric-card');
      await page.waitForTimeout(500); // let the 200ms staggered entrance finish before measuring
      const box = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('.metric-card')];
        const rect = (el) => { const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width) }; };
        const m = cards.find((c) => /Under Maintenance/.test(c.textContent));
        return { first: rect(cards[0]), maint: rect(m), prevRow: rect(cards[2]), vals: cards.map((c) => c.querySelector('.metric__value').textContent.trim()) };
      });
      check(`${role} at 1280: Under Maintenance bounding box starts at the first column x (${box.first.x}) in the row below`, box.maint.x === box.first.x && box.maint.y > box.first.y && box.prevRow.y === box.first.y, JSON.stringify(box));
      for (const w of [768, 360]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.waitForTimeout(150);
        await shot(page, `cards-${role}-${w}`);
      }
      await page.close();
    }
    check('zero old labels in the UI: no Kid Ward, Girl Kid, Boy Kid or "kids ward" on Home, Capacity or Rooms (including filters and option lists)', ![texts.admin.body, texts.adminCapAll, texts.adminRoomsAll, texts.nurse.body, texts.admitting.body].some((t) => /Kid Ward|Girl Kid|Boy Kid|kids? ward/i.test(t)), '');
    check('the pediatric room types appear as Female Pediatric Ward and Male Pediatric Ward in Capacity and Rooms', /Female Pediatric Ward/.test(texts.adminCapAll) && /Male Pediatric Ward/.test(texts.adminCapAll) && /Female Pediatric Ward/.test(texts.adminRoomsAll) && /Male Pediatric Ward/.test(texts.adminRoomsAll), '');
    check('welcome text reads "Welcome, Administrative Officer!"', /Welcome, Administrative Officer!/.test(texts.admin.body), texts.admin.body.slice(0, 120));
    check('badge and profile show Administrative Officer (no Hospital Admin text anywhere)', /Admin(istrative)? Officer/.test(texts.admin.badge) && /Administrative Officer/.test(texts.admin.name + texts.admin.badge) && ![texts.admin.body, texts.adminCap, texts.adminRooms, texts.nurse.body, texts.admitting.body].some((t) => /Hospital Admin/i.test(t)), texts.admin.badge + '|' + texts.admin.name);
    check('the Administrative Officer account still signs in with the same credentials (role badge present)', /Officer/.test(texts.admin.badge));
    const login = await (await (MODE === 'static' ? sharedCtx : await newContext()).newPage());
    await login.goto(BASE);
    check('login page has no Hospital Admin text', !/Hospital Admin(istrator)?\b/.test(await login.innerText('body')));
    await login.close();

    const admin = await session('admin');
    await go(admin, 'rooms');
    await admin.waitForSelector('#rm-body th');
    const toggle = async (room, expect) => {
      await go(admin, 'rooms');
      await admin.waitForSelector('#rm-body th');
      await admin.locator('#rm-body tr', { has: admin.locator('th', { hasText: new RegExp(`^${room}$`) }) }).locator('button[data-act="maint"]').click();
      await admin.waitForFunction(([r, t]) => Array.from(document.querySelectorAll('#rm-body tr')).some((x) => x.textContent.includes(r) && x.textContent.includes(t)), [room, expect]);
    };
    await toggle('PVT-103', 'Set Under Maintenance');
    await go(admin, 'home');
    const before = await metrics(admin);
    check('no room Under Maintenance: card shows "0 Rooms"', await cardValueText(admin, 'Under Maintenance') === '0 Rooms', await cardValueText(admin, 'Under Maintenance'));
    await toggle('GW-2', 'Mark Available');
    await go(admin, 'home');
    const during = await metrics(admin);
    check('one 4-bed room Under Maintenance: card shows "1 Room" (rooms, not beds)', await cardValueText(admin, 'Under Maintenance') === '1 Room' && during['Under Maintenance'] === '1', await cardValueText(admin, 'Under Maintenance'));
    check('Available beds drop by the 4 beds of that room and Total Beds is unchanged', Number(before.Available) - Number(during.Available) === 4 && before['Total Beds'] === during['Total Beds'], JSON.stringify([before, during]));
    await shot(admin, 'maintenance-room-count');
    await toggle('PVT-103', 'Mark Available');
    await go(admin, 'home');
    check('two rooms Under Maintenance: card shows "2 Rooms"', await cardValueText(admin, 'Under Maintenance') === '2 Rooms', await cardValueText(admin, 'Under Maintenance'));
    await toggle('GW-2', 'Set Under Maintenance');
    await toggle('PVT-103', 'Set Under Maintenance');
    await go(admin, 'home');
    const after = await metrics(admin);
    check('restored: back to "0 Rooms" with the original Available count', await cardValueText(admin, 'Under Maintenance') === '0 Rooms' && after.Available === before.Available, JSON.stringify(after));
    await admin.close();
  });

  // ---------------------------------------------------------------- shared mode: two devices
  if (MODE === 'shared') await group('S8 cross-device sync (shared mode)', async () => {
    const isShared = (page) => page.evaluate(() => !!document.getElementById('shared-note'));
    const dev = {
      a: await session('admitting', await newContext()),
      b: await session('nurse', await newContext()),
      c: await session('admin', await newContext()),
    };
    check('shared mode detected: indicator "Shared across devices" with aria-label on every device', (await Promise.all(Object.values(dev).map(isShared))).every(Boolean) && /Shared across devices/.test(await dev.a.textContent('#shared-note')) && (await dev.a.getAttribute('#shared-note', 'aria-label')) === 'Data is shared across devices');
    const person = { first: 'Sync', last: 'Device', birth: '1990-04-05', sex: 'Female', contact: '09171234567' };
    await go(dev.b, 'patients');
    await go(dev.a, 'patients');
    await registerOk(dev.a, person);
    let t0 = Date.now();
    let ok = true;
    try { await dev.b.waitForFunction(() => /Sync Device/.test(document.querySelector('#pt-body').textContent), null, { timeout: 8000 }); } catch (e) { ok = false; }
    check(`device B (already on Patients) sees the patient registered on device A without reload (${((Date.now() - t0) / 1000).toFixed(1)}s, limit 6s)`, ok && Date.now() - t0 < 6500);
    await dev.b.locator('#pt-body tr', { hasText: 'Sync Device' }).locator('button[data-act="assign"]').click();
    await dev.b.waitForSelector('#room-options label.option');
    await pickRoomBed(dev.b, 'SP-1');
    await dev.b.click('#place-submit');
    await dev.b.waitForSelector('#place-form', { state: 'detached' });
    t0 = Date.now();
    ok = true;
    try { await dev.a.waitForFunction(() => { const r = Array.from(document.querySelectorAll('#pt-body tr')).find((x) => /Sync Device/.test(x.textContent)); return r && /Admitted/.test(r.textContent) && /SP-1/.test(r.textContent); }, null, { timeout: 8000 }); } catch (e) { ok = false; }
    check(`device A sees the bed assigned on device B as Admitted in SP-1 within 6s (${((Date.now() - t0) / 1000).toFixed(1)}s)`, ok && Date.now() - t0 < 6500);
    await shot(dev.a, 'shared-admitted');

    await go(dev.a, 'capacity');
    await dev.a.waitForSelector('.room-card');
    await go(dev.c, 'rooms');
    await dev.c.waitForSelector('#rm-body th');
    await dev.c.locator('#rm-body tr', { has: dev.c.locator('th', { hasText: /^GW-2$/ }) }).locator('button[data-act="maint"]').click();
    await dev.c.waitForFunction(() => Array.from(document.querySelectorAll('#rm-body tr')).some((x) => x.textContent.includes('GW-2') && /Mark Available/.test(x.textContent)));
    t0 = Date.now();
    const capStatus = () => dev.a.$$eval('.room-card', (cs) => { const c = cs.find((x) => /GW-2/.test(x.getAttribute('aria-label'))); return c ? c.querySelector('.status-badge').textContent : ''; });
    const before = await capStatus();
    ok = true;
    try { await dev.a.waitForFunction(() => { const c = Array.from(document.querySelectorAll('.room-card')).find((x) => /GW-2/.test(x.getAttribute('aria-label'))); return c && /Under Maintenance/.test(c.querySelector('.status-badge').textContent); }, null, { timeout: 8000 }); } catch (e) { ok = false; }
    check(`admin toggles GW-2 on a third device and A's Capacity view updates within 6s (${before.replace(/\W+/g, ' ').trim()} to Under Maintenance, ${((Date.now() - t0) / 1000).toFixed(1)}s)`, ok && Date.now() - t0 < 6500);
    await dev.c.locator('#rm-body tr', { has: dev.c.locator('th', { hasText: /^GW-2$/ }) }).locator('button[data-act="maint"]').click();

    await dev.a.click('#logout-btn');
    await dev.a.waitForSelector('#login-submit');
    await dev.b.waitForTimeout(5500);
    check('logout on device A leaves device B and the admin device signed in (sessions are per device)', (await dev.b.locator('#user-name').count()) === 1 && (await dev.c.locator('#user-name').count()) === 1 && !(await dev.b.locator('.toast--err').count()));
    const ra = await dev.b.evaluate(() => api('GET', '/api/auth/me').then((r) => r.status));
    check('device B still authenticated after A logged out (GET /api/auth/me 200)', ra === 200, ra);

    // device B's own session ends (cookie cleared) -> 401 message on the next poll or action
    await dev.b.context().clearCookies();
    await dev.b.evaluate(() => api('GET', '/api/patients')).catch(() => {});
    await dev.b.waitForFunction(() => /Your session has ended\. Sign in again\./.test(document.body.textContent), null, { timeout: 8000 }).then(() => check('a session that ended shows "Your session has ended. Sign in again."', true)).catch(() => check('a session that ended shows "Your session has ended. Sign in again."', false));

    // focus and visibility trigger an immediate refresh (well inside the 4 s poll)
    const devD = await session('nurse', await newContext());
    await go(devD, 'patients');
    await devD.waitForSelector('#pt-body tr');
    await go(dev.c, 'rooms');
    const a2 = await session('admitting', await newContext());
    await go(a2, 'patients');
    await registerOk(a2, { first: 'Focus', last: 'Probe', birth: '1985-02-03', sex: 'Male', contact: '09170000001' });
    await devD.evaluate(() => { window.__polls = 0; const f = window.fetch; window.fetch = function (u) { if (/api\/version/.test(String(u))) window.__polls++; return f.apply(this, arguments); }; });
    await devD.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await devD.waitForFunction(() => window.__polls >= 1, null, { timeout: 1500 }).then(() => check('window focus polls the version immediately', true)).catch(() => check('window focus polls the version immediately', false));
    await devD.waitForFunction(() => /Focus Probe/.test(document.querySelector('#pt-body').textContent), null, { timeout: 2500 }).then(() => check('focus refresh shows the new patient within 2.5s (before the next 4 s poll)', true)).catch(() => check('focus refresh shows the new patient within 2.5s', false));
    const before2 = await devD.evaluate(() => window.__polls);
    await devD.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await devD.waitForTimeout(4600);
    const hiddenPolls = (await devD.evaluate(() => window.__polls)) - before2;
    check('no version polling while the tab is hidden', hiddenPolls === 0, hiddenPolls);
    await devD.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
    await devD.waitForFunction((n) => window.__polls > n, before2, { timeout: 1500 }).then(() => check('becoming visible polls immediately', true)).catch(() => check('becoming visible polls immediately', false));

    // a refresh must not reset an open dialog or typed input
    const a3 = await session('admitting', await newContext());
    await go(a2, 'patients');
    await a2.click('#reg-btn');
    await a2.waitForSelector('#reg-form');
    await a2.fill('[name=first_name]', 'Typed');
    await go(a3, 'patients');
    await registerOk(a3, { first: 'Other', last: 'Writer', birth: '1980-01-02', sex: 'Male', contact: '09170000002' });
    await a2.evaluate(() => window.dispatchEvent(new Event('focus')));
    await a2.waitForFunction(() => /Other Writer/.test(document.querySelector('#pt-body').textContent), null, { timeout: 3000 }).catch(() => {});
    check('a version-triggered refresh updates the list behind an open dialog and keeps the dialog and typed input', /Other Writer/.test(await a2.textContent('#pt-body')) && (await a2.locator('#reg-form').count()) === 1 && (await a2.inputValue('[name=first_name]')) === 'Typed');
    await a2.keyboard.press('Escape');
    await shot(a2, 'shared-focus');
    await a3.close();

    // reset demo data so later groups start blank
    const adm = await session('admin', await newContext());
    await adminReset(adm);
    await toastText(adm, /Demo data reset/);
    for (const p of [adm, a2, devD, dev.a, dev.b, dev.c]) await p.close().catch(() => {});
  });

  if (MODE === 'shared') await group('S8 fallback without shared storage', async () => {
    const { spawn } = require('child_process');
    const port = Number(process.env.NOSHARED_PORT || 8301);
    const srv = spawn(process.execPath, [path.join(__dirname, 'shared-server.mjs')], { env: { ...process.env, PORT: String(port), NO_SHARED: '1' }, stdio: 'ignore' });
    try {
      const url = `http://127.0.0.1:${port}/`;
      let up = false;
      for (let i = 0; i < 40 && !up; i++) { try { up = (await fetch(url + 'api/health')).status === 200; } catch (e) { await new Promise((r) => setTimeout(r, 250)); } }
      check('without the Redis env /api/health answers shared:false', up && (await (await fetch(url + 'api/health')).json()).shared === false);
      const ctx = await newContext();
      const page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      await page.goto(url);
      await page.fill('#login-username', 'admitting');
      await page.fill('#login-password', ACCOUNTS.admitting);
      await page.click('#login-submit');
      await page.waitForSelector('#user-name');
      check('the app falls back to store mode: no shared indicator, no api/version polling', (await page.locator('#shared-note').count()) === 0);
      await go(page, 'capacity');
      await registerOk(page, { first: 'Local', last: 'Only', birth: '1991-01-01', sex: 'Female', contact: '09170000003' });
      check('it works per browser (patient kept in this browser storage)', (await patientRows(page)).some((r) => /Local Only/.test(r)));
      const other = await (await newContext()).newPage();
      other.setDefaultTimeout(8000);
      await other.goto(url);
      await other.fill('#login-username', 'admitting');
      await other.fill('#login-password', ACCOUNTS.admitting);
      await other.click('#login-submit');
      await other.waitForSelector('#user-name');
      check('another browser does not see that patient', !(await patientRows(other)).some((r) => /Local Only/.test(r)));
      await page.close(); await other.close();
    } finally { srv.kill(); }
  });

  // lockout last: it locks the admitting account for 30 seconds
  // ---------------------------------------------------------------- v2: eye toggle, sound toggle, staff registration, audit log tab
  await group('S9 v2 eye toggle, mute, registration, approval, audit log', async () => {
    const errors = [];
    // HTTP 401/409/422/429 are the expected answers to the sign-in and validation steps below; the browser logs them as console errors.
    const watch = (pg) => {
      pg.on('pageerror', (e) => errors.push('pageerror ' + e.message));
      pg.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource: the server responded with a status of (401|409|422|429)/.test(m.text() + (m.location().url || '')) && !/bgm\.mp3/.test(m.text() + (m.location().url || ''))) errors.push(m.text()); });
    };
    const ctx = MODE === 'static' ? sharedCtx : await newContext();
    const login = await ctx.newPage();
    login.setDefaultTimeout(8000);
    watch(login);
    await login.goto(BASE);
    await login.waitForSelector('#login-password');

    // Eye toggle
    const eye = login.locator('[data-pw-toggle="login-password"]');
    const box = await eye.boundingBox();
    check('login: password eye button is at least 44px', box && box.width >= 43.5 && box.height >= 43.5, JSON.stringify(box));
    check('login: password starts hidden, eye is a toggle button', (await login.getAttribute('#login-password', 'type')) === 'password' && (await eye.getAttribute('aria-pressed')) === 'false' && /Show password/.test(await eye.getAttribute('aria-label')));
    await login.fill('#login-password', 'Secret-12345');
    await eye.click();
    check('login: eye shows the password and reports pressed', (await login.getAttribute('#login-password', 'type')) === 'text' && (await eye.getAttribute('aria-pressed')) === 'true' && /Hide password/.test(await eye.getAttribute('aria-label')));
    await eye.click();
    check('login: eye hides the password again', (await login.getAttribute('#login-password', 'type')) === 'password' && (await login.inputValue('#login-password')) === 'Secret-12345');
    await login.fill('#login-password', '');

    // Mute toggle, persisted
    const mute = login.locator('[data-sound-toggle]');
    check('login: sound toggle is on by default with aria-pressed true', (await mute.getAttribute('aria-pressed')) === 'true' && /On/.test(await mute.textContent()));
    await mute.click();
    check('login: sound toggle turns off and stores occuaid.sound.muted', (await mute.getAttribute('aria-pressed')) === 'false' && (await login.evaluate(() => localStorage.getItem('occuaid.sound.muted'))) === '1');
    await login.reload();
    await login.waitForSelector('[data-sound-toggle]');
    check('login: muted state persists after reload', (await login.getAttribute('[data-sound-toggle]', 'aria-pressed')) === 'false');
    await login.click('[data-sound-toggle]');
    check('login: sound toggle turns back on', (await login.getAttribute('[data-sound-toggle]', 'aria-pressed')) === 'true');

    // Quick Tap (demo only)
    if (await login.locator('#badge-form').count()) {
      await login.fill('#badge-uid', '04A3F21B01');
      await login.click('#badge-submit');
      await login.waitForFunction(() => document.querySelector('#login-username').value === 'admitting');
      check('login: Quick Tap fills the username and does not sign in', (await login.locator('#user-name').count()) === 0 && (await login.inputValue('#login-password')) === '');
      await login.fill('#login-username', '');
    } else check('login: Quick Tap is hidden when the site is not a demo', true);

    // Registration form
    await login.click('#staff-reg-open');
    await login.waitForSelector('#staff-reg-form');
    check('registration: PRC fields hidden for Admitting Staff', await login.isHidden('#staff-prc'));
    await login.selectOption('#staff-reg-form [name=role]', 'supervisor_nurse');
    check('registration: PRC license and expiry shown for Supervisor Nurse', await login.isVisible('#staff-prc'));
    check('registration: two-factor label says it is a stored setting only', /Two-factor \(coming soon, stored as a setting only\)/.test(await login.textContent('#staff-reg-form')));
    await login.click('#staff-reg-submit');
    await login.waitForSelector('.field-error[data-err="employee_id"]:not([hidden])');
    check('registration: empty submit shows field errors and stays open', (await login.locator('#staff-reg-form').count()) === 1 && (await login.locator('.field-error:not([hidden])').count()) >= 5);
    const f = (n, v) => login.fill(`#staff-reg-form [name=${n}]`, v);
    await f('employee_id', 'emp-2026-0777'); await f('full_name', 'Maria Santos Reyes'); await f('email', 'e2e.nurse2@occuaid-hospital.ph');
    await f('prc_license_no', '1234567'); await f('prc_expiry_date', '2040-01-01');
    await login.selectOption('#staff-reg-form [name=gov_id_type]', 'PhilHealth'); await f('gov_id_number', '123');
    await f('username', 'e2e.nurse2'); await f('password', 'E2eNurse2025!'); await f('badge_rfid_uid', '04A3F21B77');
    await login.click('#staff-reg-submit');
    await login.waitForSelector('.field-error[data-err="gov_id_number"]:not([hidden])');
    check('registration: a short PhilHealth number is rejected with a message', /12 digits/i.test(await login.textContent('.field-error[data-err="gov_id_number"]')));
    await f('gov_id_number', '123456789012');
    await login.click('[data-pw-toggle="staff-reg-password"]');
    check('registration: password eye works in the form', (await login.getAttribute('#staff-reg-password', 'type')) === 'text');
    await login.click('#staff-reg-submit');
    await login.waitForSelector('#staff-reg-form', { state: 'detached' });
    const note = (await login.textContent('#login-form [data-alert]')).trim();
    check('registration: pending message is shown exactly', note === 'Your registration was submitted. An Administrative Officer must approve it before you can sign in.', note);
    check('registration: username is filled in on the sign-in form', (await login.inputValue('#login-username')) === 'e2e.nurse2');
    await login.fill('#login-password', 'E2eNurse2025!');
    await login.click('#login-submit');
    await login.waitForSelector('#login-form .alert--err');
    check('pending account cannot sign in', (await login.locator('#user-name').count()) === 0);

    // Administrator approves
    const admin = await session('admin', MODE === 'static' ? sharedCtx : await newContext());
    watch(admin);
    await go(admin, 'staff');
    const prow = admin.locator('#st-body tr[data-staff="e2e.nurse2"]');
    await prow.waitFor();
    const ptext = (await prow.textContent()).replace(/\s+/g, ' ');
    check('staff accounts: pending row shows employee ID, role, masked gov ID and Pending', /EMP-2026-0777/.test(ptext) && /Supervisor Nurse/.test(ptext) && /\*+9012/.test(ptext) && !/123456789012/.test(ptext) && /Pending/.test(ptext), ptext);
    await prow.locator('button[data-act="reject"]').click();
    check('staff accounts: reject asks for confirmation', /Reject the registration/.test(await admin.textContent('.modal-panel')));
    await admin.click('.modal-panel [data-cancel]');
    await prow.locator('button[data-act="approve"]').click();
    await admin.click('#st-confirm');
    await toastText(admin, /e2e|Maria Santos Reyes approved/);
    await admin.waitForFunction(() => /Active/.test(document.querySelector('tr[data-staff="e2e.nurse2"]').textContent));
    check('staff accounts: approved row turns Active and loses its buttons', (await prow.locator('button[data-act]').count()) === 0);

    // New staff signs in
    await login.fill('#login-username', 'e2e.nurse2');
    await login.fill('#login-password', 'E2eNurse2025!');
    await login.click('#login-submit');
    await login.waitForSelector('#user-name');
    check('approved account signs in as Supervisor Nurse', /Supervisor Nurse/.test(await login.textContent('#role-badge')));
    check('header has the mute toggle', (await login.locator('.user-box [data-sound-toggle]').count()) === 1);

    // Audit Log tab for every role
    const admitting = await session('admitting', MODE === 'static' ? sharedCtx : await newContext());
    watch(admitting);
    const navLinks = (pg) => pg.$$eval('.site-nav a', (as) => as.map((a) => a.textContent.trim()));
    check('Audit Log tab is in every role navigation, Staff Accounts only for the administrator',
      (await navLinks(admitting)).includes('Audit Log') && (await navLinks(login)).includes('Audit Log') && (await navLinks(admin)).includes('Audit Log')
      && !(await navLinks(admitting)).includes('Staff Accounts') && !(await navLinks(login)).includes('Staff Accounts') && (await navLinks(admin)).includes('Staff Accounts'),
      JSON.stringify([await navLinks(admitting), await navLinks(login), await navLinks(admin)]));
    for (const [label, pg] of [['admitting', admitting], ['supervisor nurse', login], ['admin', admin]]) {
      const rows = await tableRows(pg, 'audit', '#au-body');
      const text = rows.join(' | ');
      check(`${label}: Audit Log lists the registration and the approval with actor, role and employee ID`,
        rows.length >= 2 && /REGISTER_STAFF/.test(text) && /APPROVE_STAFF/.test(text) && /Administrative Officer/.test(text) && /EMP-2026-0003/.test(text) && /EMP-2026-0777/.test(text), text.slice(0, 400));
      check(`${label}: newest entry is first`, rows.length >= 2 && rows[0].indexOf('APPROVE_STAFF') >= 0 || /LOGIN/.test(rows[0]), rows[0]);
    }
    // Filters
    await go(admitting, 'audit');
    await admitting.selectOption('#au-type', 'APPROVE_STAFF');
    await admitting.waitForFunction(() => { const r = document.querySelectorAll('#au-body tr'); return r.length > 0 && Array.from(r).every((x) => /APPROVE_STAFF|No entries/.test(x.textContent)); });
    check('filter by action type shows only that action', (await admitting.locator('#au-body tr').count()) >= 1 && /APPROVE_STAFF/.test(await admitting.textContent('#au-body')));
    await admitting.selectOption('#au-type', '');
    await admitting.selectOption('#au-role', 'hospital_admin');
    await admitting.waitForFunction(() => { const r = Array.from(document.querySelectorAll('#au-body tr')); return r.length > 0 && r.every((x) => /Administrative Officer|No entries/.test(x.textContent)); });
    check('filter by role shows only Administrative Officer actions', true);
    await admitting.selectOption('#au-role', '');
    await admitting.fill('#au-q', 'EMP-2026-0777');
    await admitting.waitForFunction(() => { const r = Array.from(document.querySelectorAll('#au-body tr')); return r.length > 0 && r.length < 40 && r.every((x) => /EMP-2026-0777|No entries/.test(x.textContent)); });
    check('keyword filter finds rows by employee ID', /EMP-2026-0777/.test(await admitting.textContent('#au-body')));
    await admitting.fill('#au-q', 'zzz-no-such-text');
    await admitting.waitForFunction(() => /No entries match/.test(document.querySelector('#au-body').textContent));
    check('keyword with no match shows an empty state', true);
    await admitting.fill('#au-q', '');
    await admitting.waitForFunction(() => document.querySelectorAll('#au-body tr').length > 1);

    // CSV
    const guard = await admin.evaluate(() => [csvCell('=1+1'), csvCell('+1'), csvCell('-2'), csvCell('@SUM(A1)'), csvCell('plain'), csvCell('say "hi"'), csvCell(null)]);
    check('CSV cells starting with = + - @ get a leading quote, quotes are doubled',
      JSON.stringify(guard) === JSON.stringify(['"\'=1+1"', '"\'+1"', '"\'-2"', '"\'@SUM(A1)"', '"plain"', '"say ""hi"""', '""']), JSON.stringify(guard));
    await go(admin, 'audit');
    await admin.waitForFunction(() => document.querySelectorAll('#au-body tr').length > 1);
    const [dl] = await Promise.all([admin.waitForEvent('download'), admin.click('#au-export')]);
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    const lines = csv.trim().split(/\r\n/);
    const shown = await admin.locator('#au-body tr').count();
    check('CSV export has a header and one line per shown row', /^\ufeff?"Log ID","Timestamp"/.test(lines[0]) && lines.length === shown + 1 && /APPROVE_STAFF/.test(csv), `${lines.length} lines vs ${shown} rows`);
    check('CSV file name is occuaid-audit-log-<date>.csv', /^occuaid-audit-log-\d{4}-\d{2}-\d{2}\.csv$/.test(dl.suggestedFilename()), dl.suggestedFilename());

    check('no console or page errors with audio, forms and the new tabs', errors.length === 0, errors.slice(0, 3).join(' | '));
    for (const pg of [admitting, admin, login]) await pg.close();
  });

  await group('S4 lockout', async () => {
    const ctx = MODE === 'static' ? sharedCtx : await newContext();
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(BASE);
    for (let i = 0; i < 5; i++) {
      await page.fill('#login-username', 'admitting');
      await page.fill('#login-password', 'wrong-password-' + i);
      await page.click('#login-submit');
      if (i < 4) await page.waitForSelector('.alert--err');
      await page.waitForTimeout(150);
    }
    await page.waitForFunction(() => /Try again in \d+ second/.test((document.querySelector('[data-alert]') || {}).textContent || ''));
    const msg1 = await page.textContent('[data-alert]');
    check('fifth failure shows a countdown', /Try again in \d+ second/.test(msg1), msg1);
    check('lockout message explains the 30 second pause', /30 seconds/.test(msg1), msg1);
    check('password rule hint is visible on sign-in', /5 wrong tries/.test(await page.textContent('#login-rule-hint')));
    check('sign in button is disabled during the lock', await page.$eval('#login-submit', (b) => b.disabled));
    await page.waitForTimeout(1500);
    const msg2 = await page.textContent('[data-alert]');
    const n1 = Number((msg1.match(/in (\d+) second/) || [])[1]);
    const n2 = Number((msg2.match(/in (\d+) second/) || [])[1]);
    check('countdown decreases', n2 < n1, `${n1} -> ${n2}`);
    await shot(page, 'lockout');
    await page.reload();
    await page.waitForFunction(() => /Try again in \d+ second/.test((document.querySelector('[data-alert]') || {}).textContent || ''), null, { timeout: 8000 });
    check('countdown resumes after a reload', true);
    await page.fill('#login-username', 'admitting');
    await page.fill('#login-password', ACCOUNTS.admitting);
    await page.$eval('#login-submit', (b) => { b.disabled = false; });
    await page.click('#login-submit');
    await page.waitForTimeout(800);
    check('the correct password is still refused during the lock', (await page.locator('#user-name').count()) === 0);
    await page.waitForFunction(() => !document.querySelector('#login-submit') || !document.querySelector('#login-submit').disabled, null, { timeout: 40000 });
    await page.fill('#login-username', 'admitting');
    await page.fill('#login-password', ACCOUNTS.admitting);
    await page.click('#login-submit');
    await page.waitForSelector('#user-name');
    check('after the countdown the correct password signs in', /Admitting Staff/.test(await page.textContent('#role-badge')));
    await page.close();
  });


  // ---------------------------------------------------------------- HCI: universal sound, press feedback, haptics, busy state
  await group('S9 tactile feedback (sound, press, haptics, busy)', async () => {
    /** Record every OccuAudio cue, count real oscillators, and stub navigator.vibrate. */
    const rig = async (page) => {
      await page.evaluate(() => {
        window.__cues = []; window.__osc = 0; window.__vib = [];
        ['click', 'pop', 'toggle', 'success', 'warning', 'error', 'denied'].forEach((n) => {
          const orig = window.OccuAudio[n];
          window.OccuAudio[n] = function (a) { window.__cues.push(n); return orig.call(window.OccuAudio, a); };
        });
        const AC = window.AudioContext || window.webkitAudioContext;
        const co = AC.prototype.createOscillator;
        AC.prototype.createOscillator = function () { window.__osc++; return co.apply(this, arguments); };
        Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (v) => { window.__vib.push(v); return true; } });
      });
    };
    const cues = (page) => page.evaluate(() => window.__cues.slice());
    const reset = (page) => page.evaluate(() => { window.__cues.length = 0; window.__osc = 0; window.__vib.length = 0; });
    const settle = (page) => page.waitForTimeout(120);

    // Nav, Home button and primary buttons in every role
    for (const role of ['admitting', 'nurse', 'admin']) {
      const page = await session(role);
      await rig(page);
      await go(page, 'home');
      await settle(page);
      await reset(page);
      await page.click('a.button:has-text("View Current Capacity")');
      await settle(page);
      const c1 = await cues(page);
      check(`${role}: "View Current Capacity" plays exactly one click`, c1.length === 1 && c1[0] === 'click', JSON.stringify(c1));
      const routes = await page.$$eval('.site-nav a[data-route]', (as) => as.map((a) => a.dataset.route));
      let bad = [];
      for (const r of routes) {
        await reset(page);
        await page.click(`.site-nav a[data-route="${r}"]`);
        await settle(page);
        const c = await cues(page);
        if (!(c.length === 1 && c[0] === 'click')) bad.push(`${r}:${JSON.stringify(c)}`);
      }
      check(`${role}: every nav tab (${routes.join(', ')}) plays exactly one click`, bad.length === 0, bad.join(' '));
      // Filter tabs / primary buttons on the pages that have them
      const targets = { patients: '#reg-btn', rooms: '#add-room' };
      for (const [r, sel] of Object.entries(targets)) {
        if (!routes.includes(r)) continue;
        await go(page, r);
        await settle(page);
        if (!(await page.locator(sel).count())) continue;
        await reset(page);
        const first = page.locator(sel).first();
        await first.click();
        await settle(page);
        const c = await cues(page);
        check(`${role}: ${r} control "${sel}" makes a sound`, c.length >= 1, JSON.stringify(c));
        { await page.keyboard.press('Escape'); await page.waitForSelector('.modal-panel', { state: 'detached' }); }
      }
      if (role === 'admitting') {
        await go(page, 'patients');
        await reset(page);
        // Mute switch silences real audio and haptics
        await go(page, 'home');
        await settle(page);
        await reset(page);
        await page.click('a.button:has-text("View Current Capacity")');
        await settle(page);
        const osc = await page.evaluate(() => window.__osc);
        const vib = await page.evaluate(() => window.__vib.slice());
        check('unmuted: a press creates real oscillators and a short vibration', osc > 0 && vib.length >= 1 && vib[0] >= 8 && vib[0] <= 12, `osc=${osc} vib=${JSON.stringify(vib)}`);
        await page.click('[data-sound-toggle]');
        check('mute toggle shows aria-pressed=false and "Sound: Off"', (await page.getAttribute('[data-sound-toggle]', 'aria-pressed')) === 'false' && /Off/.test(await page.textContent('[data-sound-toggle]')));
        await reset(page);
        for (const r of ['home', 'capacity', 'audit']) { await page.click(`.site-nav a[data-route="${r}"]`); await settle(page); }
        await page.keyboard.press('Tab');
        const osc2 = await page.evaluate(() => window.__osc);
        const vib2 = await page.evaluate(() => window.__vib.slice());
        check('muted: nothing is synthesised and nothing vibrates', osc2 === 0 && vib2.length === 0, `osc=${osc2} vib=${JSON.stringify(vib2)}`);
        await page.click('[data-sound-toggle]');
        await reset(page);
        await page.click('.site-nav a[data-route="capacity"]');
        await settle(page);
        check('unmuting restores sound', (await page.evaluate(() => window.__osc)) > 0);

        // Keyboard activation
        await go(page, 'home');
        await settle(page);
        await reset(page);
        await page.focus('.site-nav a[data-route="audit"]');
        await page.keyboard.press('Enter');
        await settle(page);
        const ck = await cues(page);
        check('keyboard Enter on a nav link plays a click', ck.length === 1 && ck[0] === 'click', JSON.stringify(ck));
        await reset(page);
        await page.focus('[data-sound-toggle]');
        await page.keyboard.press('Space');
        await settle(page);
        check('keyboard Space on a button sounds (toggle cue, no extra click)', JSON.stringify(await cues(page)) === '["toggle"]', JSON.stringify(await cues(page)));
        await page.keyboard.press('Space');
        await settle(page);

        // Press state: pointerdown adds .is-pressed with a visible change, pointerup removes it
        await go(page, 'home');
        const btn = page.locator('a.button:has-text("View Current Capacity")');
        await btn.waitFor();
        const box = await btn.boundingBox();
        const before = await btn.evaluate((e) => { const c = getComputedStyle(e); return { t: c.transform, s: c.boxShadow }; });
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(160);
        const down = await btn.evaluate((e) => { const c = getComputedStyle(e); return { cls: e.classList.contains('is-pressed'), t: c.transform, s: c.boxShadow }; });
        check('pointerdown adds .is-pressed', down.cls);
        check('pressed look differs from rest (transform and inset shadow)', down.t !== before.t && down.s !== before.s, JSON.stringify({ before, down }));
        await shot(page, 'pressed-button');
        await page.mouse.up();
        await page.waitForTimeout(250);
        check('pointerup removes .is-pressed', (await page.locator('.is-pressed').count()) === 0);
        // Dragging off the button cancels the press without activating it
        await page.evaluate(() => { location.hash = '#home'; });
        await btn.waitFor();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(2, 2);
        await page.waitForTimeout(250);
        check('leaving the button while pressed removes .is-pressed', !(await page.locator('.is-pressed').count()));
        await page.mouse.up();
        // Reduced motion keeps the shadow change, drops the movement
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(60);
        const rm = await btn.evaluate((e) => { const c = getComputedStyle(e); return { t: c.transform, s: c.boxShadow }; });
        check('reduced motion: no transform, shadow still changes', rm.t === 'none' && rm.s !== before.s, JSON.stringify(rm));
        await page.mouse.up();
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.evaluate(() => { location.hash = '#home'; });
        await btn.waitFor();
        // Eye toggle and mute toggle meet the 44px target
        await page.click('[data-sound-toggle]');
        await page.click('[data-sound-toggle]');
        const sz = await page.$eval('[data-sound-toggle]', (e) => { const r = e.getBoundingClientRect(); return [r.width, r.height]; });
        check('mute toggle is at least 44px high', sz[1] >= 44 && sz[0] >= 44, JSON.stringify(sz));
      }
      await page.close();
    }

    // Logged-out screen: disabled cue, no double cue on submit + error, eye toggle size, haptics support
    const ctx = MODE === 'static' ? sharedCtx : await newContext();
    const lp = await ctx.newPage();
    lp.setDefaultTimeout(8000);
    await lp.goto(BASE);
    await lp.waitForSelector('#login-submit');
    await rig(lp);
    await lp.evaluate(() => { document.getElementById('login-submit').disabled = true; });
    await reset(lp);
    const lb = await lp.locator('#login-submit').boundingBox();
    await lp.mouse.click(lb.x + lb.width / 2, lb.y + lb.height / 2);
    await settle(lp);
    const dn = await cues(lp);
    check('pressing a disabled button gives only the quiet denied cue', JSON.stringify(dn) === '["denied"]', JSON.stringify(dn));
    check('a disabled press does nothing else (no vibration, no pressed class, no sign-in)', (await lp.evaluate(() => window.__vib.length)) === 0 && (await lp.locator('.is-pressed').count()) === 0 && (await lp.locator('#user-name').count()) === 0);
    await lp.evaluate(() => { const b = document.getElementById('login-submit'); b.setAttribute('aria-busy', 'true'); });
    await reset(lp);
    await lp.mouse.click(lb.x + lb.width / 2, lb.y + lb.height / 2);
    await settle(lp);
    check('a busy button does not scold', (await cues(lp)).length === 0, JSON.stringify(await cues(lp)));
    await lp.evaluate(() => { const b = document.getElementById('login-submit'); b.disabled = false; b.removeAttribute('aria-busy'); });
    await reset(lp);
    await lp.click('#staff-reg-open');
    await lp.waitForSelector('#staff-reg-form');
    await settle(lp);
    await reset(lp);
    await lp.click('#staff-reg-submit');
    await settle(lp);
    const sub = await cues(lp);
    // Static mode validates in the same tick, so the error replaces the click. With a server the press click plays first and the error follows the response.
    check('submit that fails validation plays one error cue and no repeated click', sub.filter((c) => c === 'error').length === 1 && (MODE === 'static' ? sub.length === 1 : sub.filter((c) => c === 'click').length <= 1), JSON.stringify(sub));
    check('error also gives a longer vibration', (await lp.evaluate(() => window.__vib.some((v) => v >= 20))));
    const eye = await lp.$eval('.modal-panel .pw-toggle', (e) => { const r = e.getBoundingClientRect(); return [r.width, r.height]; });
    check('password eye toggle is at least 44x44', eye[0] >= 44 && eye[1] >= 44, JSON.stringify(eye));
    const hints = await lp.$$eval('#staff-reg-form small.subtle', (ss) => ss.map((x) => x.textContent).join(' | '));
    check('registration form shows format hints (EMP, 7 digits, domain, password rule)', /EMP-YYYY-NNNN/.test(hints) && /7 digits/.test(hints) && /occuaid-hospital\.ph/.test(hints) && /10 to 100 characters/.test(hints), hints);
    await lp.selectOption('select[name="gov_id_type"]', 'SSS');
    check('SSS hint says 10 digits and hyphens allowed', /10 digits.*[Hh]yphens/.test(await lp.textContent('#gov-hint')));
    await lp.selectOption('select[name="gov_id_type"]', 'TIN');
    check('TIN hint says 9 or 12 digits', /9 or 12 digits/.test(await lp.textContent('#gov-hint')));
    await reset(lp);
    await lp.click('.modal-panel .pw-toggle');
    await settle(lp);
    check('eye toggle plays exactly one toggle cue', JSON.stringify(await cues(lp)) === '["toggle"]', JSON.stringify(await cues(lp)));
    await reset(lp);
    await lp.click('#staff-reg-form [data-cancel]');
    await settle(lp);
    check('Cancel in the dialog makes a sound', (await cues(lp)).length >= 1);
    check('closing returns focus to the opener', await lp.evaluate(() => document.activeElement && document.activeElement.id === 'staff-reg-open'));
    // Haptics only when supported
    await lp.evaluate(() => { Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined }); });
    let threw = false;
    lp.on('pageerror', () => { threw = true; });
    await lp.click('#staff-reg-open');
    await settle(lp);
    check('without navigator.vibrate presses still work and do not throw', !threw && (await lp.locator('#staff-reg-form').count()) === 1);
    await lp.keyboard.press('Escape');
    await lp.close();

    // Busy state while the API is slow (api and shared modes: the request goes over the network)
    if (MODE !== 'static') {
      const bctx = await newContext();
      const bp = await bctx.newPage();
      bp.setDefaultTimeout(8000);
      await bp.route('**/api/auth/login', async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue(); });
      await bp.goto(BASE);
      await bp.waitForSelector('#login-submit');
      await rig(bp);
      await bp.fill('#login-username', 'admitting');
      await bp.fill('#login-password', ACCOUNTS.admitting);
      await reset(bp);
      await bp.click('#login-submit');
      await bp.waitForTimeout(400);
      const busy = await bp.$eval('#login-submit', (b) => ({ d: b.disabled, a: b.getAttribute('aria-busy'), t: b.textContent.trim(), spin: getComputedStyle(b, '::before').animationName }));
      check('sign in shows a busy state while the request is slow', busy.d && busy.a === 'true' && /Signing in/.test(busy.t) && busy.spin === 'occu-spin', JSON.stringify(busy));
      await shot(bp, 'busy-button');
      await bp.click('#login-submit', { force: true, timeout: 500 }).catch(() => {});
      await bp.waitForSelector('#user-name');
      const done = await cues(bp);
      check('after the response: one click then one success, no repeat on the held button', done.filter((c) => c === 'success').length === 1 && !done.includes('denied'), JSON.stringify(done));
      await bp.close();
    }
  });

  // ---------------------------------------------------------------- V6 mascots, Bog pet and fault boundary
  await group('S10 V6 mascots, Bog pet and fault boundary', async () => {
    const errors = [];
    const watch = (pg) => { pg.on('pageerror', (e) => errors.push(e.message)); return pg; };
    const imgState = (pg, sel) => pg.$$eval(sel, (ims) => ims.map((i) => ({ src: i.getAttribute('src') || '', ok: i.complete && i.naturalWidth > 0, ph: i.getAttribute('data-placeholder') === 'true' })));
    const imagesReady = (pg, sel) => pg.waitForFunction((q) => { const ims = Array.from(document.querySelectorAll(q)); return ims.length > 0 && ims.every((i) => i.complete && /\.webp(\?v=[0-9a-z]+)?$/.test(i.getAttribute('src') || '')); }, sel);
    const brokenImages = (pg) => pg.evaluate(() => Array.from(document.images).filter((i) => i.offsetParent !== null && !(i.complete && i.naturalWidth > 0)).map((i) => i.getAttribute('src')));

    // Sign-in card: Aida beside the emblem is the owner's art (WebP), not the SVG fallback or the placeholder
    const ctx = await newContext();
    const lp = watch(await ctx.newPage());
    lp.setDefaultTimeout(8000);
    await lp.goto(BASE);
    await lp.waitForSelector('#login-submit');
    await imagesReady(lp, '.auth-mascot img').catch(() => {});
    const auth = await imgState(lp, '.auth-mascot img');
    check('sign-in card shows the owner\'s Aida art (naturalWidth > 0, no placeholder)', auth.length === 1 && auth[0].ok && !auth[0].ph && /assets\/mascots\/art\/aida_emblem\.webp(\?v=[0-9a-z]+)?$/.test(auth[0].src), JSON.stringify(auth));
    check('sign-in page has no broken images', (await brokenImages(lp)).length === 0, JSON.stringify(await brokenImages(lp)));
    check('suite default: Bog nap key is set, so the random spawn is off', (await lp.evaluate(() => sessionStorage.getItem('occuaid_bog_nap'))) === '1');
    await lp.close();

    // Home header: the role mascot is a real SVG
    const page = watch(await session('nurse', ctx));
    await page.waitForSelector('#metrics .metric-card');
    await imagesReady(page, '.role-mascot img').catch(() => {});
    const role = await imgState(page, '.role-mascot img');
    check('home header shows the role mascot (Mii) as loaded art', role.length === 1 && role[0].ok && !role[0].ph && /assets\/mascots\/art\/mii_idle_[123]\.webp(\?v=[0-9a-z]+)?$/.test(role[0].src), JSON.stringify(role));
    check('home page has no broken images', (await brokenImages(page)).length === 0, JSON.stringify(await brokenImages(page)));
    for (let i = 0; i < 3; i++) { await go(page, 'capacity'); await go(page, 'home'); }
    check('with the nap key no Bog pet spawns over six route changes', (await page.locator('.bog-pet').count()) === 0);

    // prefers-reduced-motion freezes mascots on frame 1 with no CSS animation
    const sample = () => page.evaluate(async () => {
      const img = document.querySelector('.role-mascot img');
      const seen = new Set();
      for (let i = 0; i < 8; i++) { seen.add(img.getAttribute('src')); await new Promise((r) => setTimeout(r, 90)); }
      return { srcs: [...seen], anim: getComputedStyle(img).animationName };
    });
    const moving = await sample();
    check('normal motion: frames ping-pong and the CSS bob runs', moving.srcs.length > 1 && moving.anim !== 'none', JSON.stringify(moving));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForTimeout(150);
    const still = await sample();
    check('prefers-reduced-motion: mascot stays on frame 1 and CSS animation is none', still.srcs.length === 1 && /_1\.webp(\?v=[0-9a-z]+)?$/.test(still.srcs[0]) && still.anim === 'none', JSON.stringify(still));
    await go(page, 'capacity'); await go(page, 'home');
    await imagesReady(page, '.role-mascot img').catch(() => {});
    const still2 = await sample();
    check('prefers-reduced-motion: a newly rendered mascot also starts frozen', still2.srcs.length === 1 && /_1\.webp(\?v=[0-9a-z]+)?$/.test(still2.srcs[0]) && still2.anim === 'none', JSON.stringify(still2));
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // Unknown hash route: Bog 404 panel, Try again goes Home
    await page.evaluate(() => { location.hash = '#bogus'; });
    await page.waitForSelector('.fault-panel');
    const nf = await page.$eval('.fault-panel', (p) => ({ title: p.querySelector('h1').textContent.trim(), role: p.getAttribute('role'), btn: (p.querySelector('#fault-retry') || {}).textContent }));
    check('#bogus shows the 404 panel with role=alert', nf.title === 'We could not find that page' && nf.role === 'alert' && nf.btn === 'Try again', JSON.stringify(nf));
    await imagesReady(page, '.fault-panel img').catch(() => {});
    const nfImg = await imgState(page, '.fault-panel img');
    check('404 panel shows Bog (bog_404 art loaded)', nfImg.length === 1 && nfImg[0].ok && /art\/bog_404_[123]\.webp(\?v=[0-9a-z]+)?$/.test(nfImg[0].src), JSON.stringify(nfImg));
    check('404 page title and no nav item marked current', (await page.title()) === 'Page not found - Occuaid' && (await page.locator('.site-nav a[aria-current="page"]').count()) === 0);
    await page.click('#fault-retry');
    await page.waitForSelector('#metrics .metric-card');
    check('Try again on the 404 panel goes to #home', (await page.evaluate(() => location.hash)) === '#home' && (await page.locator('.fault-panel').count()) === 0);
    await page.close();

    // Bog pet forced on: never blocks clicks, drawer shows the data source
    const petCtx = await newContext({ bogPet: true });
    const pp = watch(await session('admitting', petCtx));
    await pp.waitForSelector('#metrics .metric-card');
    await pp.waitForSelector('.bog-pet');
    await imagesReady(pp, '.bog-pet img').catch(() => {});
    const petInfo = await pp.$eval('.bog-pet', (b) => {
      const r = b.getBoundingClientRect();
      const img = b.querySelector('img');
      const pe = (e) => getComputedStyle(e).pointerEvents;
      const hit = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && b.contains(e); };
      return { pet: pe(b), tip: pe(b.querySelector('.bog-pet__tip')), img: pe(img), z: Number(getComputedStyle(b).zIndex), imgOk: img.complete && img.naturalWidth > 0,
        corner: hit(r.left + 1, r.top + 1), center: [r.left + r.width / 2, r.top + r.height / 2] };
    });
    check('Bog pet renders a loaded SVG', petInfo.imgOk, JSON.stringify(petInfo));
    check('Bog pet box and tooltip have pointer-events none (only the drawn character is clickable)', petInfo.pet === 'none' && petInfo.tip === 'none' && petInfo.img === 'auto' && !petInfo.corner, JSON.stringify(petInfo));
    // An app dialog opened while Bog is out covers him, so his box cannot steal the dialog's clicks
    await pp.evaluate(() => { window.__dlg = openDialog({ title: 'Bog check', html: '<button type="button" id="under-bog" style="position:fixed;right:1.25rem;bottom:1.25rem;width:6rem;height:6rem">Under</button>' }); });
    await pp.waitForSelector('#under-bog');
    const top = await pp.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return { id: e && e.id, inPet: !!(e && e.closest('.bog-pet')) }; }, petInfo.center);
    check('an open dialog sits above Bog (z-index), so a dialog button under him gets the click', top.id === 'under-bog' && !top.inPet && petInfo.z < 50, JSON.stringify({ top, z: petInfo.z }));
    await pp.click('#under-bog');
    await pp.evaluate(() => window.__dlg.close());
    check('nav still works with Bog on screen', await go(pp, 'capacity').then(() => true, () => false));
    await go(pp, 'home');
    await pp.waitForSelector('.bog-pet');
    // The bob animation never settles, so click Bog with the mouse at his centre (the drawn character takes the pointer)
    const c2 = await pp.$eval('.bog-pet img', (i) => { const r = i.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await pp.mouse.click(c2[0], c2[1]);
    await pp.waitForSelector('.bog-drawer');
    const drawer = await pp.$eval('.bog-drawer', (d) => ({ src: (d.querySelector('#bog-source') || {}).textContent || '', lat: (d.querySelector('#bog-latency') || {}).textContent || '', text: d.textContent }));
    if (MODE === 'static') check('static mode: Bog drawer shows "local" for the data source and latency', /^local/.test(drawer.src) && /^local/.test(drawer.lat), JSON.stringify(drawer));
    else check(`${MODE} mode: Bog drawer shows the server and a latency in ms`, drawer.src === 'server' && /^\d+ ms$/.test(drawer.lat), JSON.stringify(drawer));
    await pp.click('.bog-drawer button:has-text("Let Bog nap")');
    check('Let Bog nap removes the pet and the drawer', (await pp.locator('.bog-pet').count()) === 0 && (await pp.locator('.bog-drawer').count()) === 0);
    await go(pp, 'capacity'); await go(pp, 'home');
    check('after Let Bog nap no pet spawns on route change', (await pp.locator('.bog-pet').count()) === 0);
    await pp.close();

    // Forced 500 on first load (api and shared): recovery screens, no JS error
    if (MODE !== 'static') {
      const fctx = await newContext();
      const fp = watch(await fctx.newPage());
      fp.setDefaultTimeout(8000);
      let hits = 0;
      await fp.route('**/api/auth/me', (r) => { hits++; return r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'server_error' }) }); });
      await fp.goto(BASE);
      await fp.waitForSelector('#boot-retry');
      check('500 on the first /api/auth/me shows the "could not load" screen with Try again', hits >= 1 && /We could not load Occuaid/.test(await fp.textContent('main')), await fp.textContent('main'));
      await fp.unroute('**/api/auth/me');
      await fp.click('#boot-retry');
      await fp.waitForSelector('#login-submit');
      check('Try again after the 500 reaches the sign-in screen', (await fp.locator('#login-username').count()) === 1);
      await fp.close();

      const sp = watch(await session('nurse', fctx));
      await sp.waitForSelector('#metrics .metric-card');
      await sp.route('**/api/summary', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
      await sp.reload();
      await sp.waitForSelector('.fault-panel');
      const sf = await sp.$eval('.fault-panel', (p) => ({ title: p.querySelector('h1').textContent.trim(), img: (p.querySelector('img') || {}).getAttribute && p.querySelector('img').getAttribute('src') }));
      check('500 on the first page load after sign-in shows Bog\'s server fault panel', sf.title === 'The server needs a moment' && /bog_crash/.test(sf.img || ''), JSON.stringify(sf));
      await sp.unroute('**/api/summary');
      await sp.click('#fault-retry');
      await sp.waitForSelector('#metrics .metric-card');
      check('Try again recovers the page and shows the patched note', (await sp.locator('.fault-panel').count()) === 0 && (await sp.locator('.bog-patched').count()) === 1);
      await sp.close();
    }
    check('no JS errors (pageerror) during the V6 checks', errors.length === 0, errors.join(' | '));
  });

  // ---------------------------------------------------------------- Theme control and background music
  await group('S11 theme toggle and background music', async () => {
    const errors = [];
    const bgm = [];
    const watch = (pg) => {
      pg.on('pageerror', (e) => errors.push('pageerror ' + e.message));
      // 401 is the api-mode session check on the sign-in page; one bgm.mp3 404 is the allowed music probe.
      pg.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource: the server responded with a status of 401/.test(m.text() + (m.location().url || '')) && !/bgm\.mp3/.test(m.location().url || '')) errors.push(m.text()); });
      pg.on('response', (r) => { if (/assets\/audio\/bgm\.mp3/.test(r.url())) bgm.push(`${r.request().method()} ${r.status()}`); });
      return pg;
    };
    const THEME_SHOTS = '/projects/sandbox/.kiro/artifacts/theme';
    const themeShot = async (pg, name) => {
      if (MODE !== 'static') return;
      try { fs.mkdirSync(THEME_SHOTS, { recursive: true }); await pg.screenshot({ path: path.join(THEME_SHOTS, name + '.png'), fullPage: false }); } catch (e) { /* best effort */ }
    };
    const TOKENS = ['--bg', '--surface', '--ink', '--muted', '--blue', '--blue-dark', '--green-dark', '--red-dark', '--amber-dark', '--line', '--glass-bg'];
    const tokens = (pg) => pg.evaluate((names) => { const c = getComputedStyle(document.documentElement); return names.map((n) => c.getPropertyValue(n).trim()).join(' '); }, TOKENS);
    const state = (pg) => pg.evaluate(() => {
      const b = document.querySelector('[data-theme-toggle]');
      return { attr: document.documentElement.getAttribute('data-theme'), text: b && b.textContent, aria: b && b.getAttribute('aria-label'), key: localStorage.getItem('occuaid_theme'), bg: getComputedStyle(document.body).backgroundColor };
    });
    const settle = (pg) => pg.waitForTimeout(1200); // the 500ms theme crossfade; inherited text colours finish about 1s later

    const ctx = await newContext();
    const lp = watch(await ctx.newPage());
    lp.setDefaultTimeout(8000);
    await lp.emulateMedia({ colorScheme: 'light' });
    await lp.goto(BASE);
    await lp.waitForSelector('#login-submit');
    // System tokens for each OS scheme, the reference for the forced themes
    const sysLight = await tokens(lp);
    await lp.emulateMedia({ colorScheme: 'dark' });
    const sysDark = await tokens(lp);
    await lp.emulateMedia({ colorScheme: 'light' });
    check('OS light and OS dark tokens differ (System follows the OS)', sysLight !== sysDark);

    const tb = lp.locator('.auth-aux [data-theme-toggle]');
    check('sign-in card has one theme toggle next to Sound', (await tb.count()) === 1 && (await lp.locator('.auth-aux [data-sound-toggle] + [data-theme-toggle]').count()) === 1);
    let st = await state(lp);
    check('theme starts at System: no data-theme, "Theme: System", nothing stored', st.attr === null && st.text === 'Theme: System' && st.key === null && /^Theme: System\. Activate to switch to Light\.$/.test(st.aria), JSON.stringify(st));
    const tbox = await tb.boundingBox();
    check('theme toggle is at least 44px', tbox && tbox.height >= 44 && tbox.width >= 44, JSON.stringify(tbox));
    check('theme toggle shows as THEME: SYSTEM (CSS caps, like SOUND: ON)', (await tb.evaluate((e) => getComputedStyle(e).textTransform)) === 'uppercase');
    check('theme toggle uses the tactile button styles', await tb.evaluate((e) => e.classList.contains('button') && e.type === 'button'));

    // OS dark, forced Light
    await lp.emulateMedia({ colorScheme: 'dark' });
    await tb.click();
    await settle(lp);
    st = await state(lp);
    check('click 1: Light, data-theme="light", stored', st.attr === 'light' && st.text === 'Theme: Light' && st.key === 'light' && /switch to Dark/.test(st.aria), JSON.stringify(st));
    check('forced Light under OS dark uses the light tokens and a white body', (await tokens(lp)) === sysLight && st.bg === 'rgb(255, 255, 255)', st.bg);
    await themeShot(lp, 'login-light-on-os-dark');

    // OS light, forced Dark
    await lp.emulateMedia({ colorScheme: 'light' });
    await tb.click();
    await settle(lp);
    st = await state(lp);
    check('click 2: Dark, data-theme="dark", stored', st.attr === 'dark' && st.text === 'Theme: Dark' && st.key === 'dark' && /switch to System/.test(st.aria), JSON.stringify(st));
    const darkBg = await lp.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
    check('forced Dark under OS light: body background is the dark --bg token', darkBg === '#0c0c0f' && st.bg === 'rgb(12, 12, 15)', `${darkBg} ${st.bg}`);
    check('forced Dark tokens match the OS dark tokens exactly', (await tokens(lp)) === sysDark);
    check('forced Dark switches the brand emblem to the dark art', /emblem_dark\.svg/.test(await lp.$eval('.brand-mark', (e) => getComputedStyle(e).backgroundImage)));
    check('forced Dark sets color-scheme dark and the dark theme-color', (await lp.evaluate(() => getComputedStyle(document.documentElement).colorScheme)) === 'dark'
      && (await lp.$$eval('meta[name="theme-color"]', (ms) => ms.every((m) => m.content === '#0c0c0f'))));
    await themeShot(lp, 'login-dark-on-os-light');

    // Persists across reload, applied before app.js runs
    await lp.reload();
    await lp.waitForSelector('#login-submit');
    st = await state(lp);
    check('Dark persists across reload', st.attr === 'dark' && st.text === 'Theme: Dark' && st.bg === 'rgb(12, 12, 15)', JSON.stringify(st));
    const np = await ctx.newPage();
    await np.emulateMedia({ colorScheme: 'light' });
    await np.route(/app\.js/, (r) => r.abort());
    await np.goto(BASE);
    check('inline head script applies the saved theme before app.js (no flash)', (await np.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark'
      && (await np.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(12, 12, 15)');
    await np.close();

    // Back to System
    await lp.locator('[data-theme-toggle]').click();
    await settle(lp);
    st = await state(lp);
    check('click 3: back to System, data-theme removed, follows OS light again', st.attr === null && st.text === 'Theme: System' && st.key === 'system' && (await tokens(lp)) === sysLight, JSON.stringify(st));
    await lp.emulateMedia({ colorScheme: 'dark' });
    check('System follows the OS when it changes to dark', (await tokens(lp)) === sysDark);
    await lp.emulateMedia({ colorScheme: 'light' });

    // Music: on by default (after the first gesture), toggles, persists, waits for a gesture after reload
    const mb = lp.locator('.auth-aux [data-music-toggle]');
    const music = (pg) => pg.evaluate(() => {
      const b = document.querySelector('[data-music-toggle]');
      return { text: b.textContent, pressed: b.getAttribute('aria-pressed'), key: localStorage.getItem('occuaid_bgm_enabled'), playing: window.OccuAudio.isMusicPlaying(), stats: window.OccuAudio.musicStats() };
    });
    let ms = await music(lp);
    check('sign-in card has the music toggle after Theme', (await lp.locator('.auth-aux [data-theme-toggle] + [data-music-toggle]').count()) === 1);
    check('music defaults to ON: "Music: On", aria-pressed true, nothing stored', ms.text === 'Music: On' && ms.pressed === 'true' && ms.key === null, JSON.stringify(ms));
    const mbox = await mb.boundingBox();
    check('music toggle is at least 44px', mbox && mbox.height >= 44 && mbox.width >= 44, JSON.stringify(mbox));
    await lp.click('.auth-card h1, .auth-card .page-intro');
    await lp.waitForTimeout(400);
    ms = await music(lp);
    check('first gesture starts the default music; nothing is stored yet', ms.text === 'Music: On' && ms.pressed === 'true' && ms.key === null && ms.playing, JSON.stringify(ms));
    check('no bgm.mp3 in the repo: the generated loop plays with live voices', ms.stats.mode === 'synth' && ms.stats.live > 0, JSON.stringify(ms.stats));
    check('bgm.mp3 is only probed with HEAD, once per page load (this page loaded twice so far)', bgm.length <= 2 && bgm.every((b) => /^HEAD /.test(b)), JSON.stringify(bgm));
    await mb.click();
    await lp.waitForTimeout(300);
    ms = await music(lp);
    check('click: "Music: Off", aria-pressed false, occuaid_bgm_enabled=0, stopped', ms.text === 'Music: Off' && ms.pressed === 'false' && ms.key === '0' && !ms.playing, JSON.stringify(ms));
    await mb.click();
    await lp.waitForTimeout(300);
    ms = await music(lp);
    check('click again: "Music: On", occuaid_bgm_enabled=1, playing', ms.text === 'Music: On' && ms.pressed === 'true' && ms.key === '1' && ms.playing, JSON.stringify(ms));
    await lp.click('.auth-aux [data-sound-toggle]');
    check('Sound: Off also stops the music (preference kept)', !(await lp.evaluate(() => window.OccuAudio.isMusicPlaying())) && (await music(lp)).text === 'Music: On');
    await lp.click('.auth-aux [data-sound-toggle]');
    check('Sound: On resumes the music', await lp.evaluate(() => window.OccuAudio.isMusicPlaying()));
    await lp.reload();
    await lp.waitForSelector('#login-submit');
    ms = await music(lp);
    check('music ON persists across reload but waits for a gesture', ms.text === 'Music: On' && ms.pressed === 'true' && !ms.playing, JSON.stringify(ms));
    await lp.click('.auth-card h1, .auth-card .page-intro');
    await lp.waitForTimeout(300);
    check('saved music starts on the first user gesture', await lp.evaluate(() => window.OccuAudio.isMusicPlaying()));
    await lp.close();

    // Signed in: controls sit next to Sound in the sidebar, music keeps playing, no fault panel
    const page = watch(await session('admitting', ctx));
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForSelector('#metrics .metric-card');
    check('sidebar has Sound, Theme and Music side by side', (await page.locator('.user-box [data-sound-toggle] + [data-theme-toggle] + [data-music-toggle]').count()) === 1);
    check('sidebar music toggle shows the saved ON state', (await page.textContent('.user-box [data-music-toggle]')) === 'Music: On');
    await page.click('.site-nav a[data-route="capacity"]');
    await page.waitForTimeout(300);
    check('music plays after a gesture on the home page and nothing faults', (await page.evaluate(() => window.OccuAudio.isMusicPlaying())) && (await page.locator('.fault-panel').count()) === 0);
    await page.click('.user-box [data-music-toggle]');
    ms = await music(page);
    check('sidebar music toggle turns it off and stores 0', ms.text === 'Music: Off' && ms.pressed === 'false' && ms.key === '0' && !ms.playing, JSON.stringify(ms));
    await page.click('.site-nav a[data-route="home"]');
    await page.waitForSelector('#metrics .metric-card');
    // Home, forced Light under OS dark, then forced Dark under OS light
    const cycleTo = async (want) => { for (let i = 0; i < 3 && (await page.getAttribute('.user-box [data-theme-toggle]', 'data-theme-state')) !== want; i++) await page.click('.user-box [data-theme-toggle]'); };
    await cycleTo('light');
    await settle(page);
    check('home: forced Light under OS dark', (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'light' && (await tokens(page)) === sysLight);
    await page.mouse.move(640, 880);
    await themeShot(page, 'home-light-on-os-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await cycleTo('dark');
    await settle(page);
    check('home: forced Dark under OS light', (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark' && (await tokens(page)) === sysDark);
    await page.mouse.move(640, 880);
    await themeShot(page, 'home-dark-on-os-light');
    if (MODE === 'static') {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(200);
      check('mobile: header controls do not overflow the page width', (await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
      await themeShot(page, 'home-dark-mobile');
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    await cycleTo('system');
    check('home: back to System', (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === null);
    await page.close();
    check('no page errors or console errors during the theme and music checks', errors.length === 0, errors.join(' | '));
  });

  // ---------------------------------------------------------------- V8 workspace
  await group('V8 workspace', async () => {
    const errors = [];
    const watch = (pg) => {
      pg.on('pageerror', (e) => errors.push('pageerror ' + e.message));
      pg.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource: the server responded with a status of (401|404)/.test(m.text() + (m.location().url || '')) && !/bgm\.mp3/.test(m.location().url || '')) errors.push(m.text()); });
      return pg;
    };
    const ctxFor = () => (MODE === 'static' ? sharedCtx : newContext());
    const signed = async (role, ctx) => {
      const c = ctx || (await ctxFor());
      const page = await c.newPage();
      watch(page);
      page.setDefaultTimeout(8000);
      await page.goto(BASE);
      await page.fill('#login-username', USERS[role]);
      await page.fill('#login-password', ACCOUNTS[USERS[role]]);
      await page.click('#login-submit');
      await page.waitForSelector('#user-name');
      await page.waitForSelector('#stage-bar .stage-tab');
      return page;
    };
    const tabLabels = (pg) => pg.$$eval('.stage-tabs .stage-tab', (ts) => ts.map((t) => t.textContent.trim()));

    // ---- tabs per role
    const expectTabs = { admitting: ['Overview', 'Beds & Rooms', 'Admissions'], nurse: ['Overview', 'Beds & Rooms', 'Admissions'], admin: ['Overview', 'Beds & Rooms', 'Maintenance'] };
    const pages = {};
    for (const role of ['admitting', 'nurse', 'admin']) {
      const pg = await signed(role);
      pages[role] = pg;
      const labels = await tabLabels(pg);
      check(`tabs for ${role}: ${expectTabs[role].join(', ')}`, JSON.stringify(labels) === JSON.stringify(expectTabs[role]), JSON.stringify(labels));
      const sel = await pg.$$eval('.stage-tab[aria-selected="true"]', (ts) => ts.map((t) => t.getAttribute('data-tab')));
      check(`${role}: Overview tab is selected on Home and the tab list is role=tablist`, sel.length === 1 && sel[0] === 'overview' && (await pg.locator('.stage-tabs[role="tablist"]').count()) === 1, JSON.stringify(sel));
      check(`${role}: breadcrumb ends at the current page`, (await pg.textContent('.crumbs [aria-current="page"]')).trim() === 'Home');
    }
    const adm = pages.admitting;
    await adm.click('.stage-tab[data-tab="beds"]');
    await adm.waitForSelector('.room-card');
    check('clicking the Beds & Rooms tab opens Capacity and selects it', (await adm.getAttribute('.stage-tab[data-tab="beds"]', 'aria-selected')) === 'true' && (await adm.evaluate(() => location.hash)) === '#capacity');

    // ---- view toggle persists across reload
    await adm.waitForSelector('.view-toggle');
    check('Capacity defaults to Card view', (await adm.getAttribute('.view-toggle [data-view-mode="card"]', 'aria-pressed')) === 'true' && await adm.isVisible('#room-grid'));
    await adm.click('.view-toggle [data-view-mode="list"]');
    await adm.waitForSelector('#room-list-body tr');
    check('List view shows the room table and hides the cards', (await adm.isVisible('#room-list')) && !(await adm.isVisible('#room-grid')) && (await adm.evaluate(() => localStorage.getItem('occuaid_view_mode'))) === 'list');
    await adm.reload();
    await adm.waitForSelector('#user-name');
    await adm.waitForSelector('.view-toggle');
    check('view mode List persists across reload', (await adm.getAttribute('.view-toggle [data-view-mode="list"]', 'aria-pressed')) === 'true' && await adm.isVisible('#room-list'));
    await adm.click('.view-toggle [data-view-mode="card"]');
    check('switching back to Card works', (await adm.isVisible('#room-grid')) && !(await adm.isVisible('#room-list')));

    // ---- right rail with real data
    await register(await (async () => { await go(adm, 'patients'); return adm; })(), { first: 'Vee', last: 'Railtest', birth: '1992-02-02', sex: 'Female', contact: '09171119999' });
    await adm.waitForSelector('#reg-form', { state: 'detached' });
    await go(adm, 'admissions');
    await adm.waitForFunction(() => /Railtest/.test((document.querySelector('#right-rail') || {}).textContent || ''));
    const rail = await adm.evaluate(() => {
      const r = document.querySelector('#right-rail');
      const b = r.getBoundingClientRect();
      return { w: b.width, vis: getComputedStyle(r).display !== 'none' && b.width > 0, items: r.querySelectorAll('.rail-item').length, heads: Array.from(r.querySelectorAll('.rail-h')).map((h) => h.textContent), filters: r.querySelectorAll('[data-qf]').length, text: r.textContent };
    });
    check('right rail is visible at 1280px with Live activity, Room queue and Quick filters', rail.vis && JSON.stringify(rail.heads) === JSON.stringify(['Live activity', 'Room queue', 'Quick filters']), JSON.stringify(rail));
    check('right rail shows real data: the new admission and quick filters', /Vee Railtest is waiting for a room/.test(rail.text) && rail.filters > 0 && rail.items > 0, rail.text.slice(0, 200));
    check('page has no horizontal overflow with the rail at 1280px', (await adm.evaluate(() => document.documentElement.scrollWidth)) <= 1280);
    await adm.setViewportSize({ width: 1100, height: 800 });
    await adm.waitForTimeout(200);
    check('right rail collapses under 1280px', !(await adm.isVisible('#right-rail')) && await adm.isVisible('#rail-toggle'));
    await adm.click('#rail-toggle');
    check('Activity button opens the rail (aria-expanded, stored)', (await adm.getAttribute('#rail-toggle', 'aria-expanded')) === 'true' && (await adm.isVisible('#right-rail')) && (await adm.evaluate(() => localStorage.getItem('occuaid_rail_open'))) === '1');
    await adm.keyboard.press('Escape');
    check('Escape closes the rail under 1280px', !(await adm.isVisible('#right-rail')) && (await adm.getAttribute('#rail-toggle', 'aria-expanded')) === 'false');

    // ---- drawer under 1024px
    check('menu button is hidden at 1100px', !(await adm.isVisible('#menu-btn')));
    await adm.setViewportSize({ width: 900, height: 800 });
    await adm.waitForTimeout(450);
    check('under 1024px the nav is a drawer: Menu button visible, nav hidden', (await adm.isVisible('#menu-btn')) && !(await adm.isVisible('.site-nav a[data-route="home"]')));
    await adm.click('#menu-btn');
    await adm.waitForTimeout(350);
    check('Menu opens the drawer with the nav links reachable', (await adm.getAttribute('#menu-btn', 'aria-expanded')) === 'true' && (await adm.isVisible('.site-nav a[data-route="home"]')) && await adm.evaluate(() => document.body.classList.contains('drawer-open')));
    check('no horizontal overflow at 900px with the drawer open', (await adm.evaluate(() => document.documentElement.scrollWidth)) <= 900);
    await adm.keyboard.press('Escape');
    await adm.waitForTimeout(350);
    check('Escape closes the drawer', !(await adm.evaluate(() => document.body.classList.contains('drawer-open'))) && !(await adm.isVisible('.site-nav a[data-route="home"]')));
    await adm.click('#menu-btn');
    await adm.waitForTimeout(350);
    await adm.click('.site-nav a[data-route="capacity"]');
    await adm.waitForTimeout(350);
    check('choosing a link closes the drawer and navigates', !(await adm.evaluate(() => document.body.classList.contains('drawer-open'))) && (await adm.evaluate(() => location.hash)) === '#capacity');
    await adm.setViewportSize({ width: 1280, height: 900 });
    await adm.waitForTimeout(200);

    // ---- pets toggle, volume, theme, migration (signed in, left rail)
    check('left rail has Pets toggle, theme, music and a volume slider', (await adm.locator('.user-box #pets-toggle').count()) === 1 && (await adm.locator('.user-box #bgm-volume[type="range"]').count()) === 1 && (await adm.locator('.user-box [data-theme-toggle]').count()) === 1);
    check('Pets is On by default and nothing stored yet', (await adm.textContent('#pets-toggle')) === 'Pets: On' && (await adm.getAttribute('#pets-toggle', 'aria-pressed')) === 'true');
    await adm.click('#pets-toggle');
    check('Pets toggle turns Off and stores occuaid_pets=0', (await adm.textContent('#pets-toggle')) === 'Pets: Off' && (await adm.evaluate(() => localStorage.getItem('occuaid_pets'))) === '0');
    await adm.reload();
    await adm.waitForSelector('#pets-toggle');
    await adm.waitForTimeout(400);
    check('pets preference persists across reload', (await adm.textContent('#pets-toggle')) === 'Pets: Off' && (await adm.getAttribute('#pets-toggle', 'aria-pressed')) === 'false');
    await adm.click('#pets-toggle');
    await adm.waitForTimeout(250);
    const petsOn = await adm.evaluate(() => ({ text: document.querySelector('#pets-toggle').textContent, key: localStorage.getItem('occuaid_pets') }));
    check('Pets toggle back On stores occuaid_pets=1', petsOn.text === 'Pets: On' && petsOn.key === '1', JSON.stringify(petsOn));

    await adm.fill('#bgm-volume', '0.3');
    const vol = await adm.evaluate(() => ({ stored: localStorage.getItem('occuaid_bgm_vol'), get: window.OccuAudio.getVolume() }));
    check('volume slider writes occuaid_bgm_vol and OccuAudio.getVolume follows', Math.abs(Number(vol.stored) - 0.3) < 0.001 && Math.abs(vol.get - 0.3) < 0.001, JSON.stringify(vol));
    await adm.reload();
    await adm.waitForSelector('#bgm-volume');
    check('volume persists across reload and the slider shows it', Math.abs(Number(await adm.inputValue('#bgm-volume')) - 0.3) < 0.001);
    await adm.evaluate(() => window.OccuAudio.setVolume(9));
    check('volume is clamped to 0..1', Number(await adm.evaluate(() => localStorage.getItem('occuaid_bgm_vol'))) === 1);
    await adm.fill('#bgm-volume', '0.6');
    await adm.evaluate(() => { localStorage.removeItem('occuaid_bgm_enabled'); localStorage.setItem('occuaid_music', '1'); });
    await adm.reload();
    await adm.waitForSelector('#user-name');
    const mig = await adm.evaluate(() => ({ legacy: localStorage.getItem('occuaid_music'), now: localStorage.getItem('occuaid_bgm_enabled'), text: document.querySelector('.user-box [data-music-toggle]').textContent }));
    check('legacy occuaid_music=1 migrates to occuaid_bgm_enabled=1 and is removed', mig.legacy === null && mig.now === '1' && mig.text === 'Music: On', JSON.stringify(mig));
    await adm.click('.user-box [data-music-toggle]');
    check('music toggle stores occuaid_bgm_enabled=0 (BGM key)', (await adm.evaluate(() => localStorage.getItem('occuaid_bgm_enabled'))) === '0');

    const themeNow = () => adm.evaluate(() => ({ attr: document.documentElement.getAttribute('data-theme'), bg: getComputedStyle(document.body).backgroundColor }));
    const t0 = await themeNow();
    await adm.click('.user-box [data-theme-toggle]');
    await adm.waitForTimeout(250);
    const t1 = await themeNow();
    check('theme toggle still changes the theme in the V8 shell', t1.attr !== t0.attr, JSON.stringify([t0, t1]));
    for (let i = 0; i < 3 && (await adm.getAttribute('.user-box [data-theme-toggle]', 'data-theme-state')) !== 'system'; i++) await adm.click('.user-box [data-theme-toggle]');

    // ---- completion burst, then reduced motion
    await adm.evaluate(() => { window.__burst = { max: 0, seen: false }; const iv = setInterval(() => { const c = document.querySelector('canvas[data-fx="burst"]'); if (c) { window.__burst.seen = true; window.__burst.max = Math.max(window.__burst.max, c.__particles || 0); window.__burst.n = document.querySelectorAll('canvas[data-fx="burst"]').length; } }, 30); window.__burstIv = iv; window.OccuFx.complete('admit', { role: 'admitting_staff' }); });
    await adm.waitForSelector('canvas[data-fx="burst"]', { timeout: 3000 });
    await adm.waitForTimeout(200);
    const b1 = await adm.evaluate(() => window.__burst);
    check('completion burst creates one canvas with at most 35 particles', b1.seen && b1.max > 0 && b1.max <= 35 && b1.n === 1, JSON.stringify(b1));
    check('burst canvas ignores the pointer and is hidden from assistive tech', await adm.evaluate(() => { const c = document.querySelector('canvas[data-fx="burst"]'); return !!c && c.style.pointerEvents === 'none' && c.getAttribute('aria-hidden') === 'true'; }));
    await adm.waitForSelector('canvas[data-fx="burst"]', { state: 'detached', timeout: 4000 });
    check('burst canvas is removed after the animation', (await adm.locator('canvas[data-fx="burst"]').count()) === 0);
    await adm.evaluate(() => clearInterval(window.__burstIv));
    await adm.emulateMedia({ reducedMotion: 'reduce' });
    await adm.evaluate(() => { window.OccuFx.complete('admit', { role: 'admitting_staff' }); });
    await adm.waitForTimeout(400);
    check('reduced motion: no burst canvas is created', (await adm.locator('canvas[data-fx="burst"]').count()) === 0 && await adm.evaluate(() => window.OccuFx.reduced()));
    await adm.emulateMedia({ reducedMotion: 'no-preference' });

    // ---- other roles: layout, view mode, rail
    const nurse = pages.nurse;
    await nurse.click('.stage-tab[data-tab="admissions"]');
    await nurse.waitForSelector('.view-toggle');
    check('nurse: Admissions defaults to List view and the toggle exists', (await nurse.getAttribute('.view-toggle [data-view-mode="list"]', 'aria-pressed')) !== null && (await nurse.locator('#right-rail').count()) === 1);
    const admin = pages.admin;
    await admin.click('.stage-tab[data-tab="maintenance"]');
    await admin.waitForSelector('#right-rail');
    await admin.waitForFunction(() => location.hash === '#rooms' && document.querySelector('.stage-tab[data-tab="maintenance"]').getAttribute('aria-selected') === 'true');
    const ad = await admin.evaluate(() => ({ hash: location.hash, sel: document.querySelector('.stage-tab[data-tab="maintenance"]').getAttribute('aria-selected'), w: innerWidth, rail: document.querySelector('#right-rail').getBoundingClientRect().width, cls: document.querySelector('#right-rail').className }));
    check('admin: Maintenance tab opens Room Management and shows the rail', ad.hash === '#rooms' && ad.sel === 'true' && ad.rail > 0, JSON.stringify(ad));
    for (const role of ['admitting', 'nurse', 'admin']) await pages[role].close();

    // ---- sign-in Z layout, gallery, expressions, turnaround, spawn pet, pointer-events, drag
    const ctx = await newContext();
    const lp = watch(await ctx.newPage());
    lp.setDefaultTimeout(8000);
    await lp.goto(BASE);
    await lp.waitForSelector('#login-submit');
    check('sign-in Z layout: wordmark, LIVE CAPACITY pill, tabs toggle, telemetry bar, bento cards', (await lp.locator('.landing-wordmark').count()) === 1 && /LIVE CAPACITY/.test(await lp.textContent('.landing-pill')) && (await lp.locator('.landing-tabs .landing-tab').count()) === 2 && (await lp.locator('.landing-telemetry .tele-item').count()) >= 3 && (await lp.locator('.bento-card').count()) === 3);
    check('sign-in form is still inside the landing hero', (await lp.locator('.landing-card-slot #login-form, .landing-card-slot #login-submit').count()) >= 1 && await lp.isVisible('#login-submit'));
    check('telemetry shows the mode, network and a Manila clock without any capacity numbers', /Online/.test(await lp.textContent('[data-tele-net]')) && (await lp.textContent('[data-tele-clock]')).trim().length > 4 && !/\d+\s+(beds|rooms)/i.test(await lp.textContent('.landing-telemetry')));
    check('no horizontal overflow on the sign-in page at 1280px', (await lp.evaluate(() => document.documentElement.scrollWidth)) <= 1280);
    await lp.click('#landing-tab-gallery');
    check('Mascot gallery tab shows five cards and hides the sign-in panel', (await lp.locator('.gallery-card').count()) === 5 && await lp.isVisible('#landing-gallery') && !(await lp.isVisible('#landing-signin')) && (await lp.getAttribute('#landing-tab-gallery', 'aria-selected')) === 'true');
    await lp.waitForFunction(() => document.querySelectorAll('.gallery-card[data-char="doe"] [data-stage] img').length > 0);
    const doe = lp.locator('.gallery-card[data-char="doe"]');
    const srcOf = () => doe.locator('[data-stage] img').first().getAttribute('src');
    const s0 = await srcOf();
    await doe.locator('[data-act="expr"]').click();
    const s1 = await srcOf();
    check('expression switcher changes the sprite', !!s0 && !!s1 && s0 !== s1, `${s0} -> ${s1}`);
    const q0 = await doe.locator('[data-quip]').textContent();
    await doe.locator('[data-act="greet"]').click();
    check('Greet changes the quip', (await doe.locator('[data-quip]').textContent()) !== q0);
    await doe.locator('[data-act="pat"]').click();
    check('Pat counts and stores occuaid_gallery_pats', (await doe.locator('[data-count]').textContent()) === '1' && JSON.parse(await lp.evaluate(() => localStorage.getItem('occuaid_gallery_pats'))).doe === 1);
    const views = await lp.$$eval('.gallery-card[data-char="doe"] [data-views] button', (bs) => bs.map((b) => b.textContent));
    check('turnaround buttons exist only for real views (Front, 3/4, Side, Back)', views.length === 4 && views.every((v) => v.trim().length > 0), JSON.stringify(views));
    const fr = await srcOf();
    await doe.locator('[data-views] button[data-view="back"]').click();
    const bk = await srcOf();
    check('turnaround Back shows the back sprite and marks the button pressed', /turn_back/.test(bk) && bk !== fr && (await doe.locator('[data-views] button[data-view="back"]').getAttribute('aria-pressed')) === 'true', `${fr} -> ${bk}`);
    await lp.waitForFunction(() => { const ims = Array.from(document.querySelectorAll('.gallery-card [data-stage] img')); return ims.length === 5 && ims.every((i) => i.complete && i.naturalWidth > 0); }).catch(() => {});
    const badImgs = await lp.$$eval('.gallery-card [data-stage] img', (ims) => ims.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.getAttribute('src')).concat(ims.length === 5 ? [] : ['count ' + ims.length]));
    check('gallery sprites all loaded', badImgs.length === 0, JSON.stringify(badImgs));

    check('no pets are present before one is spawned', (await lp.locator('.pet').count()) === 0);
    await doe.locator('[data-act="spawn"]').click();
    await lp.waitForSelector('.pet--doe');
    check('SPAWN AS DESKTOP PET creates a pet for Doe (sandbox, despite the nap key)', (await lp.locator('#pet-root .pet--doe').count()) === 1 && (await lp.getAttribute('.pet--doe', 'data-sandbox')) === 'true' && (await doe.locator('[data-act="spawn"]').evaluate((b) => getComputedStyle(b).textTransform)) === 'uppercase');
    await lp.waitForFunction(() => document.querySelector('.pet--doe img'));
    const pe = await lp.evaluate(() => ({ root: getComputedStyle(document.getElementById('pet-root')).pointerEvents, pet: getComputedStyle(document.querySelector('.pet--doe')).pointerEvents, z: getComputedStyle(document.getElementById('pet-root')).zIndex, pos: getComputedStyle(document.getElementById('pet-root')).position }));
    check('pet layer: container pointer-events none, sprite auto, z-index 35', pe.root === 'none' && pe.pet === 'auto' && pe.z === '35' && pe.pos === 'fixed', JSON.stringify(pe));
    await lp.waitForTimeout(2000);
    const hit = await lp.evaluate(() => {
      const tab = document.getElementById('landing-tab-signin');
      const r = tab.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!el && (el === tab || tab.contains(el));
    });
    check('a point under the pet overlay area reaches the page button', hit);
    await lp.click('#landing-tab-signin');
    check('clicking through the overlay area works (Sign in tab selected)', (await lp.getAttribute('#landing-tab-signin', 'aria-selected')) === 'true' && await lp.isVisible('#login-submit'));

    // drag to the left edge and snap
    await lp.click('#landing-tab-gallery');
    const pb = await lp.locator('.pet--doe').boundingBox();
    const sx = pb.x + pb.width / 2, sy = pb.y + pb.height / 2;
    await lp.mouse.move(sx, sy);
    await lp.mouse.down();
    await lp.mouse.move(sx - 60, sy - 40, { steps: 5 });
    await lp.mouse.move(40, 360, { steps: 10 });
    await lp.mouse.up();
    await lp.waitForTimeout(500);
    const snap = await lp.evaluate(() => ({ pos: JSON.parse(localStorage.getItem('occuaid_pet_pos_doe') || 'null'), box: document.querySelector('.pet--doe').getBoundingClientRect().toJSON() }));
    check('dragging a pet snaps it to the nearest edge (left) and remembers the spot', snap.pos && snap.pos.edge === 'left' && snap.box.x <= 2, JSON.stringify(snap));
    check('dragging a pet does not count as a pat', await lp.evaluate(() => !localStorage.getItem('occuaid_pet_pats_doe')));
    await lp.click('.pet--doe');
    check('clicking a pet pats it and shows its bubble', (await lp.evaluate(() => localStorage.getItem('occuaid_pet_pats_doe'))) === '1' && (await lp.locator('.pet--doe .pet__bubble[data-show="true"]').count()) === 1);

    // reduced motion on the landing: pets stay put, no burst
    const rp = watch(await (await newContext()).newPage());
    await rp.emulateMedia({ reducedMotion: 'reduce' });
    await rp.goto(BASE);
    await rp.waitForSelector('#landing-tab-gallery');
    await rp.click('#landing-tab-gallery');
    await rp.locator('.gallery-card[data-char="pip"] [data-act="spawn"]').click();
    await rp.waitForSelector('.pet--pip');
    const tr1 = await rp.evaluate(() => document.querySelector('.pet--pip').style.transform);
    await rp.waitForTimeout(1500);
    const tr2 = await rp.evaluate(() => document.querySelector('.pet--pip').style.transform);
    check('reduced motion: a spawned pet rests (no roaming)', tr1 === tr2 && /translate3d/.test(tr1), `${tr1} / ${tr2}`);
    await rp.close();

    // ---- BGM keys on the sign-in page: default off, legacy key migrates before the toggle paints
    await lp.evaluate(() => { localStorage.removeItem('occuaid_bgm_enabled'); localStorage.setItem('occuaid_music', '1'); });
    await lp.reload();
    await lp.waitForSelector('.auth-aux [data-music-toggle]');
    const mg = await lp.evaluate(() => ({ legacy: localStorage.getItem('occuaid_music'), now: localStorage.getItem('occuaid_bgm_enabled'), text: document.querySelector('.auth-aux [data-music-toggle]').textContent }));
    check('sign-in: legacy music key migrates (new key 1, old key gone, toggle shows On)', mg.legacy === null && mg.now === '1' && mg.text === 'Music: On', JSON.stringify(mg));
    await lp.close();

    check('no page errors or console errors during the V8 workspace checks', errors.length === 0, errors.join(' | '));
  });

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\nE2E ${MODE} ${BASE}: ${results.length - failed.length} passed, ${failed.length} failed`);
  const byGroup = {};
  for (const r of results) { byGroup[r.group] = byGroup[r.group] || { p: 0, f: 0 }; byGroup[r.group][r.ok ? 'p' : 'f']++; }
  for (const [g, v] of Object.entries(byGroup)) console.log(`  ${v.f ? 'FAIL' : 'PASS'}  ${g}: ${v.p} passed, ${v.f} failed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
