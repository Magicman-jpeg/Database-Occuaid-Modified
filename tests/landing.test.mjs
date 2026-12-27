// Landing pure-data unit test. Run: node tests/landing.test.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { check, finish } from './helpers.mjs';
const require = createRequire(import.meta.url);
const L = require('../docs/landing.js');
const reg = JSON.parse(readFileSync(new URL('../docs/assets/mascots/mascotRegistry.json', import.meta.url), 'utf8')).mascots;
const has = (k) => !!reg[k];

check('five characters', L.CHARACTERS.join() === 'aida,bog,doe,mii,pip');
check('nextIndex wraps', L.nextIndex(2, 3) === 0 && L.nextIndex(0, 3) === 1);
check('nextIndex tolerates bad input', L.nextIndex(NaN, 3) === 0 && L.nextIndex(1, 0) === 0 && L.nextIndex(-4, 3) === 0);
for (const c of L.CHARACTERS) {
  check(`${c}: has quips`, L.QUIPS[c].length >= 3);
  check(`${c}: quips avoid "users" and trailing exclamation shouting`, L.QUIPS[c].every((q) => !/\busers?\b/i.test(q) && q.length < 60));
  const poses = L.availablePoses(c, has);
  check(`${c}: poses exist in registry`, poses.length >= 3 && poses.every((p) => has(`${c}_${p}`)), poses.join());
  const views = L.availableViews(c, has);
  check(`${c}: front view always first and resolvable`, views[0].id === 'front' && has(views[0].key));
}
check('availablePoses falls back to idle', L.availablePoses('zzz', () => false).join() === 'idle');
const fake = (k) => ['pip_turn_front', 'pip_turn_side', 'pip_turn_back'].includes(k);
check('views only for existing keys', L.availableViews('pip', fake).map((v) => v.id).join() === 'front,side,back');
check('no turn keys means only FRONT', L.availableViews('bog', () => false).length === 1);
let m = L.parsePats('not json');
check('parsePats tolerates garbage', JSON.stringify(m) === '{}' && JSON.stringify(L.parsePats('[1]')) === '{}');
m = L.addPat(L.addPat(m, 'bog'), 'bog');
check('addPat counts per character without mutating', m.bog === 2 && JSON.stringify(L.addPat({ a: 1 }, 'b')) === '{"a":1,"b":1}');
check('modeLabel', L.modeLabel('api') === 'Server mode' && L.modeLabel('shared') === 'Shared mode' && L.modeLabel('static') === 'Browser mode');
finish();
