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

1. Crop the panel from the source. Cut the bottom caption (default `bottomTrimPct` about 14% of the panel) and inset each
   cell by about 2.5% (`inset`) before measuring, so frames, captions and neighbors do not enter the bounding box.
2. Flood-fill from the crop border to remove near-white and light-gray background (tolerance about 28). Fill that is
   enclosed by the outline stays.
3. Keep the largest 8-connected island (with `dilate` where a row sets it; none do), then scale and place it per the spec.
4. Any panel that needs a different caption trim or inset overrides `bottomTrimPct` or `inset` in its row of the `ART`
   table in the build script.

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

Cache: the WebP URLs keep their names. Vercel serves static files with `max-age=0, must-revalidate`, so browsers
revalidate the art on each load and do not pair the new CSS with an old cached crop. The registry paths are checked by
`tools/check_mascots.mjs` and `tests/mascot.test.mjs`, so no cache-bust query was added.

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

## Where each asset comes from

| Registry keys | Source file and panel |
|---|---|
| `aida_idle`, `aida_idle_1`..`_3` | Aida idle.gif, frames 0/10/20 (the "01 - AIDA" caption below is cut off) |
| `aida_available` | Aida character sheet, panel 01 HAPPY / AVAILABLE (AVAILABLE pill removed) |
| `aida_confused` | Aida character sheet, panel 02 CONFUSED / OVERWORKED |
| `aida_error` | Aida character sheet, panel 03 ERROR STATE / SYSTEM DOWN |
| `aida_celebrate` | Aida character sheet, panel 04 CELEBRATING / SHIFT DONE |
| `aida_emblem` | Aida character sheet, panel 05 HOLDING HOSPITAL CROSS |
| `aida_empty_1`, `aida_empty_2`, `aida_empty_3` | Ada on a clinic bed idle.jpeg, Aida and the bed (card border and backdrop removed) |
| `aida_wordmark` | Aida.png, full figure (sits beside the HTML emblem and "occuaid" text, as in Aida with logo.jpg) |
| `aida_favicon` | Aida.png, head |
| `bog_idle`, `bog_idle_1`..`_3` | Bog.gif, frames 0/5/15 (eyes open) |
| `bog_wave`, `bog_wave_1`..`_3` | Bog expression sample sheet, 01 HAPPY / AVAILABLE (waving; AVAILABLE pill removed) |
| `bog_resolved`, `bog_resolved_1`..`_3` | Bog expression sample sheet, 04 CELEBRATING / RESOLVED |
| `bog_error`, `bog_error_1`..`_3` | Bog character sheet, panel 01 ERROR / SYSTEM DOWN |
| `bog_404`, `bog_404_1`..`_3` | Bog character sheet, panel 02 DEBUGGING / INSPECTING |
| `bog_crash`, `bog_crash_1`..`_3` | Bog character sheet, panel 03 STARTLED / SUDDEN CRASH |
| `bog_peek` | Bog character sheet, panel 04 EASTER EGG / PEEKING (inside the window mock) |
| `bog_chill` | Bog character sheet, panel 05 EASTER EGG / CHILLING |
| `bog_patched`, `bog_patched_1`..`_3` | Bog character sheet, panel 06 FIXED / PATCHED (PATCHED badge kept) |
| `bog_walk`, `bog_walk_1`..`_3` | Bog character sheet, panel 07 DESKTOP PET / WALKING (ground line removed) |
| `bog_nap`, `bog_nap_1`..`_3` | Bog character sheet, panel 08 DESKTOP PET / NAPPING (on the window title bar) |
| `bog_dangle` | Bog character sheet, panel 09 DESKTOP PET / DANGLING (inside the window mock) |
| `doe_idle`, `doe_idle_1`..`_3` | Doe.gif, frames 0/10/20 |
| `doe_wave`, `doe_wave_1`..`_3` | Doe character sheet, panel 02 HAPPY / CONFIRMED (thumbs up) |
| `doe_confused` | Doe character sheet, panel 03 CONFUSED / TRIAGE CHECK |
| `doe_celebrate` | Doe character sheet, panel 05 CELEBRATING / ADMITTED |
| `mii_idle`, `mii_idle_1`..`_3` | Mii idle.gif, frames 0/10/20 |
| `mii_wave`, `mii_wave_1`..`_3` | Mii character sheet, 01 READY / FLOOR PLAN (raised flipper) |
| `mii_confused` | Mii character sheet, 06 CHECKING / WARD TABLET (puzzled) |
| `mii_celebrate` | Mii character sheet, 05 CELEBRATING / ALL CLEAR |
| `pip_idle`, `pip_idle_1`..`_3` | Pip Idle.gif, frames 0/10/20 (eyes open) |
| `pip_wave`, `pip_wave_1`..`_3` | Pip character sheet, READY / ROOM PREP (wrench raised) |
| `pip_confused` | Pip character sheet, CONFUSED / SENSOR CHECK |
| `pip_error` | Pip character sheet, ERROR STATE / MAINTENANCE |
| `pip_celebrate` | Pip character sheet, CELEBRATING / TURNOVER DONE (floor shadow left out) |
| `pip_inspect` | Pip character sheet, INSPECTING / CHECKLIST |

`aida_favicon` also writes `art/aida_favicon_32.png` (`<link rel="icon">`) and `art/aida_favicon_180.png`
(apple-touch-icon, on white). The sign-in lockup keeps the SVG emblem (`emblem.svg` / `emblem_dark.svg`, used by
`.brand-mark` in `style.css`) and the HTML "occuaid" text, with `aida_wordmark` standing over the emblem's right edge.
`Aida with logo.jpg` is the layout reference only and is not shown on the site.

Uploads that are reference only and not cut: `Aida with logo.jpg`, `Bog character.jpg` (a PNG-tuber sheet with a
credit and banner text), `Occu Aid staff pt 1.jpeg` and `Occu Aid staff pt 2.jpeg` (rosters).
