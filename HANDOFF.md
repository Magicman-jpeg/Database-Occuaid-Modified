# OccuAid handoff

For a teammate or a fresh AI agent who continues the project without the chat history. Facts here were checked against the repo at commit `6343712` (branch `main`). Where something could not be checked, it says so.

## 1. What OccuAid is

OccuAid is a hospital room and bed management system, built for a Database Administration course. It has three staff roles:

| Role | Login username | Main job |
|---|---|---|
| Admitting Staff | `admitting` | Registers patients, checks capacity |
| Supervisor Nurse | `supervisor` | Places, moves and discharges patients |
| Administrative Officer (internal role key `hospital_admin`) | `admin` | Manages rooms, beds, maintenance, staff approvals |

Passwords are in the account table in `README.md` (section "Test accounts"). They are not copied here. All data is simulated. Do not enter real patient data.

### Where it lives and how to get access

| Item | Value |
|---|---|
| Vercel site | https://my-minikit-app-vert.vercel.app |
| GitHub Pages site | https://magicman-jpeg.github.io/Database-Occuaid-Modified/ |
| GitHub repo | `Magicman-jpeg/Database-Occuaid-Modified` (https://github.com/Magicman-jpeg/Database-Occuaid-Modified) |
| Local folder name | `Database-Medicap-Modified` (old project name; the sandbox git remote also uses the old name) |
| Default branch | `main` |
| Health check | `<vercel url>/api/health` |

Access notes:

- The two sites are public. No login is needed to open them. Sign in inside the app with the README accounts.
- The repo owner is the GitHub user `Magicman-jpeg`. Pushing needs write access to that repo. A new environment must authenticate itself (for example `gh auth login`, or the Kiro GitHub integration). No token is stored in the repo and none belongs in any file.
- In the sandbox that built this, `origin` pointed to a Kiro gateway URL for `Magicman-jpeg/Database-Medicap-Modified`, and `gh` used a gateway token from the environment variable `GH_ENTERPRISE_TOKEN`. When checked while writing this file, `gh auth status` reported that token as invalid. The `gh api` status commands in section 6 therefore need a working `gh` login.
- The Vercel project is connected to the GitHub repo and deploys `main` automatically. The Vercel account or team name and the exact project name are not recorded in the repo (the URL prefix `my-minikit-app` suggests the project name; not verified). Ask the owner for Vercel dashboard access if you need settings, logs or storage.
- Upstash Redis (shared storage) is configured through the Vercel dashboard (Storage tab). Whether it is connected on the live site was not verified. Open `<vercel url>/api/health`: `"shared":true` means it is connected, `"shared":false` means it is not. Steps are in `SETUP_GUIDE.md` section 5. Secrets live only in Vercel environment variables.

## 2. Architecture

For how AI agents plan, hand off and verify work on this repo, see [AI_ARCHITECTURE.md](AI_ARCHITECTURE.md) (AI architecture).

The same screens and rules run in three modes.

| Mode | Data lives in | Code | Used for |
|---|---|---|---|
| Static (`store`, default) | The browser (`localStorage`) | `docs/store.js` | GitHub Pages, Vercel without Redis, any static host. Data is per browser. |
| API | SQLite or MySQL | `php/*.php`, `schema.sqlite.sql`, `schema.mysql.sql` | Reference backend for local use (`./start-occuaid.sh`) or a PHP host. Never run on Vercel. |
| Shared | Upstash Redis | `api/handler.js` -> `server/shared-handler.js` (runs `docs/store.js` rules on the server) | The live Vercel site once Redis is connected. All devices see one copy. |

In store mode the app calls `api/health` at start. If the answer has `shared: true`, it switches to shared mode on its own. `docs/config.js` holds `mode: 'store'` and `env: 'demo'`.

What is deployed where:

- **Vercel:** `vercel.json` sets `outputDirectory` to `docs`, no build and no install. It rewrites `/api/:path*` to `api/handler.js` (10 second max, includes `server/**` and `docs/store.js`). It adds security headers and no-cache headers for `/`, `index.html`, `app.js`, `store.js`, `audio.js` and `style.css`. `package.json` pins Node 22.x. `.vercelignore` excludes `.agents`, `tests`, `docs/paper`, `php`, `deploy` and the schemas.
- **GitHub Pages:** serves branch `main`, folder `/docs`. Static mode only.

Key folders and files:

| Path | What it holds |
|---|---|
| `docs/` | The whole front end, no build step (see section 3). Also `docs/paper/` (stale paper files). |
| `docs/assets/mascots/` | Mascot art, registry, fallbacks (section 4) |
| `docs/assets/audio/` | Optional `bgm.mp3` slot (the folder holds no music file today) |
| `php/` | PHP API: `router.php`, `index.php`, `auth.php`, `rooms.php`, `patients.php`, `allocation.php`, `staff.php`, `demo.php`, `validation.php`, `db.php`, `bootstrap.php`, `http.php` |
| `api/handler.js` | Vercel function entry |
| `server/shared-handler.js` | Shared-mode server logic with Redis (REST and TCP clients) |
| `deploy/vercel-php/index.php` | Old PHP entry for Vercel. Not deployed, not used. |
| `tests/` | Node and PHP test suites, E2E, fake Upstash server (section 5) |
| `tools/` | `build_mascot_art.mjs`, `build_mascots.mjs`, `check_mascots.mjs`, `build_erd.py`, `build_download_pack.py`, `build_paper_figures.py`, `build_word_docs.py`, `capture_screenshots.cjs`, `render_svgs.cjs` |
| `database/` | ERD (`ERD.md`, SVG, PNG, draw.io) and `CRUD.md`, generated from the schema files |
| `downloads/` | `OccuAid_GC_Pack.zip` (see `DOWNLOADS.md`) |
| `.kiro/steering/` | Rules for AI agents. `occuaid-brand.md`, `occuaid-v8-final.md`, `agent-autonomy.md`, `agent-orchestration.md` and `agent-lessons.md` are always on; `kit-design-system.md` loads only for `docs/**` work. See Agent toolkit below. |
| `.agents/` | Planner notes per task. Some files are tracked, some are not. Working notes only. |
| Root docs | `README.md` (full behavior and API), `DESIGN.md`, `SETUP_GUIDE.md`, `DOWNLOADS.md`, `DEFENSE_SCRIPT.md`, `PRESENTATION_SCRIPT_6MIN.md` |

### Agent toolkit

Installed from the kiro-kit. Read `AGENTS.md` first; it is the short contract and links to the rest.

| Path | What it holds |
|---|---|
| `AGENTS.md` | The agent contract at the workspace root: scope, gate, publishing rules |
| `.kiro/steering/agent-autonomy.md` | When to act, when to ask, and the secrets rule |
| `.kiro/steering/agent-orchestration.md` | Planner and coder handoff, the OccuAid gates, the no-push ending |
| `.kiro/steering/agent-lessons.md` | Lessons that earlier runs paid for |
| `.kiro/steering/kit-design-system.md` | Design rules for `docs/**` work, plus the deferred design items |
| `.kiro/skills/orchestrate-with-workflows/SKILL.md` | Running multi-step work as a workflow |
| `.kiro/skills/occuaid-design/SKILL.md` | Applying the OccuAid design system to a screen |
| `docs/reference/bryl-minimal-SKILL.md` | Upstream reference copy, MIT attribution intact, excluded from deploy |
| `tools/check.sh` | The gate. `bash tools/check.sh` per commit, `bash tools/check.sh --all` before handover (section 5) |
| `tools/contrast.mjs`, `tools/storage-keys.mjs` | Token contrast and storage-key checks that `check.sh` runs |

## 3. Front end modules (V6 to V8.1)

All are plain scripts in `docs/`, loaded in this order by `docs/index.html`: `config.js`, `store.js`, `audio.js`, `mascots.js`, `fx.js`, `pets.js`, `layout.js`, `landing.js`, `app.js`. Each has a CommonJS guard so Node tests can load it.

| File (+ css) | Global | Owns |
|---|---|---|
| `store.js` | `OccuStore` | Data layer, routes, role checks, placement rules, audit log. Also runs on the server in shared mode. |
| `app.js` (+ `style.css`) | none | Views, routing (hash), sign-in, theme, toasts, polling |
| `layout.js` (+ `layout.css`) | `OccuLayout` | Sidebar, mobile drawer, stage bar tabs, right activity rail, List/Card view toggle |
| `landing.js` (+ `landing.css`) | `OccuLanding` | Sign-in landing layout, telemetry bar, Mascot Gallery (`#gallery`) |
| `pets.js` (+ `pets.css`) | `OccuPets` | Desktop pets for all five characters, one `#pet-root` outside `#app` |
| `fx.js` (+ `fx.css`) | `OccuFx` | Completion burst, checkmark, KPI ticker, hover effects, shake |
| `mascots.js` | `Mascots` | Registry loader, aliases, frames, Bog route pet, fault boundary, `?v=` cache-bust |
| `audio.js` | `OccuAudio` | UI sounds and generated background music |

Browser storage keys:

| Key | Store | Used by |
|---|---|---|
| `occuaid.state` | localStorage | Static-mode data (`store.js`) |
| `occuaid.session` | sessionStorage | Signed-in session in static mode (`store.js`) |
| `occuaid_sid` | HttpOnly cookie | Session in api and shared modes |
| `occuaid_theme` | localStorage | `system`, `light` or `dark` (`app.js`) |
| `occuaid_bgm_enabled` | localStorage | Music preference: unset means ON after the first gesture, `1` on, `0` explicit off (`audio.js`) |
| `occuaid_bgm_vol` | localStorage | Music volume 0 to 1, default 0.6 |
| `occuaid_music` | localStorage | Old music key, migrated once and removed |
| `occuaid.sound.muted` | localStorage | UI sound mute |
| `occuaid_view_mode` | localStorage | `card` or `list` (`layout.js`) |
| `occuaid_rail_open` | localStorage | Activity rail open below 1280px (`layout.js`) |
| `occuaid_pets` | localStorage | `1` (default) or `0`, pets toggle |
| `occuaid_pet_pats_<char>`, `occuaid_pet_pos_<char>` | localStorage | Pet pat count and resting position |
| `occuaid_gallery_pats` | localStorage | Gallery pat counter |
| `occuaid_bog_pats` | localStorage | Bog pats, every 5th fires `bog.resolved` |
| `occuaid_bog_nap` | sessionStorage | Value `1` hides every pet. The E2E and tests set it. |
| `occuaid_lock_user` | localStorage | Remembered username for the sign-in lockout countdown (`app.js`) |

Pets and tests: set `sessionStorage.occuaid_bog_nap = '1'` before the app loads to suppress all pets. Gallery "spawn as desktop pet" (`{ sandbox: true }`) ignores it.

## 4. Mascot art pipeline

- **Originals** are the owner's uploads at the top level of `docs/assets/mascots/` (`*.png`, `*.jpeg`, `*.jpg`, `*.gif`). Never edit, rename or move them.
- **Generated sprites** are in `docs/assets/mascots/art/`: 256x256 transparent WebP, lowest opaque row at Y=236, figure centered on X=128, one connected figure per file. `aida_favicon*` is the exception (`aida_favicon_32.png`, `aida_favicon_180.png`).
- **Build:** `HOME=/projects/sandbox/.chrome-tmp node tools/build_mascot_art.mjs` (needs headless Chromium; `CHROME` and `PLAYWRIGHT_CORE` override paths). Crop rules are the `ART` table at the top of the script.

| Flag | Effect |
|---|---|
| `--verify` | Re-measure written files against the spec, exit 1 on a miss |
| `--contact <png>` | Contact sheet on white, gray and #0C0C0F |
| `--before-after <png>` | Compare previous and new art |
| `--only <regex>` | Rebuild only matching `ART` rows, for example `--only _turn_` |

- **Registry:** `docs/assets/mascots/mascotRegistry.json`, 109 entries (`node tools/check_mascots.mjs` reports 247 files, 0 missing). A top-level `aliases` object maps spec names to real keys (29 entries; the steering file says 27, which predates V8.2). `Mascots.entry(key)` follows one hop only. Real keys beat aliases.
- **Load chain:** WebP, then PNG if the entry has one, then SVG fallback, then an inline placeholder. A missing file never triggers the fault boundary.
- **SVG fallbacks** are generated by `tools/build_mascots.mjs` and live next to the originals as `*_1.svg` and similar.
- **Cache-bust version:** now 3. To ship new art, bump together: `reg.version` in `tools/build_mascot_art.mjs`, `MASCOT_ART_VERSION` in `docs/mascots.js`, and `?v=` on the two favicon links in `docs/index.html`. Also bump the `?v=` on the css and js links. Then rebuild. A test asserts these match.
- **Fit rules:** per-pose `--mf/--mt/--mb/--mx` rules in `docs/style.css` are tuned by hand. If you change a crop, retune that pose. `tests/sprites.test.mjs` fails when a rule no longer fits.
- **Keys still on older sheet or GIF sources** (no new cropped file exists, or the new PNG has an opaque white window panel that shows as a white box on gray and dark backgrounds): `aida_idle`, `bog_idle`, `doe_idle`, `pip_idle` (GIFs), `bog_wave`, `bog_resolved`, `bog_chill`, `bog_peek`, `bog_nap`, `bog_dangle`, `aida_turn_side`, and every `mii_*` key. Full table: `docs/assets/mascots/README.md`, "Where each asset comes from".
- **Generate missing pet poses (AI, optional):** `tools/generate_mascot_poses.mjs` builds `walk_1`, `walk_2`, `nap`, `dangle`, `pat` and `peek` for Aida, Doe, Mii and Pip through the Gemini image API, then feeds them to `build_mascot_art.mjs` (chroma key in `tools/chroma_key.mjs`). Needs internet and `GEMINI_API_KEY` in the shell only; a key pasted into chat must be revoked. Steps, reject list and `pets.js` wiring: `docs/assets/mascots/README.md`, "Generating missing pet poses".
- **Mii** has no new cropped files. Its art comes from `Mii idle.gif` and `Mii character sheet.jpeg`.

## 5. How to run and test

Set up the sandbox first (paths from the earlier agent tasks; they worked when checked):

```
export HOME=/projects/sandbox/.chrome-tmp TMPDIR=/projects/sandbox/.chrome-tmp
export LD_LIBRARY_PATH=/projects/sandbox/.phplib:/inner_container/usr/lib64
export PHP_BIN=/root/.local/share/mise/installs/php/8.4/bin/php
```

Without `LD_LIBRARY_PATH`, PHP fails with "libgd.so.3: cannot open shared object file". A normal machine with PHP 8.4 (`pdo_sqlite`) and Node 20 or later needs none of this.

**Node unit tests** (run from the repo root; counts from a run while writing this file):

| Command | Passed |
|---|---|
| `node tests/store.test.mjs` | 755 |
| `node tests/shared.test.mjs` (fake Upstash, no network) | 286 |
| `node tests/audio.test.mjs` | 92 |
| `node tests/mascot.test.mjs` | 132 |
| `node tests/fx.test.mjs` | 65 |
| `node tests/layout.test.mjs` | 24 |
| `node tests/landing.test.mjs` | 29 |
| `node tests/pets.test.mjs` | 67 |
| `node tests/signin-rule.test.mjs` | 14 |
| `node tests/generate_poses.test.mjs` (offline, mocked fetch) | 58 |
| `HOME=/projects/sandbox/.chrome-tmp node tests/sprites.test.mjs` (needs headless Chromium and `PLAYWRIGHT_CORE`) | 197 |
| `node tools/check_mascots.mjs` | 109 entries, 247 files, 0 missing |
| `node tools/contrast.mjs` | 34 pairs checked, 0 failed, 1 watched (AA 4.5:1) |
| `node tools/storage-keys.mjs` | 17 keys checked, 0 missing |
| `python3 tools/build_erd.py --check` | 10 tables, 80 columns, 10 relationships, 90 CRUD statements |

Some of these scripts print "(SQLite)" in the summary line. That is a shared label, not a sign they used PHP.

**PHP suite** (starts its own PHP servers on ports 8000 and up, uses throwaway SQLite files):

```
bash tests/run-php-tests.sh
```

Last run: ALL SUITES PASSED. rbac 133, validation 73, workflow 263, rooms-admin 64, reset 23, demo-seed 67, audit 49, staff 129, plus the policy, demo-reset, schema and staff-migration PHP scripts.

**Browser E2E** `tests/e2e.browser.cjs` (headless Chromium, takes a few minutes, waits out a 30 second lockout):

| Variable | Meaning |
|---|---|
| `MODE` | `static` (default), `api` or `shared` |
| `BASE_URL` | Site root with a trailing slash, for example `http://127.0.0.1:8471/` |
| `PLAYWRIGHT_CORE` | Path to `playwright-core` |
| `CHROME` | Chromium binary (default is a sandbox path) |
| `SHOTS` | Screenshot folder (default is a sandbox path) |

Start the server for each mode, then run the E2E in the same shell call (background processes are killed between sandbox calls):

| Mode | Start server | Expected passes |
|---|---|---|
| static | `$PHP_BIN -S 127.0.0.1:8471 -t docs` | Measured on this branch: 372 passed, 3 to 4 failed (376 checks). Measured on `main` in a worktree with the same env: 370 passed, 3 failed (373 checks). Failures on both: S4 lockout and S9 tactile group exceptions (`page.click` waiting for `#login-submit`). The V8 drawer checks ("under 1024px the nav is a drawer", "Escape closes the drawer") failed on one or both runs and look timing dependent (both runs shared the machine). |
| api | `OCCUAID_ENV=demo OCCUAID_DB=/tmp/e2e.db $PHP_BIN -S 127.0.0.1:8472 php/router.php` (empty database) | 411 |
| shared | `PORT=8473 node tests/shared-server.mjs` (Node wrapper around `server/shared-handler.js` with a fake Redis) | 427 |

Example: `PLAYWRIGHT_CORE=/inner_container/opt/toolchains/.nvm/versions/node/v24.24.0/lib/node_modules/@playwright/mcp/node_modules/playwright-core BASE_URL=http://127.0.0.1:8471/ MODE=static node tests/e2e.browser.cjs`

Static E2E comparison (real `playwright-core` from the mcp toolchain, `main` run in a temporary worktree, now removed): the S4 and S9 failures reproduce on `main`, so this branch did not cause them. The earlier 406 count is not reachable in this sandbox on either branch: each failed group throws and skips the rest of its checks (about 30 checks), and that is the 372 vs 406 gap. The api (411) and shared (427) numbers were not re-run. The cause of the `#login-submit` timeout in this sandbox is not diagnosed. See also `AI_ARCHITECTURE.md` for the agent workflow.

**Playwright:** real `playwright-core` exists in the sandbox at `/inner_container/opt/toolchains/.nvm/versions/node/v24.24.0/lib/node_modules/@playwright/mcp/node_modules/playwright-core`; set `PLAYWRIGHT_CORE` to that folder (and `CHROME` if the browser is elsewhere). `tests/sprites.test.mjs` falls back to `/projects/sandbox/.pw/playwright-core`, which no longer exists, so `PLAYWRIGHT_CORE` must be set explicitly or the suite cannot launch a browser. The old CDP shim at `/projects/sandbox/.pw/playwright-core` (outside the repo, not committed) is no longer needed. A new environment needs `npm i playwright-core`.

## 6. Deploy and release flow

1. Commit on a branch, push, merge to `main` (or push to `main`).
2. Vercel builds `main` automatically (no build command; it publishes `docs/` and the function).
3. GitHub Pages rebuilds from `main` `/docs` automatically.
4. Check status (needs a working `gh` login):

```
gh api repos/Magicman-jpeg/Database-Occuaid-Modified/commits/main/status
gh api repos/Magicman-jpeg/Database-Occuaid-Modified/pages/builds/latest
```

   Look for `state: success` on the first and `status: built` on the second. Then open `<vercel url>/api/health` and reload the site with Ctrl+Shift+R.
5. **Cache-bust strings in `docs/index.html`** to bump when you change a file: `?v=20260101a` on `style.css`, `layout.css`, `landing.css`, `pets.css`, `fx.css`, `audio.js`, `mascots.js`, `fx.js`, `pets.js`, `layout.js`, `landing.js`, `app.js`; `?v=20250603a` on `store.js`; `?v=4` on the favicon links (mascot art version, see section 4).
6. Known sandbox behavior: `git push` can fail once with a 403 tunnel error. Retry and it succeeds.

## 7. Decisions and constraints to keep

- One accent: Clinical Status Blue (`#2563EB` light, `#3B82F6` dark). Green, amber, orange and red are allowed only as semantic condition colors, never decoration, always with icon and text. This is a documented exception.
- Essential text uses `--gray-6` (`#737373` light, `#A0A0A8` dark) or darker. `--gray-5` is only for placeholder and disabled text. This is the project rule ("gray 500 minimum", the 500 step in the gray scale). The repo docs do not state it in those words, so check `DESIGN.md` section 1 before relying on it. Text must meet WCAG AA (4.5:1). Mono labels are 11px or larger. Status badges carry text and an icon, never color alone.
- API and server error strings must not change. Tests assert them (PHP, store and shared suites).
- Keep every existing DOM id and `data-` attribute. Tests and the E2E depend on them. Button text is ALL CAPS through CSS `text-transform`, not by editing source strings.
- No GitHub links in the site UI (`docs/index.html`, `app.js`). Links to GitHub are fine in repo docs such as `DOWNLOADS.md`.
- All times use Asia/Manila.
- Duolingo material is a voice reference only: playful, short, never "users" (say staff, patients), errors never blame. It is not a palette or layout reference.
- Pets never block clicks: `#pet-root` is `pointer-events: none`, sprites `auto`, z-index 35. Modals and drawer sit at 50 and up, toast at 70.
- The sign-in page shows no invented numbers: only data mode, online state, the Asia/Manila clock and "Sign in to see live capacity".
- No mascots inside tables, forms in progress or room data. The site must work with no network.
- Originals in `docs/assets/mascots/` (top level) are read only.
- One documented em dash exception in copy: the Bog fault line "Something broke—no worries, we're fixing it."
- Never run `OCCUAID_ENV=demo` on a real hospital server. It enables Reset Demo Data and Load Simulated Data.

## 8. Known limits and open items

- The MySQL schema (`schema.mysql.sql`) and its code path were never run against a real MySQL server. All PHP tests use SQLite.
- Live Vercel and real Upstash were only tested against local fake Upstash servers (`tests/fake-upstash.mjs`, `tests/shared-server.mjs`). The first real connection is the owner's own test.
- No user acceptance testing. Response times were not measured.
- GitHub Pages data is per browser. It never syncs.
- The Google Drive sound folder was inaccessible (403). Music is generated in code. An optional `docs/assets/audio/bgm.mp3` is picked up if added (the folder has no such file now).
- The paper (`docs/paper/`) and `paper-screenshots/` predate the V6+ UI and are stale. Recapture with `tools/capture_screenshots.cjs` if wanted.
- Doe cropped sprites are cut flat at the torso (the owner's crop; accepted).
- Other cosmetic blemishes are listed in `docs/assets/mascots/README.md`.
- `.agents/` holds planner working notes. Some files are tracked, some are not.
- The E2E check S5 "pediatric room types appear" failed once earlier and passed on rerun. Rerun before treating it as a regression.
- Hover-peek has a sprite only for Bog (`bog_peek`).
- The Bog offline screen for a fully failed fetch (status 0) is not wired.
- Sign-in is client-side in static mode, so role checks guard screens, not data.

## 9. Suggested next steps

1. Confirm in the Vercel dashboard that Upstash is connected, then test two real devices against `<vercel url>/api/health` and a shared admission.
2. Install real Playwright and rerun all three E2E modes. Record the totals.
3. Run the MySQL schema and the PHP suite against a real MySQL 8 server.
4. Recapture paper screenshots and rebuild the paper with the V6+ UI.
5. Add `docs/assets/audio/bgm.mp3` if the owner supplies music.
6. Add peek sprites for Doe, Mii and Pip, and wire the Bog offline screen for status 0.
7. Run a short user test with staff and write down the findings.

## 10. Polish pass notes (audio, mascots, pets, sign-in)

- Music is ON by default after the first user gesture. A saved `0` stays off. While the browser blocks audio, a status hint "Tap anywhere to start music" shows next to the toggle (the sidebar reserves that line so controls never shift).
- Pet tray `#pet-tray` (bottom left, offset by the 14rem rail, 44px targets, hidden below 1024px): spawn or dismiss Aida, Bog, Doe, Mii, Pip.
- Sign-in shows the rule hint `#login-rule-hint` (5 wrong tries pause sign-in for 30 seconds, password rule) and the Aida Hospital Cross (`aida_emblem`) beside the mark.
- Dark mode mascots use baked die-cut sticker art in `art/*_sticker.webp` (white band plus dark ring, see `docs/assets/mascots/README.md`). The light/dark swap is done in `docs/mascots.js`. A missing sticker falls back to the plain sprite with the CSS outline `.mascot--nosticker` in `docs/style.css`. The old layered drop-shadow outline on `#pet-root .mascot` was removed from `docs/pets.css`.
- Pets keep off buttons, links and text with the safe-position helpers in `docs/pets.js` (resting and roaming lanes).
- AI-generated extra pose frames were NOT produced: the sandbox network blocked the Google API. Aida, Doe, Mii and Pip pets still reuse their idle frames.
- `.auth-aux .button` can shrink and wrap, so REGISTER STAFF ACCOUNT fits the card at 320px.
