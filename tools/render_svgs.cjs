'use strict';
/* Renders every docs/paper/figures/*.svg to a PNG of the same name at 2x scale, with headless Chromium.
   Usage: node tools/render_svgs.cjs   (optional: PLAYWRIGHT_CORE, CHROME) */
const fs = require('fs');
const path = require('path');
const CORE = process.env.PLAYWRIGHT_CORE || '/inner_container/opt/toolchains/.nvm/versions/node/v22.23.4/lib/node_modules/@playwright/mcp/node_modules/playwright-core';
const CHROME = process.env.CHROME || '/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome';
const { chromium } = require(CORE);
const DIR = path.join(__dirname, '..', 'docs', 'paper', 'figures');

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith('.svg')).sort()) {
    const svg = fs.readFileSync(path.join(DIR, f), 'utf8');
    const m = svg.match(/<svg[^>]* width="(\d+)" height="(\d+)"/);
    const ctx = await browser.newContext({ viewport: { width: +m[1], height: +m[2] }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.setContent('<html><body style="margin:0">' + svg + '</body></html>');
    await page.screenshot({ path: path.join(DIR, f.replace(/\.svg$/, '.png')), clip: { x: 0, y: 0, width: +m[1], height: +m[2] } });
    console.log('rendered', f);
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
