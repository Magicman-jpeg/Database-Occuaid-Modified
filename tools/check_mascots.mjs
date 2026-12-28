#!/usr/bin/env node
// Reports mascot files (art, stickers and SVG fallbacks) named in docs/assets/mascots/mascotRegistry.json that are missing from docs/.
// Exit code 1 when anything is missing. Run: node tools/check_mascots.mjs
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const DOCS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const reg = JSON.parse(readFileSync(path.join(DOCS, 'assets', 'mascots', 'mascotRegistry.json'), 'utf8')).mascots || {};
const files = new Set();
for (const e of Object.values(reg)) [e.src, ...(e.frames || []), e.fallback, ...(e.fallbackFrames || []), e.sticker, ...(e.stickerFrames || [])].forEach((f) => f && files.add(String(f).replace(/^\/+/, '')));
const missing = [...files].filter((f) => !existsSync(path.join(DOCS, f))).sort();
for (const f of missing) console.log(`missing: docs/${f}`);
console.log(`${Object.keys(reg).length} registry entries, ${files.size} files, ${missing.length} missing`);
process.exit(missing.length ? 1 : 0);
