// Offline tests for tools/gen-poses-standalone.mjs. fetch is mocked: no network, no real API key.
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { check, finish } from './helpers.mjs';
import { main, parseArgs, buildPrompt, buildRequest, findReferences, redact, allRows, DEFAULT_MODEL } from '../tools/gen-poses-standalone.mjs';

const KEY = 'TESTKEY-abcdefghijklmnopqrstuvwxyz0123456789';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from('fake png bytes')]);
const tmp = () => mkdtempSync(path.join(tmpdir(), 'gen-standalone-'));
const okBody = (mime = 'image/png') => ({ candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { mimeType: mime, data: PNG.toString('base64') } }] } }] });
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
const mockFetch = (...answers) => { const calls = []; const f = async (url, init) => { calls.push({ url, init }); return answers[Math.min(calls.length - 1, answers.length - 1)]; }; f.calls = calls; return f; };
const logger = () => { const l = []; const fn = (s) => l.push(String(s)); fn.text = () => l.join('\n'); return fn; };
const sleeps = [];
const sleep = async (ms) => { sleeps.push(ms); };

function setup(names = ['Aida Front View.png', 'Aida Holding Hospital Cross.png', 'Aida Happy Available.png', 'Bog Desktop pet Walking.png', 'bog front view.jpg', 'Doe sheet.webp', 'Pip Front.jpeg', 'Mii sheet.png', 'Aidan Other.png', 'notes.txt']) {
  const dir = tmp();
  for (const n of names) writeFileSync(path.join(dir, n), PNG);
  return dir;
}
async function run(argv, { fetch, dir = setup(), env = { GEMINI_API_KEY: KEY } } = {}) {
  const log = logger();
  sleeps.length = 0;
  const code = await main(argv, { env, cwd: dir, fetch, sleep, log });
  return { code, log, dir, out: path.join(dir, 'generated-poses') };
}

// ---- args and table
const a = parseArgs(['--in', 'D:\\Users\\Owner\\Downloads\\Mascots', '--out', 'C:\\out dir', '--limit', '3', '--only', '^aida_', '--force', '--dry-run', '--list-models', '--model', 'm']);
check('args parse', a.in === 'D:\\Users\\Owner\\Downloads\\Mascots' && a.out === 'C:\\out dir' && a.limit === 3 && a.only.test('aida_nap') && a.force && a.dryRun && a.listModels && a.model === 'm');
check('windows-style path survives parsing and win32 helpers', path.win32.basename(a.in) === 'Mascots' && path.win32.join(a.in, 'Aida Front View.png') === 'D:\\Users\\Owner\\Downloads\\Mascots\\Aida Front View.png');
check('bad args throw', ['--nope', '--out', '--limit', '--only'].every((x, i) => { try { parseArgs(i === 2 ? [x, '0'] : i === 3 ? [x, '('] : [x]); return false; } catch { return true; } }));
check('30 rows: 5 characters x 6 poses', allRows().length === 30 && ['aida_dangle', 'bog_peek', 'pip_pat'].every((k) => allRows().some((r) => r.key === k)));
const pr = buildPrompt('bog', 'nap');
check('prompt: on-model, single, chroma, no text/shadow/props', /on-model/.test(pr) && /Exactly one character/.test(pr) && /#00FF00/.test(pr) && /no text/i.test(pr) && /no drop shadow/.test(pr) && /props that are not in the reference/.test(pr) && !/\u2014/.test(pr));
check('redact removes key and key= params', !redact(`x ${KEY} ?key=abc123`, KEY).includes(KEY) && /key=\[redacted\]/.test(redact('?key=abc123')));

// ---- references
const d0 = setup();
const refsAida = findReferences(d0, 'aida', 'walk_1');
check('refs: prefix match case-insensitive, max 2, no Aidan, no txt', refsAida.length === 2 && refsAida.every((r) => /^Aida /.test(r.file)));
check('refs: bog prefers Desktop pet art', findReferences(d0, 'bog', 'nap')[0].file === 'Bog Desktop pet Walking.png');
check('refs: mime types per extension', findReferences(d0, 'doe', 'nap')[0].mime === 'image/webp' && findReferences(d0, 'pip', 'nap')[0].mime === 'image/jpeg' && refsAida[0].mime === 'image/png');
check('refs: missing folder gives empty list', findReferences(path.join(d0, 'nope'), 'aida', 'nap').length === 0);

// ---- request shape
const req = buildRequest({ model: 'm', apiKey: KEY, prompt: 'P', refs: [{ mime: 'image/png', data: 'AAA' }] });
const rb = JSON.parse(req.init.body);
check('request: header key only', req.init.headers['x-goog-api-key'] === KEY && !req.url.includes(KEY) && !req.init.body.includes(KEY) && !/key=/.test(req.url));
check('request: inline_data, prompt last, modalities', rb.contents[0].parts[0].inline_data.mime_type === 'image/png' && rb.contents[0].parts.at(-1).text === 'P' && JSON.stringify(rb.generationConfig.responseModalities) === '["IMAGE","TEXT"]');

// ---- happy path, default model, files
let f = mockFetch(resp(200, okBody()));
let r = await run(['--only', '^aida_nap$'], { fetch: f });
check('default model in URL, POST', DEFAULT_MODEL === 'gemini-3.1-flash-image' && f.calls.length === 1 && f.calls[0].url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent' && f.calls[0].init.method === 'POST');
check('request sent 2 refs and key only in header', JSON.parse(f.calls[0].init.body).contents[0].parts.filter((p) => p.inline_data).length === 2 && f.calls[0].init.headers['x-goog-api-key'] === KEY && !f.calls[0].url.includes(KEY));
check('image and json written, no key in json', existsSync(path.join(r.out, 'aida_nap.png')) && readFileSync(path.join(r.out, 'aida_nap.png')).equals(PNG) && (() => { const t = readFileSync(path.join(r.out, 'aida_nap.json'), 'utf8'); const j = JSON.parse(t); return j.model === DEFAULT_MODEL && j.prompt && j.references.length === 2 && !isNaN(Date.parse(j.date)) && !t.includes(KEY); })());
check('index.html written with three backgrounds and note', (() => { const h = readFileSync(path.join(r.out, 'index.html'), 'utf8'); return h.includes('aida_nap.png') && h.includes('#ffffff') && h.includes('#d9d9de') && h.includes('#0C0C0F') && /chroma removal/i.test(h) && !/<script/i.test(h); })());
check('summary and PowerShell next steps printed, key absent', /generated: 1, skipped: 0, failed: 0/.test(r.log.text()) && /git add/.test(r.log.text()) && /docs\/assets\/mascots\/generated/.test(r.log.text()) && /maintainer/.test(r.log.text()) && !r.log.text().includes(KEY) && r.code === 0);
f = mockFetch(resp(200, okBody('image/jpeg')));
r = await run(['--only', '^doe_peek$', '--model', 'custom-model'], { fetch: f });
check('mime decides extension; --model used', existsSync(path.join(r.out, 'doe_peek.jpg')) && f.calls[0].url.includes('/models/custom-model:'));
f = mockFetch(resp(200, okBody()));
r = await run(['--only', '^pip_nap$'], { fetch: f, env: { GEMINI_API_KEY: KEY, GEMINI_IMAGE_MODEL: 'env-model' } });
check('GEMINI_IMAGE_MODEL env respected', f.calls[0].url.includes('/models/env-model:'));

// ---- skip / force
const dirS = setup();
f = mockFetch(resp(200, okBody()));
await run(['--only', '^aida_nap$'], { fetch: f, dir: dirS });
f = mockFetch(resp(200, okBody()));
r = await run(['--only', '^aida_nap$'], { fetch: f, dir: dirS });
check('existing output skipped, no request', f.calls.length === 0 && /skipped: 1/.test(r.log.text()));
f = mockFetch(resp(200, okBody()));
r = await run(['--only', '^aida_nap$', '--force'], { fetch: f, dir: dirS });
check('--force regenerates', f.calls.length === 1 && /generated: 1/.test(r.log.text()));

// ---- retry
f = mockFetch(resp(429, { error: { message: 'slow down' } }), resp(503, { error: { message: 'busy' } }), resp(200, okBody()));
r = await run(['--only', '^aida_nap$'], { fetch: f });
check('429 and 503 retried with 2s/4s backoff then success', f.calls.length === 3 && sleeps.join() === '2000,4000' && /generated: 1/.test(r.log.text()));
f = mockFetch(resp(500, { error: { message: 'down' } }));
r = await run(['--only', '^aida_nap$'], { fetch: f });
check('gives up after 3 retries (4 calls, 2/4/8s), exit non-zero', f.calls.length === 4 && sleeps.join() === '2000,4000,8000' && r.code === 1 && /failed: 1/.test(r.log.text()));

// ---- hard stops
f = mockFetch(resp(403, { error: { message: `API key ${KEY} is not allowed` } }));
r = await run(['--only', '^aida_'], { fetch: f });
check('403 stops at once, status and message printed, key redacted', f.calls.length === 1 && /HTTP 403/.test(r.log.text()) && /not allowed/.test(r.log.text()) && !r.log.text().includes(KEY) && r.code === 1);
for (const st of [400, 401]) { f = mockFetch(resp(st, { error: { message: 'bad' } })); r = await run(['--only', '^aida_'], { fetch: f }); check(`${st} stops at once`, f.calls.length === 1 && r.code === 1 && sleeps.length === 0); }
f = mockFetch(resp(404, { error: { message: 'model not found' } }));
r = await run(['--only', '^aida_'], { fetch: f });
check('404 hints --list-models and --model, stops', f.calls.length === 1 && /--list-models/.test(r.log.text()) && /--model/.test(r.log.text()));

// ---- no image
f = mockFetch(resp(200, { candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text: 'I cannot draw that' }] } }] }));
r = await run(['--only', '^aida_nap$'], { fetch: f });
check('no image part: text logged, counted failed, exit non-zero', /I cannot draw that/.test(r.log.text()) && /failed: 1/.test(r.log.text()) && r.code === 1 && !existsSync(path.join(r.out, 'aida_nap.png')));

// ---- limit / only
f = mockFetch(resp(200, okBody()));
r = await run(['--limit', '2'], { fetch: f });
check('--limit 2 makes 2 requests', f.calls.length === 2 && readdirSync(r.out).filter((x) => x.endsWith('.png')).length === 2);
f = mockFetch(resp(200, okBody()));
r = await run(['--only', 'dangle$'], { fetch: f });
check('--only regex filters', f.calls.length === 5 && readdirSync(r.out).filter((x) => x.endsWith('.png')).every((x) => x.endsWith('_dangle.png')));

// ---- missing reference
f = mockFetch(resp(200, okBody()));
r = await run(['--only', '^(aida|bog)_nap$'], { fetch: f, dir: setup(['Aida Front View.png']) });
check('missing references: no request for that pose, failed counted, others continue', f.calls.length === 1 && /no reference image named "Bog\*"/.test(r.log.text()) && /generated: 1, skipped: 0, failed: 1/.test(r.log.text()) && r.code === 0);
f = mockFetch();
r = await run([], { fetch: f, dir: setup(['readme.txt']) });
check('every pose without references: exit non-zero, no network', f.calls.length === 0 && r.code === 1);
r = await run(['--only', '^aida_nap$', '--in', path.join(d0)], { fetch: mockFetch(resp(200, okBody())), dir: tmp() });
check('--in overrides the working folder', /generated: 1/.test(r.log.text()));
r = await run(['--only', '^aida_nap$', '--out', 'custom out'], { fetch: mockFetch(resp(200, okBody())) });
check('--out with a space is relative to cwd', existsSync(path.join(r.dir, 'custom out', 'aida_nap.png')));

// ---- dry run
f = mockFetch();
const dirD = setup();
r = await run(['--dry-run', '--limit', '3'], { fetch: f, dir: dirD, env: {} });
check('dry run: no network, no key needed, nothing written, prompts shown', f.calls.length === 0 && r.code === 0 && !existsSync(path.join(dirD, 'generated-poses')) && /#00FF00/.test(r.log.text()) && /3 pose\(s\) planned/.test(r.log.text()));

// ---- key handling
f = mockFetch();
r = await run(['--only', '^aida_nap$'], { fetch: f, env: {} });
check('missing key: PowerShell hint with double quotes, no request', f.calls.length === 0 && r.code === 2 && r.log.text().includes('$env:GEMINI_API_KEY = "'));

// ---- list models
f = mockFetch(resp(200, { models: [{ name: 'models/gemini-3.1-flash-image' }, { name: 'models/gemini-2.5-pro' }, { name: 'models/imagen-4' }] }));
r = await run(['--list-models'], { fetch: f });
check('--list-models prints only image models, key in header', /gemini-3.1-flash-image/.test(r.log.text()) && /imagen-4/.test(r.log.text()) && !/gemini-2.5-pro/.test(r.log.text()) && f.calls[0].init.headers['x-goog-api-key'] === KEY && !f.calls[0].url.includes(KEY));

finish();
