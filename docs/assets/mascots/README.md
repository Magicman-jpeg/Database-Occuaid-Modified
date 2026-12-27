# Mascot artwork

The mascots on the site are the owner's own artwork, uploaded to this folder. `tools/build_mascot_art.mjs` cuts them into
web assets in `art/` (WebP with a transparent background, at most 480 px on the long side and under 60 KB each) and points
`mascotRegistry.json` at them. The uploaded originals are only read: never rename, move or edit them.

The in-house SVGs in this folder (from `tools/build_mascots.mjs`) are kept as the fallback. Each registry entry has:

- `src` and, for animations, `frames` (3 WebP files from `art/`)
- `fallback` and `fallbackFrames`: the matching SVG

The loader in `docs/mascots.js` tries the WebP, then `.png` if the entry has a `png` key, then the SVG, then an inline
placeholder with the character's initials. A file that fails to load never triggers Bog's fault boundary.

## Rebuilding

The build needs headless Chromium only (no npm packages). All image work runs in the page: canvas `drawImage` crops,
WebCodecs `ImageDecoder` for GIF frames, an edge flood-fill that removes near-white and light-gray pixels connected to
the crop border (so white fur, bellies and nurse caps inside the outline stay), a 1 px feathered edge, and
`toDataURL('image/webp', 0.9)`.

```
HOME=/projects/sandbox/.chrome-tmp node tools/build_mascot_art.mjs [--contact path/to/contact-sheet.png]
node tools/build_mascots.mjs   # optional: rewrites the SVGs; entries that point at art/ keep it, SVG becomes the fallback
node tools/check_mascots.mjs   # lists registry files (art and fallbacks) missing from docs/ (exit 1 if any)
```

Env overrides: `CHROME` (Chromium binary), `PLAYWRIGHT_CORE` (playwright-core path). Crop rectangles live in the `ART`
table at the top of the build script, one row per asset, with the source file and panel. To change a crop, edit its
row and rebuild. `--contact` writes every output on white, mid-gray and #0C0C0F for review.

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
