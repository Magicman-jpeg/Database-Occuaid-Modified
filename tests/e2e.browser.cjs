'use strict';
/* Browser end-to-end checks for Occuaid, run in headless Chromium.
   BASE_URL  site root, with a trailing slash (for example http://localhost:8100/ or http://localhost:8101/occuaid/)
   MODE      "static" (data in the browser) or "api" (PHP backend; each role gets its own browser context because sessions are cookies)
   Optional: PLAYWRIGHT_CORE (path to playwright-core), CHROME (browser binary), SHOTS (screenshot folder), CHECK_TWO_TAB_WAIT_MS.
   The server must start from an empty database in api mode. Test account passwords are read from README.md. */
const fs = require('fs');
const path = require('path');

const BASE = (process.env.BASE_URL || 'http://localhost:8100/').replace(/\/?$/, '/');
const MODE = process.env.MODE === 'api' ? 'api' : 'static';
const SHOTS = process.env.SHOTS || '/projects/sandbox/.kiro/artifacts/screenshots';
const CORE = process.env.PLAYWRIGHT_CORE || '/inner_container/opt/toolchains/.nvm/versions/node/v22.23.4/lib/node_modules/@playwright/mcp/node_modules/playwright-core';
const CHROME = process.env.CHROME || '/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome';
const { chromium } = require(CORE);

const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
const ACCOUNTS = {};
for (const m of readme.matchAll(/\|\s*([A-Za-z ]+?)\s*\|\s*`(admitting|supervisor|admin)`\s*\|\s*`([^`]+)`\s*\|/g)) ACCOUNTS[m[2]] = m[3];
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

async function newContext() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|cdn\./, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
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
  return page.$$eval('.metric-card', (cs) => Object.fromEntries(cs.map((c) => [c.querySelector('.metric__label').textContent.trim(), c.querySelector('.metric__value').textContent.trim()])));
}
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
  if (p.contagious) await page.check('[name=is_contagious]');
  if (p.critical) await page.check('[name=is_critical]');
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
    check('empty registration shows field errors', errs.length >= 5, JSON.stringify(errs));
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
    await adm.click('#reg-submit');
    await adm.waitForSelector('.alert--err');
    check('registering a patient with an open admission is blocked', /open admission/.test(await adm.textContent('.alert--err')));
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
    check('contagious and critical: Isolation, ICU and Private only, none preselected', dRooms.every((r) => /^(ISO|ICU|PVT)-/.test(r)) && dRooms.some((r) => /^ISO-/.test(r)) && dRooms.some((r) => /^ICU-/.test(r)) && (await nurse.locator('#room-options input:checked').count()) === 0, dRooms.join(','));
    await pickRoomBed(nurse, 'ICU-S1');
    await nurse.click('#place-submit');
    await nurse.waitForSelector('#room-warn .alert--warn strong');
    const warn = await nurse.textContent('#room-warn');
    check('contagious and critical in ICU asks to confirm with a warning', /review/i.test(warn), warn);
    check('confirm button reads Confirm and place anyway', /Confirm and place anyway/.test(await nurse.textContent('#place-submit')));
    await nurse.click('#place-submit');
    await nurse.waitForSelector('#place-form', { state: 'detached' });
    check('after confirmation the patient is Admitted in ICU-S1', (await patientRows(nurse)).some((r) => /Dina Both/.test(r) && /Admitted/.test(r) && /ICU-S1/.test(r)));

    // child to the adult ward shows a warning
    await openAssign(nurse, 'Kiko Younger');
    await pickRoomBed(nurse, 'MW-1');
    await nurse.click('#place-submit');
    await nurse.waitForSelector('#room-warn .alert--warn strong');
    check('a 8 year old boy in the Male Ward needs confirmation (age warning)', /Boy Kid Ward/.test(await nurse.textContent('#room-warn')) || /age/i.test(await nurse.textContent('#room-warn')));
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
    await adm.click('#reg-submit');
    await adm.waitForSelector('.alert--warn');
    check('duplicate detection: discharged patient re-registered shows the possible duplicate warning', /Possible duplicate/.test(await adm.textContent('.alert--warn')) && /Confirm and register/.test(await adm.textContent('#reg-submit')));
    await adm.click('#reg-submit');
    await adm.waitForSelector('#reg-form', { state: 'detached' });
    const pr2 = await patientRows(adm);
    check('duplicate detection: confirmed readmission keeps one patient row with 2 admissions', pr2.filter((r) => /Ben Tester/.test(r)).length === 1 && cnt(pr2.find((r) => /Ben Tester/.test(r))) === 2 && /Awaiting Placement/.test(pr2.find((r) => /Ben Tester/.test(r))), JSON.stringify(pr2.filter((r) => /Ben/.test(r))));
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
    check(`second tab (Patients) emptied by itself after the reset via ${MODE === 'static' ? 'storage event' : '15 s poll'} (${waited}s)`, ok);
    check('second tab stayed signed in', (await nurseTab.locator('#user-name').count()) === 1);
    await shot(nurseTab, 'two-tab-after-reset');
    await nurseTab.close(); await adminTab.close();
  });

  // lockout last: it locks the admitting account for 30 seconds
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

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\nE2E ${MODE} ${BASE}: ${results.length - failed.length} passed, ${failed.length} failed`);
  const byGroup = {};
  for (const r of results) { byGroup[r.group] = byGroup[r.group] || { p: 0, f: 0 }; byGroup[r.group][r.ok ? 'p' : 'f']++; }
  for (const [g, v] of Object.entries(byGroup)) console.log(`  ${v.f ? 'FAIL' : 'PASS'}  ${g}: ${v.p} passed, ${v.f} failed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
