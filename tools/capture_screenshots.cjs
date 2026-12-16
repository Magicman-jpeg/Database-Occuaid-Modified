'use strict';
/* Captures the numbered screenshots used as figures in the paper.
   Usage (server must already run in a demo environment, for example the PHP backend):
     OCCUAID_ENV=demo OCCUAID_DB=/path/scratch.db php -S 127.0.0.1:8200 php/router.php
     BASE_URL=http://127.0.0.1:8200/ node tools/capture_screenshots.cjs
   Optional: OUT (default paper-screenshots), PLAYWRIGHT_CORE, CHROME.
   Sign-in passwords are read from README.md, as tests/e2e.browser.cjs does.
   Nothing destructive is used (no Reset Demo Data). Use a throwaway database: the script loads
   simulated data, moves one patient and submits one staff registration. */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8200/';
const OUT = process.env.OUT || path.join(ROOT, 'paper-screenshots');
const CORE = process.env.PLAYWRIGHT_CORE || '/inner_container/opt/toolchains/.nvm/versions/node/v22.23.4/lib/node_modules/@playwright/mcp/node_modules/playwright-core';
const CHROME = process.env.CHROME || '/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome';
const { chromium } = require(CORE);

const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const PW = {};
for (const m of readme.matchAll(/\|\s*([^|]+?)\s*\|\s*`(admitting|supervisor|admin)`\s*\|\s*`([^`]+)`\s*\|/g)) PW[m[2]] = m[3];

fs.mkdirSync(OUT, { recursive: true });
let browser;

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // Web fonts and icon CDNs are unreachable in the sandbox. Abort them at once so pages do not wait.
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|cdn\.|cdnjs|unpkg|jsdelivr|fontawesome/, (r) => r.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  return page;
}
async function login(page, user) {
  await page.goto(BASE);
  await page.fill('#login-username', user);
  await page.fill('#login-password', PW[user]);
  await page.click('#login-submit');
  await page.waitForSelector('#user-name');
}
const settle = (page) => page.waitForTimeout(700);
async function go(page, route) {
  await page.click(`a[data-route="${route}"]`);
  await page.waitForFunction((r) => document.querySelector(`a[data-route="${r}"]`).getAttribute('aria-current') === 'page', route);
  await page.waitForFunction(() => !document.querySelector('.table-loading') || /No /.test(document.querySelector('.table-loading').textContent));
  await settle(page);
}
async function clearToasts(page) {
  await page.waitForFunction(() => document.querySelectorAll('.toast').length === 0, null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
}
async function shot(page, name) {
  await clearToasts(page);
  await settle(page);
  await page.screenshot({ path: path.join(OUT, name + '.png') });
  console.log('saved', name);
}
async function closeDialog(page) {
  const c = page.locator('#dialog-root [data-cancel]').first();
  if (await c.count()) await c.click();
  await page.waitForTimeout(300);
}

(async () => {
  browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });

  // 1. Login and staff registration (signed out).
  let page = await newPage();
  await page.goto(BASE);
  await page.waitForSelector('#login-form');
  await shot(page, '01-login');
  await page.click('#staff-reg-open');
  await page.waitForSelector('#staff-reg-form');
  const f = (n, v) => page.fill(`#staff-reg-form [name=${n}]`, v);
  await page.selectOption('#staff-reg-form [name=role]', 'supervisor_nurse');
  await f('employee_id', 'EMP-2026-0101'); await f('full_name', 'Maria Santos Reyes'); await f('email', 'maria.reyes@occuaid-hospital.ph');
  await f('prc_license_no', '1234567'); await f('prc_expiry_date', '2040-01-01');
  await page.selectOption('#staff-reg-form [name=gov_id_type]', 'PhilHealth'); await f('gov_id_number', '123456789012');
  await f('username', 'maria.reyes'); await f('password', 'Capture2025!');
  await shot(page, '02-staff-registration');
  await page.click('#staff-reg-submit');
  await page.waitForSelector('#staff-reg-form', { state: 'detached' });
  await page.context().close();

  // 2. Admitting Staff.
  page = await newPage();
  await login(page, 'admitting');
  await page.click('#load-sample');
  await page.click('#load-submit');
  await page.waitForSelector('#load-submit', { state: 'detached' });
  await page.waitForSelector('.metric-card .metric__value');
  await settle(page);
  await shot(page, '03-home-admitting');
  await go(page, 'capacity');
  await shot(page, '04-capacity');
  await go(page, 'patients');
  await shot(page, '05-patients-admitting');

  await page.click('#reg-btn');
  await page.waitForSelector('#reg-form');
  await page.fill('[name=first_name]', 'Lorna');
  await page.fill('[name=last_name]', 'Dimaculangan');
  await page.fill('[name=birth_date]', '1984-09-12');
  await page.selectOption('[name=sex]', 'Female');
  await page.fill('[name=contact_number]', '09175550142');
  await page.check('#reg-form [name=is_stable]');
  await shot(page, '06-register-patient');
  await closeDialog(page);

  // Duplicate check: reuse the name and birth date of a patient who already exists.
  const known = await page.evaluate(async () => {
    const r = await fetch('api/patients', { credentials: 'same-origin' });
    const j = await r.json();
    const list = Array.isArray(j) ? j : (j.patients || j.items || j.data || []);
    // Only a patient without an open admission can be selected again, so prefer a discharged one.
    const p = list.find((x) => x.birth_date && x.first_name && /DISCHARGED/i.test(x.status || '')) || list.find((x) => x.birth_date && x.first_name) || list[0];
    return p ? { first: p.first_name, last: p.last_name, birth: p.birth_date, sex: p.sex, contact: p.contact_number } : null;
  });
  if (!known) throw new Error('no existing patient found for the duplicate step');
  await page.click('#reg-btn');
  await page.waitForSelector('#reg-form');
  await page.fill('[name=first_name]', known.first);
  await page.fill('[name=last_name]', known.last);
  await page.fill('[name=birth_date]', known.birth);
  await page.selectOption('[name=sex]', known.sex);
  await page.fill('[name=contact_number]', known.contact || '09175550199');
  await page.check('#reg-form [name=is_stable]');
  await page.click('#reg-submit');
  await page.waitForSelector('#dup-step:not([hidden])');
  await shot(page, '07-duplicate-found');
  await page.locator('.dup-choices label', { hasText: 'Select an Existing Patient' }).click();
  await page.waitForSelector('#dup-list:not([hidden])');
  await page.locator('#dup-list').scrollIntoViewIfNeeded();
  await shot(page, '08-duplicate-select-existing');
  await closeDialog(page);
  await page.context().close();

  // 3. Supervisor Nurse.
  page = await newPage();
  await login(page, 'supervisor');
  await shot(page, '09-home-nurse');
  await go(page, 'patients');
  await shot(page, '10-patients-nurse');
  await page.locator('#pt-body tr', { hasText: 'Awaiting' }).first().locator('button[data-act="assign"]').click();
  await page.waitForSelector('#room-options label.option');
  await shot(page, '11-assign-room');
  await page.locator('#room-options label.option').first().locator('input').check();
  await page.waitForFunction(() => document.querySelectorAll('#bed-select option').length > 1);
  await page.selectOption('#bed-select', await page.$eval('#bed-select option:nth-child(2)', (o) => o.value));
  await page.waitForTimeout(500);
  await shot(page, '12-assign-bed');
  await closeDialog(page);
  await page.locator('#pt-body tr', { hasText: 'Admitted' }).first().locator('button[data-act="move"]').click();
  await page.waitForSelector('#place-form');
  await page.waitForTimeout(800);
  await shot(page, '13-move-patient');
  await closeDialog(page);
  await go(page, 'admissions');
  await shot(page, '14-admissions');
  // Prefer a patient who was moved, so the history shows an old placement kept next to the new one.
  const moved = page.locator('#ad-body tr', { hasText: 'Moved' }).locator('button[data-act="history"]');
  await ((await moved.count()) ? moved : page.locator('#ad-body button[data-act="history"]')).first().click();
  await page.waitForSelector('#hist, .history, #hx table, #hx .history-item', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(800);
  await shot(page, '15-view-history');
  await closeDialog(page);
  await go(page, 'audit');
  await shot(page, '16-audit-log');
  await page.context().close();

  // 4. Administrative Officer.
  page = await newPage();
  await login(page, 'admin');
  await shot(page, '17-home-admin');
  await go(page, 'rooms');
  await shot(page, '18-room-management');
  await page.click('#add-room');
  await page.waitForSelector('#room-form');
  await shot(page, '19-add-room');
  await closeDialog(page);
  await go(page, 'staff');
  await shot(page, '20-staff-accounts');
  await page.context().close();

  await browser.close();
})().catch(async (e) => { console.error(e); if (browser) await browser.close(); process.exit(1); });
