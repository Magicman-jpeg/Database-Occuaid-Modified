// Offline tests for tools/generate_mascot_poses.mjs and tools/chroma_key.mjs. fetch is mocked: no network, no API key needed.
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { check, finish } from './helpers.mjs';
import { parseArgs, buildRequest, generateImage, listModels, imageModels, redact, planJobs, saveRaw, allRows, buildPrompt, extractImage, main, POSES, DEFAULT_MODEL, resolveUserPath, resolveBrowser, modelNotFoundHint } from '../tools/generate_mascot_poses.mjs';
import { chromaKey } from '../tools/chroma_key.mjs';

const KEY = 'TESTKEY-abcdefghijklmnopqrstuvwxyz0123456789';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from('fake png bytes')]);
const tmp = () => mkdtempSync(path.join(tmpdir(), 'gen-poses-'));
const okBody = (buf = PNG) => ({ candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: buf.toString('base64') } }] } }] });
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
const mockFetch = (...answers) => { const calls = []; const f = async (url, init) => { calls.push({ url, init }); const a = answers[Math.min(calls.length - 1, answers.length - 1)]; if (a instanceof Error) throw a; return a; }; f.calls = calls; return f; };
const noSleep = async () => {};
const logs = () => { const l = []; const fn = (s) => l.push(String(s)); fn.lines = l; return fn; };
const BROWSER_OK = () => ({ chrome: 'chrome', pw: 'pw', errors: [] });
// A real PNG: a flat #00FF00 background with a red figure, like what the image model is asked for.
const syntheticGreenPng = (W = 16, H = 16) => {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3, fig = x > 4 && x < 11 && y > 3 && y < 13; raw[o] = fig ? 200 : 0; raw[o + 1] = fig ? 40 : 255; raw[o + 2] = fig ? 40 : 0; }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const REFS = [{ mime: 'image/png', data: PNG.toString('base64') }];

// ---- args
const a = parseArgs(['--only', 'aida_', '--dry-run', '--force', '--out', '/x', '--contact', 'c.png', '--verify', '--model', 'm']);
check('args parse flags', a.dryRun && a.force && a.verify && a.out === '/x' && a.contact === 'c.png' && a.model === 'm' && a.only.test('aida_nap'));
check('args: --limit parses a positive integer, default null', parseArgs(['--limit', '2']).limit === 2 && parseArgs([]).limit === null);
check('args: --limit rejects 0, text and a missing value', ['0', 'x', '-1', '1.5'].every((v) => { try { parseArgs(['--limit', v]); return false; } catch (e) { return /--limit/.test(e.message); } }) && (() => { try { parseArgs(['--limit']); return false; } catch { return true; } })());
check('args: --contact keeps a Windows path as one value', parseArgs(['--contact', 'C:\\Users\\me\\My Poses\\poses.png']).contact === 'C:\\Users\\me\\My Poses\\poses.png');
check('unknown flag throws', (() => { try { parseArgs(['--nope']); return false; } catch { return true; } })());
check('missing value throws', (() => { try { parseArgs(['--out']); return false; } catch { return true; } })());
check('bad regex throws', (() => { try { parseArgs(['--only', '(']); return false; } catch { return true; } })());

// ---- pose table
const rows = allRows();
check('table: 4 characters, 6 poses each', rows.length === 24 && new Set(rows.map((r) => r.char)).size === 4);
check('table: keys follow registry naming', ['aida_walk_1', 'aida_walk_2', 'aida_nap', 'aida_dangle', 'aida_pat', 'aida_peek', 'pip_walk_1'].every((k) => rows.some((r) => r.key === k)));
check('table: no key collides with an existing registry key', (() => { const reg = JSON.parse(readFileSync(new URL('../docs/assets/mascots/mascotRegistry.json', import.meta.url), 'utf8')).mascots; return rows.every((r) => !(r.key in reg)); })());
const pr = buildPrompt('doe', 'walk_1');
check('prompt: chroma, on-model, single character, no text/shadow', /#00FF00/.test(pr) && /on-model/.test(pr) && /Exactly one character/.test(pr) && /no text/i.test(pr) && /no drop shadow/.test(pr) && /facing right/.test(pr));
check('prompt: peek is cropped, others full body', /cropped/.test(buildPrompt('pip', 'peek')) && /full body/.test(buildPrompt('pip', 'nap')));
check('prompts have no em dash', rows.every((r) => !/\u2014/.test(r.prompt)));
check('every pose has a direction or view', Object.values(POSES).every((p) => p.facing));

// ---- request
const req = buildRequest({ model: 'gemini-2.5-flash-image', apiKey: KEY, prompt: 'P', refs: REFS });
const body = JSON.parse(req.init.body);
check('request: POST generateContent URL', req.init.method === 'POST' && req.url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent');
check('request: key only in x-goog-api-key header', req.init.headers['x-goog-api-key'] === KEY && !req.url.includes(KEY) && !req.init.body.includes(KEY) && !/key=/.test(req.url));
check('request: inline_data then prompt text', body.contents[0].parts[0].inline_data.mime_type === 'image/png' && body.contents[0].parts[0].inline_data.data === REFS[0].data && body.contents[0].parts.at(-1).text === 'P');
check('request: responseModalities IMAGE and TEXT', JSON.stringify(body.generationConfig.responseModalities) === '["IMAGE","TEXT"]');

// ---- responses
check('extractImage decodes inlineData', extractImage(okBody()).buffer.equals(PNG));
check('extractImage accepts snake_case', extractImage({ candidates: [{ content: { parts: [{ inline_data: { mime_type: 'image/png', data: PNG.toString('base64') } }] } }] }).mime === 'image/png');
check('extractImage without image names the reason', (() => { try { extractImage({ candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text: 'no' }] } }] }); return false; } catch (e) { return /SAFETY/.test(e.message); } })());

// ---- retry and stop
{
  const f = mockFetch(resp(429, { error: { message: 'slow down' } }), resp(503, { error: { message: 'busy' } }), resp(200, okBody()));
  const waits = []; const lg = logs();
  const img = await generateImage({ fetchImpl: f, apiKey: KEY, model: 'm', prompt: 'P', refs: REFS, sleep: async (ms) => { waits.push(ms); }, baseDelayMs: 100, log: lg });
  check('429 then 503 then 200: 3 calls, image returned', f.calls.length === 3 && img.buffer.equals(PNG));
  check('backoff is exponential', waits.join() === '100,200');
}
{
  const f = mockFetch(resp(429, { error: { message: 'quota' } }));
  let err; try { await generateImage({ fetchImpl: f, apiKey: KEY, model: 'm', prompt: 'P', refs: REFS, sleep: noSleep }); } catch (e) { err = e; }
  check('persistent 429: 1 try + 3 retries, then error', f.calls.length === 4 && err && err.status === 429);
}
for (const status of [400, 401, 403]) {
  const f = mockFetch(resp(status, { error: { message: `denied for ${KEY}` } }));
  let err; try { await generateImage({ fetchImpl: f, apiKey: KEY, model: 'm', prompt: 'P', refs: REFS, sleep: noSleep }); } catch (e) { err = e; }
  check(`${status}: no retry, status and message kept`, f.calls.length === 1 && err && err.status === status && /denied/.test(err.message));
  check(`${status}: key redacted in the error`, !err.message.includes(KEY) && /redacted/.test(err.message));
}
{
  const e = new TypeError('fetch failed'); e.cause = new Error(`CONNECT tunnel failed, response 403 for ?key=${KEY}`);
  let err; try { await generateImage({ fetchImpl: mockFetch(e), apiKey: KEY, model: 'm', prompt: 'P', refs: REFS, sleep: noSleep }); } catch (x) { err = x; }
  check('network error: clear message, no key, no retry loop', err && /network error/.test(err.message) && !err.message.includes(KEY));
}
check('redact: key, AIza and key= forms', !redact(`a ${KEY} b AIza${'x'.repeat(30)} c ?key=zzz`, KEY).match(/TESTKEY|AIza|zzz/));

// ---- models
{
  const f = mockFetch(resp(200, { models: [{ name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] }, { name: 'models/imagen-4', supportedGenerationMethods: ['predict'] }] }));
  const models = await listModels({ fetchImpl: f, apiKey: KEY });
  const names = imageModels(models);
  check('list-models: GET with header key, no key in URL', f.calls[0].init.method === 'GET' && f.calls[0].init.headers['x-goog-api-key'] === KEY && !f.calls[0].url.includes(KEY));
  check('image models: name has image and generateContent', names.join() === 'gemini-2.5-flash-image');
  check('default model is gemini-3.1-flash-image', DEFAULT_MODEL === 'gemini-3.1-flash-image');
}

// ---- planning, no-overwrite, rejects
{
  const dir = tmp();
  const base = planJobs({ only: null, outDir: dir, force: false });
  check('plan: default set is aida, doe, mii, pip (24)', base.jobs.length === 24);
  check('plan: references resolved to existing files', base.jobs.every((j) => j.refFiles.length >= 1 && j.refFiles.every(existsSync)));
  writeFileSync(path.join(dir, 'aida_nap.png'), 'old');
  writeFileSync(path.join(dir, 'rejects.txt'), '# off model\ndoe_peek  # ears wrong\n');
  const p2 = planJobs({ only: /^(aida_nap|doe_peek|doe_nap)$/, outDir: dir, force: false });
  check('plan: existing raw skipped without --force', p2.skipped.some((s) => s.key === 'aida_nap' && /exists/.test(s.reason)) && !p2.jobs.some((j) => j.key === 'aida_nap'));
  check('plan: rejects.txt skips a pose', p2.skipped.some((s) => s.key === 'doe_peek' && /rejects/.test(s.reason)) && p2.jobs.map((j) => j.key).join() === 'doe_nap');
  check('plan: --force re-plans an existing raw', planJobs({ only: /^aida_nap$/, outDir: dir, force: true }).jobs.length === 1);
  check('plan: missing reference is skipped with a message', (() => { const r = planJobs({ only: /^aida_nap$/, outDir: tmp(), force: false, refDirs: [tmp()] }); return r.jobs.length === 0 && /no reference image/.test(r.skipped[0].reason); })());
  const f1 = saveRaw({ outDir: dir, key: 'pip_nap', image: { mime: 'image/png', buffer: PNG }, model: 'm', prompt: 'P', refNames: ['r.png'], force: false });
  const meta = JSON.parse(readFileSync(path.join(dir, 'pip_nap.json'), 'utf8'));
  check('saveRaw writes image and sidecar (model, date)', readFileSync(f1).equals(PNG) && meta.model === 'm' && /^\d{4}-\d\d-\d\d$/.test(meta.date) && meta.file === 'pip_nap.png');
  check('saveRaw never overwrites without force', (() => { try { saveRaw({ outDir: dir, key: 'pip_nap', image: { mime: 'image/png', buffer: Buffer.from('x') }, model: 'm', prompt: 'P', refNames: [], force: false }); return false; } catch { return readFileSync(f1).equals(PNG); } })());
  rmSync(dir, { recursive: true });
}

// ---- main: dry run, key handling, full run with mocks
{
  const dir = tmp(), lg = logs(), f = mockFetch(resp(200, okBody()));
  const code = await main(['--dry-run', '--only', '^pip_nap$', '--out', dir], { GEMINI_API_KEY: KEY }, { fetch: f, log: lg });
  const text = lg.lines.join('\n');
  check('dry-run: exit 0, no fetch, no files, no key printed', code === 0 && f.calls.length === 0 && readdirSync(dir).length === 0 && !text.includes(KEY) && /pip_nap/.test(text) && /#00FF00/.test(text));
  const lg2 = logs(), code2 = await main(['--dry-run', '--only', '^pip_nap$', '--out', dir], {}, { fetch: f, log: lg2 });
  check('dry-run needs no key', code2 === 0);
  const lg3 = logs(), code3 = await main(['--only', '^pip_nap$', '--out', dir], {}, { fetch: f, log: lg3 });
  check('real run without GEMINI_API_KEY stops, no fetch', code3 === 2 && f.calls.length === 0 && /GEMINI_API_KEY/.test(lg3.lines.join('')));

  const lg4 = logs(), builds = [];
  const f4 = mockFetch(resp(200, okBody()));
  const code4 = await main(['--only', '^pip_(nap|peek)$', '--model', 'mm', '--out', dir, '--contact', path.join(dir, 'sheets', 'c.png'), '--verify'], { GEMINI_API_KEY: KEY }, { fetch: f4, log: lg4, sleep: noSleep, runBuild: (args, env) => { builds.push({ args, env }); writeFileSync(args[args.indexOf('--contact') + 1], 'sheet'); return 0; }, resolveBrowser: BROWSER_OK });
  check('run: two calls, two raw files and sidecars', code4 === 0 && f4.calls.length === 2 && existsSync(path.join(dir, 'pip_nap.png')) && existsSync(path.join(dir, 'pip_peek.json')));
  check('run: key only in header on every call', f4.calls.every((c) => c.init.headers['x-goog-api-key'] === KEY && !c.url.includes(KEY) && !c.init.body.includes(KEY)));
  check('run: sprite step gets --only, contact, verify and GEN_DIR', builds.length === 1 && builds[0].args.includes('--contact') && builds[0].args[builds[0].args.indexOf('--contact') + 1] === path.join(dir, 'sheets', 'c.png') && builds[0].args.includes('--verify') && builds[0].args.includes('^(pip_nap|pip_peek)$') && builds[0].env.GEN_DIR === dir);
  check('run: follow-up commands and pets.js guidance printed', /build_mascot_stickers/.test(lg4.lines.join('')) && /check_mascots/.test(lg4.lines.join('')) && /MASCOT_ART_VERSION/.test(lg4.lines.join('')) && /walkKey/.test(lg4.lines.join('')));
  check('run: output never contains the key', !lg4.lines.join('\n').includes(KEY));
  const f5 = mockFetch(resp(200, okBody())), lg5 = logs();
  const code5 = await main(['--only', '^pip_nap$', '--out', dir, '--no-process'], { GEMINI_API_KEY: KEY }, { fetch: f5, log: lg5, sleep: noSleep });
  check('rerun skips existing raw without --force: no API call', code5 === 0 && f5.calls.length === 0 && readFileSync(path.join(dir, 'pip_nap.png')).equals(PNG));
  const f6 = mockFetch(resp(403, { error: { message: `API key ${KEY} not allowed` } })), lg6 = logs();
  const code6 = await main(['--only', '^aida_(nap|peek)$', '--model', 'mm', '--out', dir, '--no-process'], { GEMINI_API_KEY: KEY }, { fetch: f6, log: lg6, sleep: noSleep });
  check('403: stops after the first call, message has status, key redacted', code6 === 1 && f6.calls.length === 1 && /HTTP 403/.test(lg6.lines.join('')) && !lg6.lines.join('').includes(KEY));
  const lg7 = logs(), builds7 = [];
  const code7 = await main(['--process-only', '--only', '^pip_nap$', '--out', dir], {}, { fetch: f6, log: lg7, runBuild: (args) => { builds7.push(args); return 0; }, resolveBrowser: BROWSER_OK });
  check('process-only: no key, no API call, runs the sprite step', code7 === 0 && builds7.length === 1 && f6.calls.length === 1);
  rmSync(dir, { recursive: true });
}

// ---- default model, --limit, --contact end to end, Windows paths, 404 hint, browser check
{
  const refDirsOk = planJobs({ only: /^pip_nap$/, outDir: tmp(), force: false }).jobs.length === 1; // reference art is in the repo
  check('refs for the end-to-end runs exist', refDirsOk);
  const png = syntheticGreenPng();
  const answer = () => resp(200, okBody(png));

  // default model, no --model and no env
  const dir0 = tmp(), f0 = mockFetch(answer()), lg0 = logs();
  await main(['--only', '^pip_nap$', '--out', dir0, '--no-process'], { GEMINI_API_KEY: KEY }, { fetch: f0, log: lg0, sleep: noSleep });
  check('default model: URL uses gemini-3.1-flash-image, no list-models call', f0.calls.length === 1 && f0.calls[0].url.endsWith('/models/gemini-3.1-flash-image:generateContent'));
  check('default model: sidecar records it', JSON.parse(readFileSync(path.join(dir0, 'pip_nap.json'), 'utf8')).model === 'gemini-3.1-flash-image');
  const dir0b = tmp(), f0b = mockFetch(answer());
  await main(['--only', '^pip_nap$', '--out', dir0b, '--no-process'], { GEMINI_API_KEY: KEY, GEMINI_IMAGE_MODEL: 'from-env' }, { fetch: f0b, log: logs(), sleep: noSleep });
  check('model override: GEMINI_IMAGE_MODEL', f0b.calls[0].url.includes('/models/from-env:'));
  const dir0c = tmp(), f0c = mockFetch(answer());
  await main(['--only', '^pip_nap$', '--out', dir0c, '--no-process', '--model', 'from-flag'], { GEMINI_API_KEY: KEY, GEMINI_IMAGE_MODEL: 'from-env' }, { fetch: f0c, log: logs(), sleep: noSleep });
  check('model override: --model beats the env var', f0c.calls[0].url.includes('/models/from-flag:'));
  const lgd = logs();
  await main(['--dry-run', '--only', '^pip_nap$', '--out', tmp()], {}, { log: lgd });
  check('dry-run shows the default model', /model gemini-3\.1-flash-image/.test(lgd.lines.join('\n')) && /gemini-3\.1-flash-image:generateContent/.test(lgd.lines.join('\n')));
  const lgl = logs();
  await main(['--list-models'], { GEMINI_API_KEY: KEY }, { fetch: mockFetch(resp(200, { models: [{ name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] }] })), log: lgl });
  check('list-models marks the default', /gemini-3\.1-flash-image {3}<- default/.test(lgl.lines.join('\n')));

  // --limit
  const dir1 = tmp(), f1 = mockFetch(answer()), lg1 = logs();
  const code1 = await main(['--only', '^aida_', '--limit', '2', '--out', dir1, '--no-process'], { GEMINI_API_KEY: KEY }, { fetch: f1, log: lg1, sleep: noSleep });
  check('--limit 2: exactly 2 requests and 2 raw files', code1 === 0 && f1.calls.length === 2 && readdirSync(dir1).filter((n) => n.endsWith('.png')).length === 2);
  check('--limit: summary says 2 generated and 4 not selected', /2 generated, 0 skipped, 0 failed/.test(lg1.lines.join('\n')) && /4 more not selected/.test(lg1.lines.join('\n')));
  const f1b = mockFetch(answer());
  await main(['--only', '^aida_', '--limit', '2', '--out', dir1, '--no-process'], { GEMINI_API_KEY: KEY }, { fetch: f1b, log: logs(), sleep: noSleep });
  check('--limit counts only poses that still need generating (existing raws are skipped first)', f1b.calls.length === 2 && readdirSync(dir1).filter((n) => n.endsWith('.png')).length === 4);
  const lg1d = logs();
  await main(['--dry-run', '--limit', '3', '--out', tmp()], {}, { log: lg1d });
  check('dry-run honours --limit', /dry run: 3 request/.test(lg1d.lines.join('\n')));

  // --contact end to end: generate, sprite step, sheet at exactly the path, parent folders created
  const dir2 = tmp(), sheet = path.join(tmp(), 'new', 'nested', 'poses.png'), builds2 = [];
  const f2 = mockFetch(answer()), lg2 = logs();
  const runBuild = (args, env) => { builds2.push({ args, env }); const c = args[args.indexOf('--contact') + 1]; writeFileSync(c, 'PNGSHEET'); return 0; };
  const code2 = await main(['--only', '^(pip|doe)_nap$', '--contact', sheet, '--out', dir2], { GEMINI_API_KEY: KEY }, { fetch: f2, log: lg2, sleep: noSleep, runBuild, resolveBrowser: () => ({ chrome: 'CHROME_X', pw: 'PW_X', errors: [] }) });
  const t2 = lg2.lines.join('\n');
  check('--contact: one command generates, builds sprites and saves the sheet', code2 === 0 && f2.calls.length === 2 && builds2.length === 1 && existsSync(sheet) && readFileSync(sheet, 'utf8') === 'PNGSHEET');
  check('--contact: sheet is exactly the requested path, nested folders created', builds2[0].args[builds2[0].args.indexOf('--contact') + 1] === sheet);
  check('--contact: sprite step covers both generated poses, env carries browser paths', builds2[0].args.includes('^(doe_nap|pip_nap)$') && builds2[0].env.CHROME === 'CHROME_X' && builds2[0].env.PLAYWRIGHT_CORE === 'PW_X' && builds2[0].env.GEN_DIR === dir2);
  check('--contact: prints path and counts', t2.includes(`contact sheet: ${sheet}`) && /poses: 2 generated, 0 skipped, 0 failed/.test(t2) && !t2.includes(KEY));
  check('--contact: the saved raw file is the model image', readFileSync(path.join(dir2, 'pip_nap.png')).equals(png));
  // sheet from raws that already exist (no API call, nothing newly generated)
  const f2b = mockFetch(answer()), lg2b = logs(), sheetB = path.join(tmp(), 'again.png');
  const code2b = await main(['--only', '^(pip|doe)_nap$', '--contact', sheetB, '--out', dir2], { GEMINI_API_KEY: KEY }, { fetch: f2b, log: lg2b, sleep: noSleep, runBuild, resolveBrowser: BROWSER_OK });
  check('--contact with raws already present: no API call, sheet still built, 2 skipped', code2b === 0 && f2b.calls.length === 0 && existsSync(sheetB) && /poses: 0 generated, 2 skipped, 0 failed/.test(lg2b.lines.join('\n')));
  // --contact with nothing to show
  const code2c = await main(['--only', '^pip_nap$', '--contact', path.join(tmp(), 'x.png'), '--out', tmp(), '--process-only'], {}, { log: logs(), runBuild, resolveBrowser: BROWSER_OK });
  check('--contact with no raw images exits non-zero', code2c === 1);
  check('--contact with --no-process is refused', await main(['--contact', 'x.png', '--no-process'], { GEMINI_API_KEY: KEY }, { log: logs(), fetch: f2b }) === 2);
  const codeFail = await main(['--only', '^pip_nap$', '--contact', path.join(tmp(), 'y.png'), '--out', tmp()], { GEMINI_API_KEY: KEY }, { fetch: mockFetch(answer()), log: logs(), sleep: noSleep, runBuild: () => 0, resolveBrowser: BROWSER_OK });
  check('sprite step that writes no sheet is an error', codeFail === 1);
  const codeBuildFail = await main(['--only', '^pip_nap$', '--contact', path.join(tmp(), 'z.png'), '--out', tmp()], { GEMINI_API_KEY: KEY }, { fetch: mockFetch(answer()), log: logs(), sleep: noSleep, runBuild: () => 3, resolveBrowser: BROWSER_OK });
  check('sprite step failure exits non-zero', codeBuildFail === 1);

  // every pose failed (no image in the response) -> non-zero, counts printed, sprite step not run
  const dir3 = tmp(), lg3 = logs(), builds3 = [];
  const noImage = resp(200, { candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text: 'no' }] } }] });
  const code3 = await main(['--only', '^pip_(nap|peek)$', '--contact', path.join(tmp(), 'q.png'), '--out', dir3], { GEMINI_API_KEY: KEY }, { fetch: mockFetch(noImage), log: lg3, sleep: noSleep, runBuild: (a) => { builds3.push(a); return 0; }, resolveBrowser: BROWSER_OK });
  check('all poses failed: exit 1, 0 generated / 2 failed, no sprite step', code3 === 1 && builds3.length === 0 && /poses: 0 generated, 0 skipped, 2 failed/.test(lg3.lines.join('\n')));
  // one of two failed -> still exit 0 and counts show it
  const dir4 = tmp(), lg4b = logs();
  const code4b = await main(['--only', '^pip_(nap|peek)$', '--contact', path.join(tmp(), 'r.png'), '--out', dir4], { GEMINI_API_KEY: KEY }, { fetch: mockFetch(answer(), noImage), log: lg4b, sleep: noSleep, runBuild, resolveBrowser: BROWSER_OK });
  check('partial failure: exit 0, 1 generated and 1 failed', code4b === 0 && /poses: 1 generated, 0 skipped, 1 failed/.test(lg4b.lines.join('\n')));

  // 404 -> hint
  const lg404 = logs(), f404 = mockFetch(resp(404, { error: { message: 'models/gemini-3.1-flash-image is not found for API version v1beta' } }));
  const code404 = await main(['--only', '^pip_(nap|peek)$', '--out', tmp(), '--no-process'], { GEMINI_API_KEY: KEY }, { fetch: f404, log: lg404, sleep: noSleep });
  const t404 = lg404.lines.join('\n');
  check('404: stops after one call, exit 1', code404 === 1 && f404.calls.length === 1);
  check('404: hint names the model, --list-models and --model', /gemini-3\.1-flash-image/.test(t404) && /--list-models/.test(t404) && /--model <name>/.test(t404) && /GEMINI_IMAGE_MODEL/.test(t404) && /HTTP 404/.test(t404));
  check('404 hint helper does not contain the key', !modelNotFoundHint('m').includes(KEY));

  // Windows paths: resolution is by node:path, never by splitting on '/'
  const W = path.win32;
  check('windows: absolute drive path is kept', resolveUserPath('C:\\Users\\me\\poses.png', W) === 'C:\\Users\\me\\poses.png');
  check('windows: forward-slash drive path is normalised', resolveUserPath('C:/Users/me/poses.png', W) === 'C:\\Users\\me\\poses.png');
  check('windows: UNC path is kept', resolveUserPath('\\\\server\\share\\poses.png', W) === '\\\\server\\share\\poses.png');
  check('windows: dirname of the contact path is its folder', W.dirname(resolveUserPath('C:\\Users\\me\\out\\poses.png', W)) === 'C:\\Users\\me\\out');
  check('relative path resolves against the cwd', resolveUserPath(path.join('out', 'p.png')) === path.resolve('out', 'p.png'));
  const noPosix = readFileSync(new URL('../tools/generate_mascot_poses.mjs', import.meta.url), 'utf8');
  check('script has no POSIX-only defaults (/tmp, shell spawn, file:// string concat)', !/['"`]\/tmp\b/.test(noPosix.replace(/\/\/.*$/gm, '')) && !/shell:\s*true|execSync\(|exec\(/.test(noPosix) && !/'file:\/\/'\s*\+/.test(noPosix + readFileSync(new URL('../tools/build_mascot_art.mjs', import.meta.url), 'utf8')));

  // browser / playwright detection
  const none = () => false;
  const r1 = resolveBrowser({}, { exists: none, platform: 'win32', resolveModule: () => null });
  check('browser: nothing found -> two actionable errors', r1.errors.length === 2 && r1.chrome === null && r1.pw === null);
  const r2 = resolveBrowser({ ProgramFiles: 'C:\\Program Files' }, { exists: (p) => p === 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', platform: 'win32', resolveModule: () => 'C:\\repo\\node_modules\\playwright-core' });
  check('browser: Windows Chrome in Program Files and playwright-core are auto-detected', r2.errors.length === 0 && r2.chrome === 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' && r2.pw === 'C:\\repo\\node_modules\\playwright-core');
  const r3 = resolveBrowser({ ProgramFiles: 'C:\\Program Files' }, { exists: (p) => /msedge\.exe$/.test(p), platform: 'win32', resolveModule: () => 'pw' });
  check('browser: falls back to Edge on Windows', /msedge\.exe$/.test(r3.chrome));
  const r4 = resolveBrowser({ CHROME: 'D:\\nope\\chrome.exe', PLAYWRIGHT_CORE: 'D:\\nope\\pw' }, { exists: none, platform: 'win32', resolveModule: () => 'would-be-ignored' });
  check('browser: env values that do not exist are reported, not silently replaced', r4.errors.length === 2 && /D:\\nope\\chrome\.exe/.test(r4.errors[0]) && /D:\\nope\\pw/.test(r4.errors[1]));
  const r5 = resolveBrowser({ CHROME: 'D:\\my\\chrome.exe', PLAYWRIGHT_CORE: 'D:\\my\\pw' }, { exists: () => true, platform: 'win32' });
  check('browser: explicit CHROME and PLAYWRIGHT_CORE win', r5.chrome === 'D:\\my\\chrome.exe' && r5.pw === 'D:\\my\\pw' && r5.errors.length === 0);
  // missing browser: clear message, no API call, no stack trace
  const lgb = logs(), fb = mockFetch(answer());
  const codeb = await main(['--only', '^pip_nap$', '--contact', 'x.png', '--out', tmp()], { GEMINI_API_KEY: KEY }, { fetch: fb, log: lgb, sleep: noSleep, resolveBrowser: () => ({ chrome: null, pw: null, errors: ['headless Chromium was not found', 'playwright-core was not found'] }) });
  const tb = lgb.lines.join('\n');
  check('missing Chromium: exit 2 before any API call, PowerShell fix shown, no stack', codeb === 2 && fb.calls.length === 0 && /\$env:CHROME/.test(tb) && /\$env:PLAYWRIGHT_CORE/.test(tb) && /npm install playwright-core/.test(tb) && !/\n\s+at /.test(tb));
  const lgk = logs();
  await main(['--only', '^pip_nap$', '--out', tmp()], {}, { fetch: fb, log: lgk });
  check('missing key message has PowerShell and bash syntax', /\$env:GEMINI_API_KEY = "\.\.\."/.test(lgk.lines.join('\n')) && /export GEMINI_API_KEY/.test(lgk.lines.join('\n')));
}

// ---- chroma key on a synthetic image
{
  const W = 24, H = 24, d = new Uint8ClampedArray(W * H * 4);
  const set = (x, y, r, g, b, al = 255) => { const i = (y * W + x) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = al; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, 0, 255, 0);
  for (let y = 6; y < 18; y++) for (let x = 6; x < 18; x++) set(x, y, 200, 40, 40); // red figure
  for (let y = 10; y < 14; y++) for (let x = 10; x < 14; x++) set(x, y, 0, 255, 0); // enclosed pure-green hole
  set(5, 12, 100, 147, 20); // anti-aliased edge: roughly half red-ish figure, half green
  set(9, 15, 30, 120, 30); // legit dark green inside the figure, not edge
  for (let y = 6; y < 18; y++) set(17, y, 150, 200, 60); // spilled right edge
  const r = chromaKey(d, W, H);
  const px = (x, y) => { const i = (y * W + x) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  check('chroma: corner background removed', px(0, 0)[3] === 0 && px(23, 23)[3] === 0);
  check('chroma: figure interior untouched', px(8, 8).join() === '200,40,40,255');
  check('chroma: enclosed pure-green hole removed', px(11, 11)[3] === 0);
  check('chroma: legit dark green inside the figure kept', px(9, 15)[3] === 255 && px(9, 15)[1] === 120);
  const e = px(5, 12);
  check('chroma: edge pixel is feathered (partial alpha)', e[3] > 0 && e[3] < 255);
  let fringe = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = px(x, y); if (p[3] > 0 && p[1] > Math.max(p[0], p[2]) + 10 && !(x === 9 && y === 15)) fringe++; }
  check('chroma: no green fringe left on kept edge pixels (green <= max(red, blue) + 10)', fringe === 0, `fringe ${fringe}`);
  check('chroma: reports removed count', r.removed > 400 && r.edge > 0);
}
finish();
