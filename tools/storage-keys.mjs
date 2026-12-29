// tools/storage-keys.mjs - the one rule salvaged from the kit's content-integrity.md:
// browser storage keys stay stable across redesigns. HANDOFF.md section 3 is the documented
// list; a redesign that renames a key silently drops every staff member's saved preference.
// Exits non-zero when a documented key no longer appears in the shipped front end.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readdirSync(join(ROOT, 'docs'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync(join(ROOT, 'docs', f), 'utf8'))
  .join('\n');

// HANDOFF.md section 3, "Browser storage keys". Prefix entries cover per-character keys.
const KEYS = [
  'occuaid.state', 'occuaid.session', 'occuaid_theme',
  'occuaid_bgm_enabled', 'occuaid_bgm_vol', 'occuaid_music', 'occuaid.sound.muted',
  'occuaid_view_mode', 'occuaid_rail_open', 'occuaid_pets',
  'occuaid_pet_pats_', 'occuaid_pet_pos_',
  'occuaid_gallery_pats', 'occuaid_bog_pats', 'occuaid_bog_nap', 'occuaid_lock_user',
];
// The session cookie is server side, not in docs/*.js.
const SERVER = [['occuaid_sid', 'server/shared-handler.js']];

let missing = 0;
for (const k of KEYS) {
  if (src.includes(k)) { console.log(`   ok    ${k}`); continue; }
  missing++; console.log(`   FAIL  ${k} is documented in HANDOFF.md section 3 but absent from docs/*.js`);
}
for (const [k, file] of SERVER) {
  if (readFileSync(join(ROOT, file), 'utf8').includes(k)) { console.log(`   ok    ${k} (${file})`); continue; }
  missing++; console.log(`   FAIL  ${k} absent from ${file}`);
}
console.log(`storage-keys: ${KEYS.length + SERVER.length} keys checked, ${missing} missing`);
process.exit(missing ? 1 : 0);
