#!/usr/bin/env node
// Standalone mascot pose generator. One file, no npm install, Node 18+ (built-in fetch, fs and path only).
//
// PowerShell:
//   $env:GEMINI_API_KEY = "your key"
//   cd D:\Users\Owner\Downloads\Mascots        # the folder with the reference images
//   node gen-poses-standalone.mjs --dry-run    # preview, no network
//   node gen-poses-standalone.mjs              # generate into .\generated-poses
//
// Flags
//   --in <dir>        folder with the reference images (default: current folder)
//   --out <dir>       output folder (default: .\generated-poses)
//   --model <name>    image model (default: env GEMINI_IMAGE_MODEL, else gemini-3.1-flash-image)
//   --list-models     print the models whose name contains "image", then exit
//   --dry-run         print the plan, call nothing, write nothing
//   --limit <n>       generate at most n poses
//   --only <regex>    keep poses whose name (aida_walk_1) matches the regex
//   --force           regenerate files that already exist (default: skip them)
//   --help
//
// The key is read only from GEMINI_API_KEY, sent only in the x-goog-api-key header, never written to disk and scrubbed from
// everything printed. Background removal (chroma key) is NOT done here; the repo pipeline does it later.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_MODEL = 'gemini-3.1-flash-image';
export const RETRY_DELAYS_MS = [2000, 4000, 8000];
const MAX_REFS = 2;
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const EXT_FOR_MIME = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const GENERIC_HINT = /front|idle|sheet/i;

export const CHARACTERS = { aida: 'Aida', bog: 'Bog', doe: 'Doe', mii: 'Mii', pip: 'Pip' };

// hint: file-name pattern that makes a reference more useful for that pose. Bog's "Desktop Pet" art is preferred for every pose.
export const POSES = {
  walk_1: { facing: 'facing right, in profile (side view)', hint: /walk|side|profile/i, pose: 'a walking stride, contact phase: the front foot is planted ahead, the back foot is pushed off behind, the arms swing opposite to the legs, the body leans slightly forward' },
  walk_2: { facing: 'facing right, in profile (side view)', hint: /walk|side|profile/i, pose: 'a walking stride, passing phase, the opposite step of the cycle: the other foot is forward and the other arm is swung forward, the body is at its highest point' },
  nap: { facing: 'facing right, three-quarter view', hint: /nap|3-4|sleep/i, pose: 'asleep: curled up or sitting hunched and resting low on the ground, eyes closed, relaxed, peaceful' },
  dangle: { facing: 'facing the viewer', hint: /dangl|front/i, pose: 'being picked up and carried by the top of the head, as if grabbed by a mouse cursor and held while dragged: the body hangs limp, both feet dangle off the ground, arms hang loosely, with a mildly surprised expression' },
  pat: { facing: 'three-quarter view facing slightly right', hint: /happy|celebrat|3-4/i, pose: 'very happy while being petted: eyes closed in a big smile, head tilted up a little, a small joyful bounce' },
  peek: { facing: 'facing the viewer', hint: /peek|front/i, fullBody: false, pose: 'peeking up from the bottom edge of the image: only the head and both hands or paws are visible, gripping the bottom edge, the rest of the body is hidden below the frame, curious eyes looking toward the viewer' },
};

export function buildPrompt(charKey, poseKey) {
  const name = CHARACTERS[charKey], p = POSES[poseKey];
  return [
    `Using the attached reference images of the mascot character ${name}, draw the SAME character in a new pose: ${p.pose}.`,
    'If a reference is a character sheet with several views, use it only to learn the design and draw one pose.',
    'Stay strictly on-model: identical colours, outfit, accessories, face, proportions and the same flat, clean cartoon art style, line weight and shading as the reference.',
    `Exactly one character, ${p.fullBody === false ? 'cropped by the image edge as described' : 'full body, entirely inside the frame with a small margin'}, ${p.facing}.`,
    'Background: one flat, uniform, solid pure #00FF00 chroma-key green over the whole image, with no gradient, no floor, no ground line, no cast shadow, no drop shadow, no glow and no vignette. Do not use that green on the character.',
    'No text, no letters, no logos, no watermark, no speech bubbles, no props that are not in the reference, no other characters, no border or card. Square 1:1 image.',
  ].join(' ');
}

export function allRows() {
  const rows = [];
  for (const ch of Object.keys(CHARACTERS)) for (const pose of Object.keys(POSES)) rows.push({ key: `${ch}_${pose}`, char: ch, pose });
  return rows;
}

// ------------------------------------------------------------------ args
export function parseArgs(argv) {
  const o = { listModels: false, dryRun: false, force: false, help: false, model: null, in: null, out: null, limit: null, only: null };
  const need = (i, flag) => { if (i + 1 >= argv.length || String(argv[i + 1]).startsWith('--')) throw new Error(`${flag} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list-models') o.listModels = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--force') o.force = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--model') o.model = need(i++, a);
    else if (a === '--in') o.in = need(i++, a);
    else if (a === '--out') o.out = need(i++, a);
    else if (a === '--limit') {
      const n = Number(need(i++, a));
      if (!Number.isInteger(n) || n < 1) throw new Error('--limit needs a whole number of 1 or more');
      o.limit = n;
    } else if (a === '--only') {
      const v = need(i++, a);
      try { o.only = new RegExp(v); } catch (e) { throw new Error(`--only is not a valid regex: ${e.message}`); }
    } else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

// ------------------------------------------------------------------ key and errors
export function redact(text, key) {
  let s = String(text);
  if (key) s = s.split(key).join('[redacted]');
  return s.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted]').replace(/AQ\.[0-9A-Za-z_-]{20,}/g, '[redacted]').replace(/([?&]key=)[^&\s"']+/gi, '$1[redacted]');
}

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function readJson(res) {
  const t = await res.text();
  try { return t ? JSON.parse(t) : {}; } catch { return { raw: t.slice(0, 300) }; }
}
function apiMessage(body) {
  return (body && body.error && body.error.message) || (body && body.raw) || 'no message';
}

// ------------------------------------------------------------------ references
export function findReferences(dir, charKey, poseKey) {
  const name = CHARACTERS[charKey];
  const prefix = new RegExp(`^${name}(?![a-z])`, 'i');
  let files;
  try { files = readdirSync(dir); } catch { return []; }
  const pose = POSES[poseKey];
  const score = (f) => (pose.hint.test(f) ? 4 : 0) + (charKey === 'bog' && /desktop pet/i.test(f) ? 3 : 0) + (GENERIC_HINT.test(f) ? 2 : 0);
  return files
    .filter((f) => prefix.test(f) && IMAGE_EXT.test(f))
    .sort((a, b) => score(b) - score(a) || a.localeCompare(b))
    .slice(0, MAX_REFS)
    .map((f) => ({ file: f, full: path.join(dir, f), mime: MIME[path.extname(f).toLowerCase()] }));
}

// ------------------------------------------------------------------ request
export function buildRequest({ model, apiKey, prompt, refs }) {
  const parts = refs.map((r) => ({ inline_data: { mime_type: r.mime, data: r.data } }));
  parts.push({ text: prompt });
  return {
    url: `${API_BASE}/models/${encodeURIComponent(model)}:generateContent`,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE', 'TEXT'] } }),
    },
  };
}

export function extractImage(body) {
  const parts = [];
  for (const c of (body && body.candidates) || []) parts.push(...((c.content && c.content.parts) || []));
  const img = parts.find((p) => (p.inlineData || p.inline_data || {}).data);
  const text = parts.filter((p) => p.text).map((p) => p.text).join(' ').trim();
  if (!img) {
    const reason = (body && body.candidates && body.candidates[0] && body.candidates[0].finishReason) || (body && body.promptFeedback && body.promptFeedback.blockReason) || '';
    return { text, reason };
  }
  const d = img.inlineData || img.inline_data;
  return { buffer: Buffer.from(d.data, 'base64'), mime: d.mimeType || d.mime_type || 'image/png', text };
}

async function requestWithRetry(req, { fetchImpl, sleep, log }) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(req.url, req.init);
    if (res.ok) return readJson(res);
    const body = await readJson(res);
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < RETRY_DELAYS_MS.length) {
      const wait = RETRY_DELAYS_MS[attempt];
      log(`  HTTP ${res.status}, retrying in ${wait / 1000}s (${attempt + 1}/${RETRY_DELAYS_MS.length})`);
      await sleep(wait);
      continue;
    }
    throw new ApiError(res.status, apiMessage(body));
  }
}

// ------------------------------------------------------------------ index.html
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function buildIndexHtml(files) {
  const cell = (f, bg) => `<td style="background:${bg}"><img src="${esc(encodeURIComponent(f))}" alt="${esc(f)}"></td>`;
  const rows = files.map((f) => `<tr><th>${esc(f)}</th>${cell(f, '#ffffff')}${cell(f, '#d9d9de')}${cell(f, '#0C0C0F')}</tr>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Generated mascot poses</title>
<style>
body{font:14px system-ui,sans-serif;margin:16px}
table{border-collapse:collapse}
th,td{border:1px solid #888;padding:6px;text-align:center}
th{text-align:left;font-weight:600}
img{width:220px;height:220px;object-fit:contain;display:block}
</style></head><body>
<h1>Generated mascot poses</h1>
<p>The green background is expected. Chroma removal is done later by the repo pipeline, not by this script. Delete the images that are off-model before you upload.</p>
<table>
<tr><th>File</th><th>On white</th><th>On light gray</th><th>On #0C0C0F</th></tr>
${rows}
</table></body></html>
`;
}

function writeIndex(out) {
  const files = readdirSync(out).filter((f) => /^(aida|bog|doe|mii|pip)_[a-z0-9_]+\.(png|jpe?g|webp)$/i.test(f)).sort();
  if (!files.length) return false;
  writeFileSync(path.join(out, 'index.html'), buildIndexHtml(files));
  return true;
}

// ------------------------------------------------------------------ main
const HELP = 'Usage: node gen-poses-standalone.mjs [--in <dir>] [--out <dir>] [--model <name>] [--list-models] [--dry-run] [--limit <n>] [--only <regex>] [--force]';

export async function main(argv, deps = {}) {
  const env = deps.env || process.env;
  const cwd = deps.cwd || process.cwd();
  const log = deps.log || ((s) => console.log(s));
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const fetchImpl = deps.fetch || globalThis.fetch;
  const apiKey = env.GEMINI_API_KEY || '';
  const say = (s) => log(redact(s, apiKey));

  let opt;
  try { opt = parseArgs(argv); } catch (e) { say(`Error: ${e.message}\n${HELP}`); return 2; }
  if (opt.help) { say(HELP); return 0; }

  const inDir = path.resolve(cwd, opt.in || '.');
  const outDir = path.resolve(cwd, opt.out || 'generated-poses');
  const model = opt.model || env.GEMINI_IMAGE_MODEL || DEFAULT_MODEL;

  let rows = allRows();
  if (opt.only) rows = rows.filter((r) => opt.only.test(r.key));
  if (opt.limit) rows = rows.slice(0, opt.limit);

  if (opt.dryRun) {
    say(`Dry run. Model ${model}. Input ${inDir}. Output ${outDir}. No network calls, nothing written.`);
    for (const r of rows) {
      const refs = findReferences(inDir, r.char, r.pose);
      say(`${r.key}: ${refs.length ? refs.map((x) => x.file).join(', ') : 'NO REFERENCE IMAGE FOUND'}`);
      say(`  ${buildPrompt(r.char, r.pose)}`);
    }
    say(`${rows.length} pose(s) planned.`);
    return 0;
  }

  if (!apiKey) {
    say('GEMINI_API_KEY is not set. In PowerShell, set it for this window only:\n  $env:GEMINI_API_KEY = "your key here"');
    return 2;
  }

  if (opt.listModels) {
    try {
      let token = '';
      const names = [];
      for (let page = 0; page < 10; page++) {
        const res = await fetchImpl(`${API_BASE}/models?pageSize=200${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`, { method: 'GET', headers: { 'x-goog-api-key': apiKey } });
        const body = await readJson(res);
        if (!res.ok) throw new ApiError(res.status, apiMessage(body));
        for (const m of body.models || []) if (/image/i.test(m.name || '')) names.push(String(m.name).replace(/^models\//, ''));
        token = body.nextPageToken || '';
        if (!token) break;
      }
      say(names.length ? names.join('\n') : 'No model with "image" in its name is available for this key.');
      return 0;
    } catch (e) { say(`Error${e.status ? ` (HTTP ${e.status})` : ''}: ${e.message}`); return 1; }
  }

  mkdirSync(outDir, { recursive: true });
  const counts = { generated: 0, skipped: 0, failed: 0 };
  let n = 0;
  let aborted = false;
  for (const r of rows) {
    n++;
    const tag = `[${n}/${rows.length}] ${r.key}`;
    const existing = readdirSync(outDir).find((f) => f.toLowerCase().startsWith(`${r.key}.`) && IMAGE_EXT.test(f));
    if (existing && !opt.force) { counts.skipped++; say(`${tag}: skipped (${existing} exists, use --force)`); continue; }
    const refs = findReferences(inDir, r.char, r.pose);
    if (!refs.length) { counts.failed++; say(`${tag}: FAILED, no reference image named "${CHARACTERS[r.char]}*" (png/jpg/jpeg/webp) in ${inDir}. Use --in <folder>.`); continue; }
    const prompt = buildPrompt(r.char, r.pose);
    try {
      const withData = refs.map((x) => ({ ...x, data: readFileSync(x.full).toString('base64') }));
      const req = buildRequest({ model, apiKey, prompt, refs: withData });
      say(`${tag}: requesting with ${refs.map((x) => x.file).join(', ')}`);
      const body = await requestWithRetry(req, { fetchImpl, sleep, log: say });
      const img = extractImage(body);
      if (!img.buffer) { counts.failed++; say(`${tag}: FAILED, no image returned${img.reason ? ` (${img.reason})` : ''}. Text: ${img.text || '(none)'}`); continue; }
      const ext = EXT_FOR_MIME[img.mime] || '.png';
      writeFileSync(path.join(outDir, `${r.key}${ext}`), img.buffer);
      writeFileSync(path.join(outDir, `${r.key}.json`), JSON.stringify({ model, date: new Date().toISOString(), prompt, references: refs.map((x) => x.file) }, null, 2) + '\n');
      counts.generated++;
      say(`${tag}: saved ${r.key}${ext}`);
    } catch (e) {
      counts.failed++;
      const st = e.status;
      say(`${tag}: FAILED${st ? ` (HTTP ${st})` : ''}: ${e.message}`);
      if (st === 400 || st === 401 || st === 403) { say('Stopping: the API rejected the request or the key. Fix that and rerun; finished files are kept.'); aborted = true; break; }
      if (st === 404) { say(`Model "${model}" was not found. Run with --list-models to see what your key can use, then pass --model <name>.`); aborted = true; break; }
    }
  }

  const indexed = writeIndex(outDir);
  say(`\nDone. generated: ${counts.generated}, skipped: ${counts.skipped}, failed: ${counts.failed}. Output folder: ${outDir}`);
  if (indexed) say(`Contact sheet: ${path.join(outDir, 'index.html')}`);
  say(`
Next steps (PowerShell):
  1. Double-click ${path.join(outDir, 'index.html')} to review. Delete the images that look off-model (and their .json files).
  2. Push the folder. Either, from a clone of the repo:
       Copy-Item -Recurse "${outDir}" docs\\assets\\mascots\\generated
       git add docs/assets/mascots/generated
       git commit -m "Add generated mascot poses"
       git push
     or drag the folder into the GitHub web UI (Add file > Upload files) on the repo
     Magicman-jpeg/Database-Occuaid-Modified under docs/assets/mascots/generated/.
  3. After the upload, the maintainer runs the remaining sprite processing from the repo.`);
  if (aborted) return 1;
  return counts.generated === 0 && counts.failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(redact(e && e.message ? e.message : e, process.env.GEMINI_API_KEY)); process.exitCode = 1; });
}
