# Mascot artwork

The mascots on the site are the owner's own artwork, uploaded to this folder. `tools/build_mascot_art.mjs` cuts them into
web assets in `art/` (V7.1 sprites, see "Sprite spec" below) and points `mascotRegistry.json` at them. The uploaded originals are only read: never rename, move or edit them.

The in-house SVGs in this folder (from `tools/build_mascots.mjs`) are kept as the fallback. Each registry entry has:

- `src` and, for animations, `frames` (3 WebP files from `art/`)
- `fallback` and `fallbackFrames`: the matching SVG

The loader in `docs/mascots.js` tries the WebP, then `.png` if the entry has a `png` key, then the SVG, then an inline
placeholder with the character's initials. A file that fails to load never triggers Bog's fault boundary.

## Sprite spec (V7.1)

Every sprite in `art/` except `aida_favicon*` follows one contract, so all mascots stand on the same ground line and
swap without jumping:

- 256x256 px, transparent WebP, written with `canvas.toDataURL('image/webp', 1.0)`. Quality 1.0 is not truly lossless:
  canvas cannot encode lossless WebP.
- Ground anchor: the lowest opaque row (alpha 16 or more) is Y=236, which leaves 20 px of transparent padding at the
  bottom. Nothing is opaque at row 237 or lower.
- Horizontal center: the figure's bounding box is centered on X=128.
- Fit: the figure is scaled to fit inside 232x220 px, then placed on the anchor.
- One figure per file: only the largest 8-connected opaque island is kept (alpha under 16 ignored). A row can set
  `dilate: N` in the `ART` table to grow the mask by N px before labeling, so a part joined by a thin gap (ear tip,
  flipper, tail) stays. No panel uses it today: every needed part is already attached to the body, so nothing is
  dilated. The option stays available.
- `aida_favicon` is the exception: a centered square head crop in WebP, plus `aida_favicon_32.png` and
  `aida_favicon_180.png`. It has no ground anchor.

CSS accounts for the padding: the mascot images in `docs/style.css` are sized and offset for about 20 px of transparent
space at the bottom and about 12 px on each side, so the visible figure sits on the intended baseline.

### Cutting rules

Two kinds of source exist.

**New cropped PNGs** (most poses): one pose per file, an opaque white panel. Their ART rows use `rect [0,0,2000,2000]`,
`inset: 0` and `bottomTrimPct: 0`, so the whole file is used. Cards, borders, captions, badges, window bars and floor
shadows are removed before the island step: the row option `card: N` finds the card bounding box, whitens N px inside it,
and whitens the caption strip below its top rule; `erase` rects (2000 px coordinates) remove stray lines (`bog_walk` ground
line). Then the near-white background is flood-filled from the border (tolerance about 28; fill enclosed by the outline stays).
The user's own crop may cut a figure flat at the torso (the Doe cards); that is accepted.

**Old sheet and GIF sources** (kept keys, see the table): crop the panel, cut the bottom caption (`bottomTrimPct` about
14%), inset each cell by about 2.5% (`inset`), then flood-fill as above.

In both cases the largest 8-connected island is kept (with `dilate` where a row sets it; none do), then scaled and placed
per the spec. A row overrides `bottomTrimPct`, `inset`, `card` or `erase` in the `ART` table of the build script.

### Parts dropped by the largest-island rule

Parts that are not connected to the main figure are removed (floating sparkles, stray text, a detached prop). Details are
listed per panel in the trailing comment of each `ART` row in `tools/build_mascot_art.mjs`. Summary: confetti (aida, bog,
doe and mii celebrate poses), "?" and "!" marks and badges (aida_confused, aida_error, bog_error, bog_crash, the PATCHED
badge), steam and cups (bog_chill), "z z" (bog_nap), window-bar dots (bog_dangle), a detached UI tile (mii_wave) and motion
dashes (pip_celebrate) are dropped. Attached props stay: party popper and hat, magnifying glass, cable ends, bed, title
bar under bog_nap.

Safeguard: the build prints the dropped area per panel and exits 1 when a panel drops more opaque pixels than its
`maxDropPx` (default 300, set per row to the expected loss plus about 20%). A lost limb is far larger than debris, so it
trips the check. `tests/sprites.test.mjs` also requires at least 6000 opaque pixels per sprite (the smallest real one has
12584).

### style.css compensation

The per-pose `--mf/--mt/--mb/--mx` rules in `docs/style.css` (the `.mascot[src*="art/..."]` block) are tuned to the layout
box of the earlier tight crops, so they are not generated from the art alone. If you change a crop, rebuild, then re-tune
that pose's rule. `tests/sprites.test.mjs` recomputes from the decoded sprite where the figure falls in its box and fails
when a rule no longer fits (not centered, feet off the box bottom, head off the box top, or a missing rule).

Cache: the WebP files keep their names on disk. The loader appends `?v=<version>` to every URL under
`assets/mascots/art/` (the registry's `version`, now 4) and fetches the registry as `mascotRegistry.json?v=4`, so a
browser or CDN copy of old art or an old registry is not reused. SVG fallbacks and registries without a `version` get no
query. To ship new art, bump the version in three places together: `reg.version` in `tools/build_mascot_art.mjs` (the
script rewrites the registry and keeps the number), `MASCOT_ART_VERSION` in `docs/mascots.js`, and the `?v=` on the two
favicon links in `docs/index.html`. Bump the `?v=` on the css and js links in `docs/index.html` too. Then rebuild.

## Rebuilding

The build needs headless Chromium only (no npm packages). All image work runs in the page: canvas `drawImage` crops,
WebCodecs `ImageDecoder` for GIF frames, an edge flood-fill that removes near-white and light-gray pixels connected to
the crop border (so white fur, bellies and nurse caps inside the outline stay), a 1 px feathered edge, and
`toDataURL('image/webp', 1.0)`.

```
HOME=/projects/sandbox/.chrome-tmp node tools/build_mascot_art.mjs [--contact path/to/contact-sheet.png] [--verify] [--before-after path/to/compare.png]
node tools/build_mascots.mjs   # optional: rewrites the SVGs; entries that point at art/ keep it, SVG becomes the fallback
node tests/sprites.test.mjs    # checks every sprite against the spec (needs headless Chromium, no server)
node tools/check_mascots.mjs   # lists registry files (art and fallbacks) missing from docs/ (exit 1 if any)
```

Env overrides: `CHROME` (Chromium binary), `PLAYWRIGHT_CORE` (playwright-core path). Crop rectangles live in the `ART`
table at the top of the build script, one row per asset, with the source file and panel. To change a crop, edit its
row and rebuild. `--contact` writes every output on white, mid-gray and #0C0C0F for review. `--verify` re-measures the written files
against the spec and exits 1 on a miss. `--before-after` writes a comparison of the previous art and the new art.
`tests/sprites.test.mjs` runs the same checks independently: 256x256, transparency, lowest opaque row 236 (+-1), nothing
opaque from row 237, bbox center X 128 (+-6), exactly one 8-connected island, and 256x256 for every non-favicon
registry `src` and `frames` entry. It also self-tests its checker on synthetic images.

Animations play as a ping-pong (1, 2, 3, 2) at 8 FPS and freeze on frame 1 under `prefers-reduced-motion`. Idle keys
use 3 frames spread across the character's GIF. A pose with one panel on the sheet gets 3 frames of the same crop with a
small squash and stretch; the CSS bob and tilt add the rest. Setting `data-mascots="off"` on `<html>` hides every mascot
and keeps the emblem.

## Generating missing pet poses (AI, optional)

`tools/generate_mascot_poses.mjs` asks the Gemini image API for the desktop-pet frames Aida, Doe, Mii and Pip lack (Bog has his own): `walk_1`, `walk_2`, `nap`, `dangle` (held while dragged), `pat` (happy when petted) and `peek`. Keys are `<character>_<pose>`, for example `aida_walk_1`, `aida_nap`, `aida_dangle`. The "happy" pose is `pat` because `pip_happy` is already a different registry key. Each request sends the owner's reference art (looked up in this folder, then the repo root; a missing file is skipped with a message) plus a prompt that keeps the character on-model, one full-body figure, a flat `#00FF00` background, no text and no shadow.

**Prerequisites:** Node 20 or later (built-in `fetch`), internet access to `generativelanguage.googleapis.com`, a `GEMINI_API_KEY` from Google AI Studio, and headless Chromium plus the `playwright-core` module for the sprite step and the contact sheet. The script looks for Chrome or Edge in the usual Windows, macOS and Linux places and for `playwright-core` next to the repo. Otherwise set `CHROME` and `PLAYWRIGHT_CORE` (below). It checks this before the first API call, so a missing browser costs nothing.

**Key safety:** the script reads the key only from the `GEMINI_API_KEY` environment variable, sends it only in the `x-goog-api-key` header, never writes or prints it, and scrubs it from error text. Never put it in a file, a commit or a chat. A key that was pasted into chat or a ticket must be revoked in AI Studio and replaced.

Default model: `gemini-3.1-flash-image`. Override with `--model <name>` or `GEMINI_IMAGE_MODEL`. If the API answers 404, the model name is not available to your key: run `--list-models` and pass one of the listed names with `--model`.

Setup, PowerShell (values last for this window only):

```
$env:GEMINI_API_KEY = "your key"                 # do not add it to $PROFILE, a .env file or a script
$env:CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"   # or Edge: ...\Microsoft\Edge\Application\msedge.exe
npm install playwright-core --prefix "$env:USERPROFILE\pw"                 # once, installs outside the repo
$env:PLAYWRIGHT_CORE = "$env:USERPROFILE\pw\node_modules\playwright-core"
```

Setup, bash:

```
export GEMINI_API_KEY=...                       # this shell only; do not add it to a profile or .env
export CHROME=/path/to/chrome PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core
```

Commands, in order (same on both shells; `--contact` takes any path, such as `C:\Users\me\poses.png`, and creates missing folders):

```
node tools/generate_mascot_poses.mjs --list-models
node tools/generate_mascot_poses.mjs --dry-run                       # prints every request and prompt, calls nothing
node tools/generate_mascot_poses.mjs --limit 1 --contact poses.png   # cheap trial: one pose, end to end
node tools/generate_mascot_poses.mjs --contact poses.png --verify    # the full 24 (existing raw files are skipped)
#   review poses.png (white, gray and #0C0C0F columns, each cell labelled with the pose key), reject bad frames (below)
node tools/generate_mascot_poses.mjs --process-only --contact poses.png --verify
node tools/build_mascot_stickers.mjs
node tools/check_mascots.mjs
#   bump the version (below), then run the tests
node tests/generate_poses.test.mjs && node tests/mascot.test.mjs && node tests/pets.test.mjs
HOME=/projects/sandbox/.chrome-tmp node tests/sprites.test.mjs
```

`--contact <path>` is one command: it generates the poses, runs the sprite step and writes the sheet to exactly that path. The sheet covers every raw file already in `generated/` that matches `--only` (so poses from an earlier run appear too, and a rerun with nothing new to generate still produces the sheet). With nothing to show it exits 1. At the end the script prints `contact sheet: <path>` and `poses: N generated, N skipped, N failed`. It exits non-zero when every pose failed or the API stopped the run. The sprite step also writes the new sprites into `docs/assets/mascots/art/` and `mascotRegistry.json`; review them with `git status` and `git checkout` them if you only wanted a look.

Useful flags: `--only <regex>` (for example `--only '^pip_'` or `walk`), `--limit <n>` (generate at most n poses; poses that are skipped because a raw file exists do not count), `--model <name>` or env `GEMINI_IMAGE_MODEL` (default `gemini-3.1-flash-image`), `--out <dir>` (raw files, default `docs/assets/mascots/generated/`), `--force` (overwrite raw files; without it existing files are never touched), `--no-process`.

**What happens:** raw images and a `<key>.json` sidecar (model, date, prompt) go to `generated/`. The sprite step is `tools/build_mascot_art.mjs`, reused instead of a second cropper. It now also reads `generated/*.json` as extra `ART` rows with `chroma: true`: `tools/chroma_key.mjs` removes the green (edge flood-fill, near-pure-green holes, un-mixing and despill of the 2 px edge) and the existing largest-island, bbox, 232x220 fit, Y=236 anchor, X=128 centering and WebP steps do the rest. Registry entries get `provenance: "ai-generated, <model>, <date>"`, and `<char>_walk` (frames `walk_1`, `walk_2`) is added when both walk frames are built together. Commit the accepted raw files in `generated/`: a full `build_mascot_art.mjs` run rebuilds the generated sprites from them (and from nothing else).

**Rejecting a bad frame:** add its key (for example `doe_nap`) on a line of `docs/assets/mascots/generated/rejects.txt` (`#` starts a comment). Rejected keys are not requested again and the sprite step skips them. To regenerate one, remove its line and run with `--only '^doe_nap$' --force`. Edit the file, then run `--process-only` to rebuild without calling the API. Delete the rejected sprite from `art/` and its registry entry if it was already built.

**Cost and quota:** one image per pose, 24 requests for a full run, each carrying 1 to 2 reference images. Image models are billed per image and may be limited on the free tier. A 429 is retried up to 3 times with 2, 4 and 8 second waits, then the run stops and keeps what it finished. A 400, 401 or 403 stops at once and prints the HTTP status and API message. Costs and model names change: check AI Studio before a full run. The model list API does not report output modalities, so `--list-models` judges "image-capable" by the model name.

**After the art is accepted:** bump the cache version in three places together (`reg.version` in `tools/build_mascot_art.mjs`, `MASCOT_ART_VERSION` in `docs/mascots.js`, `?v=` on the favicon links in `docs/index.html`) and the `?v=` on the css and js links there. `docs/pets.js` is not wired by the script and does not fall back by key name: `walkKey(p)` returns `bog_walk` for Bog and `<character>_idle` for everyone else, and only Bog swaps to `bog_dangle` while dragged. To use the new frames, change `walkKey` to return `p.character + '_walk'`, and the drag start (`if (p.character === 'bog') setSprite(p, 'bog_dangle')`) to `setSprite(p, p.character + '_dangle')`. `<char>_nap`, `<char>_pat` and `<char>_peek` have no caller yet. Update `tests/pets.test.mjs` if it asserts the old keys, and retune the `docs/style.css` fit rules if `tests/sprites.test.mjs` reports a pose.

## Aliases (V8.1)

`mascotRegistry.json` has a top-level `aliases` object that maps spec names to real registry keys. `Mascots.entry(key)`
resolves one hop (an alias of an alias is not followed), and `render` and `hydrate` go through `entry()`, so
`data-mascot="doe_form_check"` shows `doe_error`. A real key always wins over an alias of the same name. Spec names
that are already real keys (`aida_available`, `bog_error`, `bog_patched`, `bog_resolved`, `bog_peek`, `bog_chill`,
`bog_walk`, `bog_nap`, `bog_dangle`, `bog_crash`) are not listed. `aida_empty_bed` points at `aida_empty_1`. V8.2 retargeted `doe_form_check`, `doe_missing_field`, `doe_intake` and `pip_sanitized` to the new
`doe_error`, `doe_ready` and `pip_happy` keys, and added `doe_room_rates` and `doe_reviewing` (both to `doe_rates`). Helpers: `Mascots.aliases()` (a copy), `Mascots.keys()`, `Mascots.character(key)`.
`tests/mascot.test.mjs` checks that every target exists in the registry and on disk and that no alias chains.

| Alias | Target |
|---|---|
| `aida_celebrating` | `aida_celebrate` |
| `aida_cross` | `aida_emblem` |
| `aida_empty_bed` | `aida_empty_1` |
| `aida_hero` | `aida_idle` |
| `aida_overworked` | `aida_confused` |
| `bog_alert` | `bog_crash` |
| `bog_available` | `bog_wave` |
| `bog_debugging` | `bog_404` |
| `bog_triage` | `bog_404` |
| `doe_admitted` | `doe_celebrate` |
| `doe_bed_assigned` | `doe_wave` |
| `doe_escort` | `doe_wave` |
| `doe_reviewing` | `doe_rates` |
| `doe_room_rates` | `doe_rates` |
| `doe_form_check` | `doe_error` |
| `doe_intake` | `doe_ready` |
| `doe_missing_field` | `doe_error` |
| `mii_floorplan` | `mii_wave` |
| `mii_overview` | `mii_idle` |
| `mii_rerouting` | `mii_confused` |
| `mii_surge_resolved` | `mii_celebrate` |
| `mii_ward_clear` | `mii_wave` |
| `mii_ward_full` | `mii_confused` |
| `pip_checklist` | `pip_inspect` |
| `pip_maintenance` | `pip_error` |
| `pip_ready` | `pip_wave` |
| `pip_sanitized` | `pip_happy` |
| `pip_sensor_check` | `pip_confused` |
| `pip_turnover_done` | `pip_celebrate` |

## Turnaround sprites (V8.1)

Key pattern: `<char>_turn_front`, `<char>_turn_three_quarter`, `<char>_turn_side`, `<char>_turn_back`. A view is
registered only if the character's sheet really has that panel. All five sheets (Aida, Bog, Doe, Mii, Pip) have all four
panels, so there are 20 turnaround sprites and no character is missing a view.

| Character | Source | Views |
|---|---|---|
| Aida | Aida Front View, 3-4 Profile, Back view PNGs; side from Aida character sheet.jpeg | front, three_quarter, side, back |
| Bog | Bog Front view, 3-4 View, Side Profile, Back View PNGs | front, three_quarter, side, back |
| Doe | Doe Front View, 3-4 View, Side Profile, Back View PNGs | front, three_quarter, side, back |
| Mii | Mii character sheet.jpeg | front, three_quarter, side, back |
| Pip | Pip Front View, 3-4 View, Side Profile, Back View PNGs | front, three_quarter, side, back |

They follow the V7.1 sprite spec (256x256, ground anchor Y=236, one island) and each has an SVG fallback (`aida_available.svg`
for Aida, the `<char>_idle_1.svg` for the others). They are gallery art: no `.mascot` rule in `style.css` exists for them, so
`tests/sprites.test.mjs` exempts `_turn_` sprites from the `--mf/--mt/--mb/--mx` fit check only. `Mascots.turnaround(char)`
returns `[{view, key}]` for the views present in the registry, in front, three_quarter, side, back order, and the gallery
(`docs/landing.js`) renders one button per entry.

Build only these rows, without touching existing art: `HOME=/projects/sandbox/.chrome-tmp node tools/build_mascot_art.mjs --only _turn_`
(`--only <regex>` filters `ART` rows by key).

## Pet layer notes (V8.1)

The desktop pet layer is `docs/pets.js` and `docs/pets.css` (`window.OccuPets`). It draws from this registry (`bog_walk` for
Bog's stroll, `<char>_idle` for everyone else) and keeps one `#pet-root` on `document.body`, outside `#app`.

- All five characters can spawn: `OccuPets.spawn(char)`. The gallery's SPAWN AS DESKTOP PET uses `{ sandbox: true }`, which
  ignores the nap key, the toggle and the 1024px gate, and still obeys reduced motion.
- Sprites are 72px. The container is `pointer-events: none`, sprites are `auto`, z-index 35. Pets stay out of tables and
  forms: they roam the bottom edge and snap to a viewport edge when dropped.
- Storage: `occuaid_pets` (`1` or `0`), `occuaid_pet_pats_<char>`, `occuaid_pet_pos_<char>`. Gallery pats use
  `occuaid_gallery_pats`. `occuaid_bog_pats` is unchanged and Bog pats go through `Mascots.pat()`, so every fifth pat
  still fires `bog.resolved`.
- `sessionStorage occuaid_bog_nap = 1` hides every pet (the E2E contexts set it). `data-mascots="off"` on `<html>` still
  hides all mascots.
- The existing route-spawn Bog (`button.bog-pet`, 20% chance, diagnostics drawer) in `docs/mascots.js` is separate and
  unchanged. The role pet follows the signed-in role: Doe (Admitting Staff), Mii (Supervisor Nurse), Pip (Administrative
  Officer).
- Hover-peek uses `<char>_peek` keys through `.peek-slot[data-peek-mascot]`. Only `bog_peek` exists today, so other
  characters have no peek sprite.

## Where each asset comes from

| Registry keys | Source file and panel |
|---|---|
| `aida_idle`, `aida_idle_1`..`_3` | Aida idle.gif, frames 0/10/20 (kept old, GIF) |
| `aida_available` | Aida Happy Available.png |
| `aida_confused` | Aida Confused Overworked.png |
| `aida_error` | Aida Error State.png |
| `aida_celebrate` | Aida Celebrating Shift Done.png |
| `aida_emblem` | Aida Holding Hospital Cross.png |
| `aida_empty`, `aida_empty_1`..`_3` | Aida Empty State.png |
| `aida_wordmark` | Aida Front View.png |
| `aida_favicon` | Aida.png, head (unchanged) |
| `aida_turn_front`, `_three_quarter`, `_back` | Aida Front View.png, Aida 3-4 Profile.png, Aida Back view.png |
| `aida_turn_side` | Kept old: Aida character sheet.jpeg crop (no side PNG exists) |
| `bog_idle`, `bog_idle_1`..`_3` | Bog.gif, frames 0/5/15 (kept old, GIF) |
| `bog_wave`, `bog_wave_1`..`_3` | Kept old: Bog expression sample sheet, 01 HAPPY / AVAILABLE. Bog Front view.png holds a book and does not wave |
| `bog_resolved`, `bog_resolved_1`..`_3` | Kept old: Bog expression sample sheet, 04 CELEBRATING / RESOLVED |
| `bog_error`, `bog_error_1`..`_3` | Bog Error System Down.png |
| `bog_404`, `bog_404_1`..`_3` | Bog Debugging Inspecting.png |
| `bog_crash`, `bog_crash_1`..`_3` | Bog Startled Sudden Crash.png |
| `bog_patched`, `bog_patched_1`..`_3` | Bog Fixed Patched.png |
| `bog_walk`, `bog_walk_1`..`_3` | Bog Desktop pet Walking.png (ground line erased) |
| `bog_peek` | Kept old: Bog character sheet, panel 04 EASTER EGG / PEEKING. The new PNG keeps an opaque white window panel that shows as a white box on gray and dark backgrounds |
| `bog_nap`, `bog_nap_1`..`_3` | Kept old: Bog character sheet, panel 08 DESKTOP PET / NAPPING (same white panel reason) |
| `bog_dangle` | Kept old: Bog character sheet, panel 09 DESKTOP PET / DANGLING (same white panel reason) |
| `bog_chill` | Kept old: Bog character sheet, panel 05 EASTER EGG / CHILLING (no new PNG) |
| `bog_turn_front`, `_three_quarter`, `_side`, `_back` | Bog Front view.png, Bog 3-4 View.png, Bog Side Profile.png, Bog Back View.png |
| `doe_idle`, `doe_idle_1`..`_3` | Doe.gif, frames 0/10/20 (kept old, GIF) |
| `doe_wave`, `doe_wave_1`..`_3` | Doe Happy Confirmed.png |
| `doe_confused` | Doe Confused Triage Check.png |
| `doe_celebrate` | Doe Celebrating Admitted.png |
| `doe_error` (new) | Doe Error State Missing Info.png |
| `doe_ready` (new) | Doe Ready Intake Form.png |
| `doe_rates` (new) | Doe Reviewing Room Rates.png |
| `doe_turn_front`, `_three_quarter`, `_side`, `_back` | Doe Front View.png, Doe 3-4 View.png, Doe Side Profile.png, Doe Back View.png |
| `mii_*` (idle, wave, confused, celebrate, turnaround) | Unchanged: Mii idle.gif and Mii character sheet panels (01 READY / FLOOR PLAN, 06 CHECKING / WARD TABLET, 05 CELEBRATING / ALL CLEAR, turnaround panels) |
| `pip_idle`, `pip_idle_1`..`_3` | Pip Idle.gif, frames 0/10/20 (kept old, GIF) |
| `pip_wave`, `pip_wave_1`..`_3` | Pipr Ready Room Prep.png |
| `pip_happy` (new) | Pip Happy Sanitized and Ready.png |
| `pip_confused` | Pip Confused Sensor Check.png |
| `pip_error` | Pip Error State Maintenance.png |
| `pip_celebrate` | Pip Celebrating Turnover Done.png |
| `pip_inspect` | Pip Inspecting Checklist.png |
| `pip_turn_front`, `_three_quarter`, `_side`, `_back` | Pip Front View.png, Pip 3-4 View.png, Pip Side Profile.png, Pip Back View.png |

The new PNGs are the owner's cropped panels (2000 px, opaque white panel backgrounds). Source file names are as in this folder, including odd casing.

`aida_favicon` also writes `art/aida_favicon_32.png` (`<link rel="icon">`) and `art/aida_favicon_180.png`
(apple-touch-icon, on white). The sign-in lockup keeps the SVG emblem (`emblem.svg` / `emblem_dark.svg`, used by
`.brand-mark` in `style.css`) and the HTML "occuaid" text, with `aida_wordmark` standing over the emblem's right edge.
`Aida with logo.jpg` is the layout reference only and is not shown on the site.

Uploads that are reference only and not cut: `Aida with logo.jpg`, `Bog character.jpg` (a PNG-tuber sheet with a
credit and banner text), `Occu Aid staff pt 1.jpeg` and `Occu Aid staff pt 2.jpeg` (rosters).

## Dark-mode sticker art

`tools/build_mascot_stickers.mjs` writes `art/<name>_sticker.webp` for every sprite (favicons excluded) and sets `sticker` /
`stickerFrames` on each registry entry. A sticker is the sprite scaled to about 91% about the ground line, an opaque white band
8 px wide hugging the alpha silhouette (euclidean, so rounded corners), a 2 px `#0C0C0F` ring just outside it, and the sprite on
top. It is moved so its lowest opaque row is Y=236 and it stays centred on X=128, so the sprite contract and the per-pose fit
rules in `style.css` apply to sticker files unchanged. `tools/build_mascot_art.mjs` runs the sticker tool after a full build
(a full build deletes every art file); `--only` leaves stickers alone. Preview: `node tools/build_mascot_stickers.mjs --contact out.png`.

`docs/mascots.js` uses the sticker src in dark mode (`html[data-theme=dark]`, or no `data-theme` and `prefers-color-scheme: dark`),
and follows theme changes at runtime. If a sticker fails to load it shows the plain sprite and adds `.mascot--nosticker`, which
`style.css` outlines with stacked white drop-shadows. Light mode never uses stickers.
