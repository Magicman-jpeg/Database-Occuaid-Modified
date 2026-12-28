#!/usr/bin/env node
// Generates the missing desktop-pet pose frames (walk_1, walk_2, nap, dangle, pat, peek) for Aida, Doe, Mii and Pip
// (Bog already has his set) with the Gemini image API, from the owner's reference art, then runs them through the existing sprite pipeline.
//
//   export GEMINI_API_KEY=...          # bash; this shell only. The script reads the key from the environment and nowhere else
//   $env:GEMINI_API_KEY = "..."        # PowerShell, same rule
//   node tools/generate_mascot_poses.mjs --list-models
//   node tools/generate_mascot_poses.mjs --dry-run
//   node tools/generate_mascot_poses.mjs --limit 1 --contact poses.png      # one pose end to end: generate, sprite, contact sheet
//   node tools/generate_mascot_poses.mjs --contact C:\Users\me\poses.png    # all 24 (Windows path; any path works, parent folders are created)
//
// Flags
//   --list-models      GET /v1beta/models and print the models that look image-capable
//   --model <name>     image model (default: env GEMINI_IMAGE_MODEL, else gemini-3.1-flash-image)
//   --limit <n>        generate at most n poses this run (try 1 or 2 before the full 24); skipped poses do not count
//   --only <regex>     keep poses whose key (aida_walk_1) matches
//   --dry-run          print the planned requests and prompts, call nothing, needs no key
//   --out <dir>        raw output folder (default docs/assets/mascots/generated/)
//   --force            overwrite raw files that already exist (default: skip them)
//   --no-process       stop after the raw images (skip the sprite step)
//   --process-only     skip the API, only re-run the sprite step on the raw files already in --out (after editing rejects.txt)
//   --contact <png>    after generating, build the sprites and write a contact sheet (white, gray and #0C0C0F, each cell labelled
//                      with its pose key) to exactly this path. Includes the raw files already in --out, so it also works when
//                      every pose was generated earlier. Needs headless Chromium and playwright-core (see CHROME, PLAYWRIGHT_CORE)
//   --verify           check the built sprites against the V7.1 spec (forwarded to build_mascot_art.mjs)
//   --help
//
// Rejects: <out>/rejects.txt, one pose key per line (# starts a comment). Rejected poses are not requested again and are
// skipped by the sprite step, so an off-model frame stays out until you delete the line and rerun with --force.
//
// Security: the key is read only from GEMINI_API_KEY, sent only in the x-goog-api-key header (never in the URL), and scrubbed
// from every message this script prints. Nothing writes it to disk. A key that was ever pasted into chat or a ticket should
// be revoked in Google AI Studio and replaced.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MASCOT_DIR = path.join(ROOT, 'docs', 'assets', 'mascots');
export const DEFAULT_OUT = path.join(MASCOT_DIR, 'generated');
export const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_MODEL = 'gemini-3.1-flash-image';
const MAX_RETRIES = 3;
const MAX_INLINE_BYTES = 14 * 1024 * 1024; // the API limits one request to about 20 MB
const MAX_REFS = 2;

// ------------------------------------------------------------------ pose table
// Characters. Reference files are looked up in docs/assets/mascots/ (the owner's uploads), then in the repo root.
// A reference that is missing is skipped; a pose with no reference at all is skipped with a message.
const CHARACTERS = {
  aida: { name: 'Aida', refs: { side: ['Aida 3-4 Profile.png', 'Aida Front View.png', 'Aida character sheet.jpeg'], front: ['Aida Front View.png', 'Aida Happy Available.png', 'Aida character sheet.jpeg'] } },
  doe: { name: 'Doe', refs: { side: ['Doe Side Profile.png', 'Doe 3-4 View.png', 'Doe Character sheet.jpeg'], front: ['Doe Front View.png', 'Doe 3-4 View.png', 'Doe Character sheet.jpeg'] } },
  mii: { name: 'Mii', refs: { side: ['Mii character sheet.jpeg'], front: ['Mii character sheet.jpeg'] } },
  pip: { name: 'Pip', refs: { side: ['Pip Side Profile.png', 'Pip 3-4 View.png', 'Pip character sheet.jpeg'], front: ['Pip Front View.png', 'Pip 3-4 View.png', 'Pip character sheet.jpeg'] } },
};

// Poses. `refs` picks the reference set (side or front view). Key = <character>_<pose>, which is also the registry key.
// `pat` is the "happy" pose; the pose key is `pat` because pip_happy is already a registry key (a different panel).
const POSES = {
  walk_1: { refs: 'side', facing: 'facing right, in profile (side view)', pose: 'a walking stride, contact phase: the front foot is planted ahead, the back foot is pushed off behind, the arms swing opposite to the legs, the body leans slightly forward' },
  walk_2: { refs: 'side', facing: 'facing right, in profile (side view)', pose: 'a walking stride, passing phase, the opposite step of the cycle: the other foot is forward and the other arm is swung forward, the body is at its highest point' },
  nap: { refs: 'side', facing: 'facing right, three-quarter view', pose: 'asleep: curled up or sitting hunched and resting low on the ground, eyes closed, relaxed, peaceful' },
  dangle: { refs: 'front', facing: 'facing the viewer', pose: 'being picked up and carried by the top of the head, as if grabbed by a mouse cursor: the body hangs limp, both feet dangle off the ground, arms hang loosely, with a mildly surprised expression' },
  pat: { refs: 'front', facing: 'three-quarter view facing slightly right', pose: 'very happy while being petted: eyes closed in a big smile, head tilted up a little, a small joyful bounce' },
  peek: { refs: 'front', facing: 'facing the viewer', pose: 'peeking up from the bottom edge of the image: only the head and both hands or paws are visible, gripping the bottom edge, the rest of the body is hidden below the frame, curious eyes looking toward the viewer', fullBody: false },
};

export function buildPrompt(charKey, poseKey) {
  const c = CHARACTERS[charKey], p = POSES[poseKey];
  return [
    `Using the attached reference image${c.refs[p.refs].length > 1 ? 's' : ''} of the mascot character ${c.name}, draw the SAME character in a new pose: ${p.pose}.`,
    `If a reference is a character sheet with several views, use it only to learn the design and draw one pose.`,
    `Stay strictly on-model: identical colours, outfit, accessories, face, proportions and the same flat, clean cartoon art style, line weight and shading as the reference.`,
    `Exactly one character, ${p.fullBody === false ? 'cropped by the image edge as described' : 'full body, entirely inside the frame with a small margin'}, ${p.facing}.`,
    `Background: one flat, uniform, solid pure #00FF00 chroma-key green over the whole image, with no gradient, no floor, no ground line, no cast shadow, no drop shadow, no glow and no vignette. Do not use that green on the character.`,
    `No text, no letters (no "Z" sleep marks), no logos, no watermark, no speech bubbles, no extra props, no other characters, no border or card. Square 1:1 image.`,
  ].join(' ');
}

/** Every character x pose row, as { key, char, pose, prompt, refCandidates }. */
export function allRows() {
  const rows = [];
  for (const [ch, c] of Object.entries(CHARACTERS)) {
    for (const [pose, p] of Object.entries(POSES)) {
      rows.push({ key: `${ch}_${pose}`, char: ch, pose, prompt: buildPrompt(ch, pose), refCandidates: c.refs[p.refs] });
    }
  }
  return rows;
}
export { POSES, CHARACTERS };

// ------------------------------------------------------------------ args
export function parseArgs(argv) {
  const o = { listModels: false, model: null, only: null, dryRun: false, out: null, force: false, noProcess: false, processOnly: false, contact: null, limit: null, verify: false, help: false };
  const need = (i, flag) => { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${flag} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list-models') o.listModels = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--force') o.force = true;
    else if (a === '--no-process') o.noProcess = true;
    else if (a === '--process-only') o.processOnly = true;
    else if (a === '--verify') o.verify = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--model') o.model = need(i++, a);
    else if (a === '--out') o.out = need(i++, a);
    else if (a === '--contact') o.contact = need(i++, a);
    else if (a === '--limit') {
      const v = need(i++, a);
      if (!/^[1-9]\d*$/.test(v)) throw new Error('--limit needs a whole number of 1 or more');
      o.limit = Number(v);
    } else if (a === '--only') {
      const v = need(i++, a);
      try { o.only = new RegExp(v); } catch (e) { throw new Error(`--only is not a valid regex: ${e.message}`); }
    } else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

// ------------------------------------------------------------------ key handling
/** Removes the key (and anything shaped like a Google API key) from text before it is printed. */
export function redact(text, key) {
  let s = String(text);
  if (key) s = s.split(key).join('[redacted]');
  return s.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted]').replace(/AQ\.[0-9A-Za-z_-]{20,}/g, '[redacted]').replace(/([?&]key=)[^&\s"']+/gi, '$1[redacted]');
}

// ------------------------------------------------------------------ models
export function imageModels(models) {
  return models
    .filter((m) => /image/i.test(m.name || '') && (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name).replace(/^models\//, ''));
}
export async function listModels({ fetchImpl, apiKey }) {
  const out = [];
  let token = '';
  for (let page = 0; page < 10; page++) {
    const res = await fetchImpl(`${API_BASE}/models?pageSize=200${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`, { method: 'GET', headers: { 'x-goog-api-key': apiKey } });
    const body = await readJson(res);
    if (!res.ok) throw apiError(res.status, body, apiKey);
    out.push(...(body.models || []));
    token = body.nextPageToken || '';
    if (!token) break;
  }
  return out;
}

// ------------------------------------------------------------------ request
export function sniffMime(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}
export function buildRequest({ model, apiKey, prompt, refs }) {
  const parts = refs.map((r) => ({ inline_data: { mime_type: r.mime, data: r.data } }));
  parts.push({ text: prompt });
  return {
    url: `${API_BASE}/models/${encodeURIComponent(model)}:generateContent`,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ['IMAGE', 'TEXT'] } }),
    },
  };
}
async function readJson(res) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { raw: text.slice(0, 300) }; }
}
export class ApiError extends Error {
  constructor(message, status) { super(message); this.name = 'ApiError'; this.status = status; }
}
function apiError(status, body, apiKey) {
  const msg = (body && body.error && body.error.message) || (body && body.raw) || 'no error message';
  return new ApiError(redact(`HTTP ${status}: ${msg}`, apiKey), status);
}
const retryable = (s) => s === 429 || (s >= 500 && s <= 599);

/** Extracts the first inline image from a generateContent response. Throws a plain Error when there is none. */
export function extractImage(body) {
  const cand = (body.candidates || [])[0];
  const parts = (cand && cand.content && cand.content.parts) || [];
  for (const p of parts) {
    const inl = p.inlineData || p.inline_data;
    if (inl && inl.data) return { mime: inl.mimeType || inl.mime_type || 'image/png', buffer: Buffer.from(inl.data, 'base64') };
  }
  const text = parts.filter((p) => p.text).map((p) => p.text).join(' ').slice(0, 200);
  const why = (body.promptFeedback && body.promptFeedback.blockReason) || (cand && cand.finishReason) || 'no candidate';
  throw new Error(`the model returned no image (${why}${text ? `: ${text}` : ''})`);
}

/** One image-to-image call. Retries 429 and 5xx (up to 3 times, exponential backoff); any other HTTP error stops at once. */
export async function generateImage({ fetchImpl, apiKey, model, prompt, refs, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), baseDelayMs = 2000, log = () => {} }) {
  const req = buildRequest({ model, apiKey, prompt, refs });
  for (let attempt = 0; ; attempt++) {
    let res;
    try { res = await fetchImpl(req.url, req.init); } catch (e) {
      const cause = e && e.cause && e.cause.message ? ` (${e.cause.message})` : '';
      throw new ApiError(redact(`network error: ${e && e.message}${cause}. Check internet access and any proxy or firewall for generativelanguage.googleapis.com`, apiKey), 0);
    }
    const body = await readJson(res);
    if (res.ok) return extractImage(body);
    if (retryable(res.status) && attempt < MAX_RETRIES) {
      const wait = baseDelayMs * 2 ** attempt;
      log(`  HTTP ${res.status}, retry ${attempt + 1}/${MAX_RETRIES} in ${wait} ms`);
      await sleep(wait);
      continue;
    }
    throw apiError(res.status, body, apiKey);
  }
}

// ------------------------------------------------------------------ planning
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export function existingRaw(outDir, key) {
  for (const ext of Object.values(EXT)) { const f = path.join(outDir, `${key}.${ext}`); if (existsSync(f)) return f; }
  return null;
}
export function readRejects(outDir) {
  const f = path.join(outDir, 'rejects.txt');
  if (!existsSync(f)) return new Set();
  return new Set(readFileSync(f, 'utf8').split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean));
}
/** Resolves each row's reference files and decides whether it runs. Returns { jobs, skipped: [{key, reason}] }. */
export function planJobs({ only, outDir, force, refDirs = [MASCOT_DIR, ROOT] }) {
  const rejects = readRejects(outDir), jobs = [], skipped = [];
  for (const row of allRows()) {
    if (only && !only.test(row.key)) continue;
    if (rejects.has(row.key)) { skipped.push({ key: row.key, reason: 'listed in rejects.txt' }); continue; }
    const found = existingRaw(outDir, row.key);
    if (found && !force) { skipped.push({ key: row.key, reason: `${path.basename(found)} exists (use --force to overwrite)` }); continue; }
    const refs = [];
    for (const name of row.refCandidates) {
      const dir = refDirs.find((d) => existsSync(path.join(d, name)));
      if (dir && refs.length < MAX_REFS) refs.push(path.join(dir, name));
    }
    if (!refs.length) { skipped.push({ key: row.key, reason: `no reference image found (looked for ${row.refCandidates.join(', ')})` }); continue; }
    jobs.push({ ...row, refFiles: refs });
  }
  return { jobs, skipped };
}
function loadRefs(files) {
  const refs = []; let total = 0;
  for (const f of files) {
    const buf = readFileSync(f), mime = sniffMime(buf);
    if (!mime) throw new Error(`reference ${path.basename(f)} is not PNG, JPEG or WebP`);
    total += buf.length;
    if (total > MAX_INLINE_BYTES) throw new Error('reference images are too large for one request');
    refs.push({ mime, data: buf.toString('base64'), name: path.basename(f) });
  }
  return refs;
}

// ------------------------------------------------------------------ output
const rel = (p) => path.relative(ROOT, p) || '.';
export function saveRaw({ outDir, key, image, model, prompt, refNames, force, now = new Date() }) {
  mkdirSync(outDir, { recursive: true });
  const ext = EXT[image.mime] || 'png', file = path.join(outDir, `${key}.${ext}`);
  writeFileSync(file, image.buffer, { flag: force ? 'w' : 'wx' }); // 'wx' throws if the file appeared meanwhile: never overwrite without --force
  const meta = { key, file: path.basename(file), model, date: now.toISOString().slice(0, 10), refs: refNames, prompt };
  writeFileSync(path.join(outDir, `${key}.json`), JSON.stringify(meta, null, 1) + '\n');
  return file;
}

export function followUp(outDir) {
  return [
    '',
    'Next steps (review the contact sheet first; reject off-model frames by adding their key to ' + rel(path.join(outDir, 'rejects.txt')) + ', then rerun with --process-only):',
    '  1. node tools/build_mascot_stickers.mjs          # dark-mode sticker variants for the new sprites',
    '  2. node tools/check_mascots.mjs                  # every registry file exists',
    '  3. Bump the cache version in three places together, plus the ?v= strings:',
    '       reg.version in tools/build_mascot_art.mjs, MASCOT_ART_VERSION in docs/mascots.js,',
    '       ?v= on the two favicon links and on the css and js links in docs/index.html',
    '  4. Tests: node tests/mascot.test.mjs; node tests/pets.test.mjs; node tests/generate_poses.test.mjs;',
    '       HOME=<writable dir> node tests/sprites.test.mjs   (needs headless Chromium; also retune docs/style.css fit rules if it reports a pose)',
    '  5. Commit the accepted raw files in ' + rel(outDir) + ' too: a full build_mascot_art.mjs run rebuilds the generated sprites from them.',
    '',
    'docs/pets.js is NOT wired automatically. It does not fall back by key name: walkKey() returns bog_walk for Bog and <character>_idle for',
    'everyone else, and only Bog swaps to bog_dangle while dragged. Once the art is accepted, change exactly this:',
    "  walkKey(p):          return p.character + '_walk';                 // frames <char>_walk_1, <char>_walk_2 (aida, doe, mii, pip)",
    "  drag start (~l.357): setSprite(p, p.character + '_dangle');        // replaces the bog-only condition",
    "  nap, pat, peek:      <char>_nap, <char>_pat, <char>_peek are in the registry but no pet code uses them yet (Bog's pat is Mascots.pat()).",
    'Keep idleKey() as <character>_idle.',
  ].join('\n');
}

// ------------------------------------------------------------------ environment (Windows, macOS, Linux)
/** Absolute form of a user-typed path. `pathMod` is injectable so tests can check Windows paths (path.win32) on any OS. */
export function resolveUserPath(p, pathMod = path) { return pathMod.resolve(p); }

export function modelNotFoundHint(model) {
  return `model "${model}" was not found (HTTP 404). Run: node tools/generate_mascot_poses.mjs --list-models, then rerun with --model <name> `
    + `(or set GEMINI_IMAGE_MODEL; PowerShell: $env:GEMINI_IMAGE_MODEL = "<name>").`;
}

/**
 * Finds headless Chromium (CHROME) and playwright-core (PLAYWRIGHT_CORE) for the sprite step, so a missing one is reported before
 * any paid API call. An explicit env value must exist; otherwise common install locations are tried. Returns { chrome, pw, errors }.
 */
export function resolveBrowser(env = process.env, { exists = existsSync, platform = process.platform, resolveModule } = {}) {
  const errors = [];
  const w = path.win32;
  const winRoots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  const chromeCandidates = platform === 'win32'
    ? winRoots.flatMap((r) => [w.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'), w.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')])
    : platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/inner_container/opt/playwright/chromium-1232/chrome-linux64/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  let chrome = env.CHROME || null;
  if (chrome) { if (!exists(chrome)) { errors.push(`CHROME points to a file that does not exist: ${chrome}`); chrome = null; } }
  else {
    chrome = chromeCandidates.find((c) => exists(c)) || null;
    if (!chrome) errors.push('headless Chromium was not found (CHROME is not set and Chrome or Edge is not in the usual place)');
  }
  const req = createRequire(path.join(ROOT, 'package.json'));
  const tryResolve = resolveModule || ((n) => { try { return path.dirname(req.resolve(`${n}/package.json`)); } catch { return null; } });
  let pw = env.PLAYWRIGHT_CORE || null;
  if (pw) { if (!exists(pw)) { errors.push(`PLAYWRIGHT_CORE points to a folder that does not exist: ${pw}`); pw = null; } }
  else {
    pw = tryResolve('playwright-core') || ['/projects/sandbox/.pw/playwright-core'].find((c) => exists(c)) || null;
    if (!pw) errors.push('playwright-core was not found (PLAYWRIGHT_CORE is not set and it is not installed next to this repo)');
  }
  return { chrome, pw, errors };
}
export function browserHelp(errors) {
  return [
    'error: the sprite step needs headless Chromium and the playwright-core module, and nothing was generated yet:',
    ...errors.map((e) => `  - ${e}`),
    'Fix (PowerShell, this window only):',
    '  $env:CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"      # Chrome or Edge (msedge.exe) both work',
    '  npm install playwright-core --prefix "$env:USERPROFILE\\pw"                    # once; installs outside the repo',
    '  $env:PLAYWRIGHT_CORE = "$env:USERPROFILE\\pw\\node_modules\\playwright-core"',
    'Fix (bash): export CHROME=/path/to/chrome PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core',
    'Or add --no-process to only download the raw images now.',
  ].join('\n');
}

// ------------------------------------------------------------------ main
const USAGE = `Usage: node tools/generate_mascot_poses.mjs [--list-models] [--model name] [--only regex] [--limit n] [--dry-run] [--out dir]
       [--force] [--no-process] [--process-only] [--contact png] [--verify]
Reads the API key from the GEMINI_API_KEY environment variable only. See the header of this file and docs/assets/mascots/README.md.`;

export async function main(argv, env = process.env, deps = {}) {
  const fetchImpl = deps.fetch || globalThis.fetch;
  const log = deps.log || ((s) => console.log(s));
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const runBuild = deps.runBuild || ((args, e) => spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit', env: e }).status ?? 1);
  const findBrowser = deps.resolveBrowser || (() => resolveBrowser(env));
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  const safe = (s) => redact(s, apiKey);
  let o;
  try { o = parseArgs(argv); } catch (e) { log(`error: ${e.message}\n${USAGE}`); return 2; }
  if (o.help) { log(USAGE); return 0; }
  if (o.noProcess && o.contact) { log('error: --contact needs the sprite step; remove --no-process.'); return 2; }
  const outDir = path.resolve(o.out || DEFAULT_OUT);
  const contactPath = o.contact ? resolveUserPath(o.contact) : null;
  const needKey = () => { if (apiKey) return true; log('error: GEMINI_API_KEY is not set. Create a key in Google AI Studio, then set it in this shell only.\n  PowerShell: $env:GEMINI_API_KEY = "..."\n  bash:       export GEMINI_API_KEY=...'); return false; };

  try {
    if (o.listModels) {
      if (!needKey()) return 2;
      const models = await listModels({ fetchImpl, apiKey });
      const names = imageModels(models);
      log(names.length ? names.map((n) => `${n}${n === DEFAULT_MODEL ? '   <- default' : ''}`).join('\n') : 'no model with "image" in its name supports generateContent for this key');
      if (names.length && !names.includes(DEFAULT_MODEL)) log(`note: the default ${DEFAULT_MODEL} is not in this list; pass one of the names above with --model.`);
      log(`(${models.length} models in total; the list API does not report output modalities, so "image-capable" is judged by the model name)`);
      return 0;
    }

    const planned = planJobs({ only: o.only, outDir, force: o.force });
    const skipped = planned.skipped;
    const jobs = o.limit ? planned.jobs.slice(0, o.limit) : planned.jobs;
    const notSelected = planned.jobs.length - jobs.length;
    for (const s of skipped) log(`skip ${s.key}: ${s.reason}`);
    const written = [];
    let failed = 0, generationRan = false;
    const endLines = () => {
      if (contactPath && existsSync(contactPath)) log(`contact sheet: ${contactPath}`);
      if (generationRan) log(`poses: ${written.length} generated, ${skipped.length} skipped, ${failed} failed${notSelected ? ` (${notSelected} more not selected because of --limit ${o.limit})` : ''}`);
    };

    if (!o.processOnly) {
      const model = o.model || env.GEMINI_IMAGE_MODEL || DEFAULT_MODEL;
      if (o.dryRun) {
        log(`dry run: ${jobs.length} request(s), model ${model}, output ${rel(outDir)}${notSelected ? `, ${notSelected} more not selected because of --limit ${o.limit}` : ''}`);
        for (const j of jobs) {
          const refs = loadRefs(j.refFiles);
          const req = buildRequest({ model, apiKey: '<GEMINI_API_KEY from env>', prompt: j.prompt, refs });
          log(`\n== ${j.key}\nPOST ${req.url}\nheaders: ${JSON.stringify(req.init.headers)}\nrefs: ${refs.map((r) => `${r.name} (${r.mime})`).join(', ')}\nbody: parts = [${refs.map((r) => `inline_data ${r.mime} <${Math.round(r.data.length * 0.75 / 1024)} KB>`).join(', ')}, text(prompt)], generationConfig = ${JSON.stringify(JSON.parse(req.init.body).generationConfig)}\nprompt: ${j.prompt}`);
        }
        return 0;
      }
      if (jobs.length) {
        if (!needKey()) return 2;
        if (!o.noProcess) { const b = findBrowser(); if (b.errors.length) { log(browserHelp(b.errors)); return 2; } }
        generationRan = true;
        log(`model ${model}, ${jobs.length} pose(s) -> ${rel(outDir)}`);
        for (const j of jobs) {
          log(`generating ${j.key} ...`);
          try {
            const image = await generateImage({ fetchImpl, apiKey, model, prompt: j.prompt, refs: loadRefs(j.refFiles), sleep, log });
            const file = saveRaw({ outDir, key: j.key, image, model, prompt: j.prompt, refNames: j.refFiles.map((f) => path.basename(f)), force: o.force });
            written.push(j.key);
            log(`  saved ${rel(file)}`);
          } catch (e) {
            if (e instanceof ApiError) { // 400/401/403/404 and exhausted 429/5xx: stop, the next pose would fail the same way
              failed++;
              log(`stopped at ${j.key}: ${e.status === 404 ? safe(modelNotFoundHint(model)) : safe(e.message)}`);
              if (e.status === 404) log(`  API said: ${safe(e.message)}`);
              if (e.status === 429) log('quota or rate limit: wait a while (or check your plan in AI Studio), then rerun; finished poses are kept and skipped.');
              log(`${jobs.length - written.length - failed} pose(s) not attempted.`);
              endLines();
              return 1;
            }
            failed++;
            log(`  failed ${j.key}: ${safe(e.message)}`);
          }
          await sleep(1000);
        }
        if (failed) log(`${failed} pose(s) failed; rerun to retry just those.`);
        if (!written.length) { log('error: every pose failed.'); endLines(); return 1; }
      } else { generationRan = true; log('nothing to generate.'); }
    }

    if (o.noProcess) { endLines(); return 0; }
    if (!o.processOnly && !written.length && !contactPath) { log('no raw images to process.'); endLines(); return 0; }
    // With --contact the sheet covers every raw file already in --out too, so it works after an earlier run and after --limit.
    const rejects = readRejects(outDir);
    const keys = (o.processOnly || contactPath)
      ? allRows().filter((r) => (!o.only || o.only.test(r.key)) && !rejects.has(r.key) && existingRaw(outDir, r.key)).map((r) => r.key)
      : written;
    if (!keys.length) { log(contactPath ? 'error: nothing to put on the contact sheet: no raw images in ' + rel(outDir) + ' (generation produced none).' : 'no raw images to process.'); endLines(); return contactPath ? 1 : 0; }
    const b = findBrowser();
    if (b.errors.length) { log(browserHelp(b.errors)); return 2; }
    const args = [path.join('tools', 'build_mascot_art.mjs'), '--only', `^(${keys.join('|')})$`];
    if (contactPath) { mkdirSync(path.dirname(contactPath), { recursive: true }); args.push('--contact', contactPath); }
    if (o.verify) args.push('--verify');
    log(`\nprocessing ${keys.length} sprite(s) with tools/build_mascot_art.mjs ...`);
    const status = runBuild(args, { ...env, GEN_DIR: outDir, ...(b.chrome ? { CHROME: b.chrome } : {}), ...(b.pw ? { PLAYWRIGHT_CORE: b.pw } : {}) });
    if (status !== 0) { log(`sprite step failed (exit ${status}). Fix or reject the frame named above, then rerun with --process-only.`); endLines(); return 1; }
    if (contactPath && !existsSync(contactPath)) { log(`error: the sprite step finished but no contact sheet exists at ${contactPath}`); endLines(); return 1; }
    log(followUp(outDir));
    endLines();
    return 0;
  } catch (e) {
    log(`error: ${safe(e && e.message)}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
