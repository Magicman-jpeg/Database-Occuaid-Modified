// Offline tests for tools/generate_mascot_poses.mjs and tools/chroma_key.mjs. fetch is mocked: no network, no API key needed.
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { check, finish } from './helpers.mjs';
import { parseArgs, buildRequest, generateImage, listModels, imageModels, pickModel, redact, planJobs, saveRaw, allRows, buildPrompt, extractImage, main, POSES } from '../tools/generate_mascot_poses.mjs';
import { chromaKey } from '../tools/chroma_key.mjs';

const KEY = 'TESTKEY-abcdefghijklmnopqrstuvwxyz0123456789';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from('fake png bytes')]);
const tmp = () => mkdtempSync(path.join(tmpdir(), 'gen-poses-'));
const okBody = (buf = PNG) => ({ candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: buf.toString('base64') } }] } }] });
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
const mockFetch = (...answers) => { const calls = []; const f = async (url, init) => { calls.push({ url, init }); const a = answers[Math.min(calls.length - 1, answers.length - 1)]; if (a instanceof Error) throw a; return a; }; f.calls = calls; return f; };
const noSleep = async () => {};
const logs = () => { const l = []; const fn = (s) => l.push(String(s)); fn.lines = l; return fn; };
const REFS = [{ mime: 'image/png', data: PNG.toString('base64') }];

// ---- args
const a = parseArgs(['--only', 'aida_', '--dry-run', '--force', '--out', '/x', '--contact', 'c.png', '--verify', '--model', 'm']);
check('args parse flags', a.dryRun && a.force && a.verify && a.out === '/x' && a.contact === 'c.png' && a.model === 'm' && a.only.test('aida_nap'));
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
  check('pickModel prefers gemini-2.5-flash-image', pickModel(['gemini-3-pro-image-preview', 'gemini-2.5-flash-image']) === 'gemini-2.5-flash-image' && pickModel([]) === null);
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
  const code4 = await main(['--only', '^pip_(nap|peek)$', '--model', 'mm', '--out', dir, '--contact', '/tmp/c.png', '--verify'], { GEMINI_API_KEY: KEY }, { fetch: f4, log: lg4, sleep: noSleep, runBuild: (args, env) => { builds.push({ args, env }); return 0; } });
  check('run: two calls, two raw files and sidecars', code4 === 0 && f4.calls.length === 2 && existsSync(path.join(dir, 'pip_nap.png')) && existsSync(path.join(dir, 'pip_peek.json')));
  check('run: key only in header on every call', f4.calls.every((c) => c.init.headers['x-goog-api-key'] === KEY && !c.url.includes(KEY) && !c.init.body.includes(KEY)));
  check('run: sprite step gets --only, contact, verify and GEN_DIR', builds.length === 1 && builds[0].args.includes('--contact') && builds[0].args.includes('--verify') && builds[0].args.includes('^(pip_nap|pip_peek)$') && builds[0].env.GEN_DIR === dir);
  check('run: follow-up commands and pets.js guidance printed', /build_mascot_stickers/.test(lg4.lines.join('')) && /check_mascots/.test(lg4.lines.join('')) && /MASCOT_ART_VERSION/.test(lg4.lines.join('')) && /walkKey/.test(lg4.lines.join('')));
  check('run: output never contains the key', !lg4.lines.join('\n').includes(KEY));
  const f5 = mockFetch(resp(200, okBody())), lg5 = logs();
  const code5 = await main(['--only', '^pip_nap$', '--out', dir, '--no-process'], { GEMINI_API_KEY: KEY }, { fetch: f5, log: lg5, sleep: noSleep });
  check('rerun skips existing raw without --force: no API call', code5 === 0 && f5.calls.length === 0 && readFileSync(path.join(dir, 'pip_nap.png')).equals(PNG));
  const f6 = mockFetch(resp(403, { error: { message: `API key ${KEY} not allowed` } })), lg6 = logs();
  const code6 = await main(['--only', '^aida_(nap|peek)$', '--model', 'mm', '--out', dir, '--no-process'], { GEMINI_API_KEY: KEY }, { fetch: f6, log: lg6, sleep: noSleep });
  check('403: stops after the first call, message has status, key redacted', code6 === 1 && f6.calls.length === 1 && /HTTP 403/.test(lg6.lines.join('')) && !lg6.lines.join('').includes(KEY));
  const lg7 = logs(), builds7 = [];
  const code7 = await main(['--process-only', '--only', '^pip_nap$', '--out', dir], {}, { fetch: f6, log: lg7, runBuild: (args) => { builds7.push(args); return 0; } });
  check('process-only: no key, no API call, runs the sprite step', code7 === 0 && builds7.length === 1 && f6.calls.length === 1);
  rmSync(dir, { recursive: true });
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
