# Occuaid Design System

Calm clinical interface for hospital staff. Operate mode: scanability and precision over expression (mascots never appear in dense data views). The client lives in `docs/` (tokens in `docs/style.css`).

## 1. Principles

1. Status is never color alone. Every status shows an icon plus a text label.
2. Glass is chrome only: the sticky header, the mobile nav and the toast. Tables, forms, modals, room cards and room data are always solid.
3. One signature entrance (fade and 14px rise) on the landing hero. Everything else is quiet: a 2px card lift on hover, a 1px press on buttons, and the short V8 motion effects in section 3b (all off under reduced motion).
4. One system, equal edges: one radius scale, one shadow scale, one spacing scale.
5. The site must work if the Tailwind CDN fails. Layout utilities the markup uses (`hidden`, `flex`, `fixed`, `inset-0`, `sr-only` and similar) are redefined in `style.css`.

## 2. Tokens

### Color (V6.0)

One accent: Clinical Status Blue. Theme follows `prefers-color-scheme` with a 500ms crossfade (off under reduced motion).

| Token | Light | Dark | Use |
|---|---|---|---|
| `--accent` / `--blue` | `#2563EB` | `#3B82F6` | The single accent: primary action, links, focus |
| `--paper` | `#FFFFFF` | `#0C0C0F` | Page background |
| `--ink` | `#0A0A0A` | `#F4F4F5` | Body text |
| `--gray-1` | `#FAFAFA` | `#18181B` | Cards, forms, modal |
| `--gray-2` | `#F5F5F5` | `#1E1E22` | Chips, table head, patient rows |
| `--gray-3` | `#E9E9E9` | `#2A2A30` | Dividers |
| `--gray-4` | `#D4D4D4` | `#3A3A42` | Control borders |
| `--gray-5` | `#A3A3A3` | `#8A8A92` | Placeholder, disabled |
| `--gray-6` | `#737373` | `#A0A0A8` | Secondary text |

Semantic status tokens (status only, never decoration; accent is the single blue):

| Token | Value | Use |
|---|---|---|
| `--green`, `--green-dark`, `--green-soft` | `#147d64`, `#0c5c49`, `#e8f5f0` | Available, success |
| `--amber`, `--amber-dark`, `--amber-soft` | `#8a5700`, `#674100`, `#fff3d6` | Near full |
| `--orange`, `--orange-dark`, `--orange-soft` | `#b54708`, `#7a2e0e`, `#fff0e0` | Contagious / Infectious condition |
| `--red`, `--red-dark`, `--red-soft` | `#b42318`, `#861c14`, `#fcebea` | Full, isolation, contagion, errors |

Text on tinted badges uses the `-dark` variant on the `-soft` background (all above 7:1). Dark theme status values may be lightened to keep contrast.

### Radius, spacing, elevation

- Radius: `--r-xs` 6px (small tags), `--r-sm` 8px (controls, buttons), `--r-md` 12px (cards, panels), `--r-lg` 16px (modal, snapshot, metric strip), `--r-pill` 999px (badges and chips).
- Spacing: `--s-1` .25rem, `--s-2` .5rem, `--s-3` .75rem, `--s-4` 1rem, `--s-5` 1.5rem, `--s-6` 2rem, `--s-7` 3rem.
- Elevation: `--shadow-1` resting cards, `--shadow-2` hover and toast, `--shadow-3` modal.
- Touch target: `--touch` 2.75rem (44px) for every button, input, select, nav link and icon button.
- Mono labels are 11px (`.6875rem`) or larger. The V8.1 spec's 9px mono is raised to 11px for legibility.
- V8 layers: pets and hover-peeks z-index 35, drawer and modals 50 and up, toast 70. Overlay containers use `pointer-events: none`; only clickable sprites use `auto`.
- V8 sizes: right rail 16rem (at 1280px and wider), card grid `repeat(auto-fill, minmax(260px, 1fr))` with a 16px gap, list rows 44px, pet sprite 72px.

### Type

Geist for text, Geist Mono for room numbers, codes and small labels, Geist Pixel Square for pixel accents, Source Serif 4 for editorial copy, Nunito for friendly accents. Every face has a `local()` source and system fallbacks (system-ui, ui-monospace, Georgia) so the site works offline. Geist, Geist Mono, Source Serif 4 and Nunito also load from Google Fonts (`display=swap`) in `docs/index.html`; Geist Pixel Square is local only, with Geist Mono as its fallback. Two body steps plus display:

- `--fs-sm` .875rem: labels, metadata, table cells.
- `--fs-base` 1rem: body and form values.
- `--fs-display` `clamp(2.5rem, 6vw, 4.75rem)` with `--track-display` -.045em tracking, weight 600, line height .98. Page headers use a smaller clamp. Metric values use large tabular figures.

All numbers use `font-variant-numeric: tabular-nums` (set on `body`).

## 2b. Brand, voice, mascots and Bog

Full rules are in `.kiro/steering/occuaid-brand.md`.

- **Brand**: halftone dot motif for empty areas and hero, never behind data. At 1024px and wider, navigation is a 14rem sidebar.
- **Voice**: Duolingo is a voice reference only, not palette. Playful but calm for clinical content. Buttons are ALL CAPS with no punctuation (done with CSS `text-transform`), headers in sentence case, digits for numerals, say staff, patients and coordinators (never users), errors never blame.
- **Mascots**: Aida (Tier 1, flat chibi in-house version of a painterly reference: wordmark, favicon, available and empty states). Tier 2 flat chibi: Bog (404, errors, desktop pet), Doe (Admitting Staff), Mii (Supervisor Nurse, whale), Pip (Administrative Officer, Shiba). Paths come from `docs/assets/mascots/mascotRegistry.json` (WebP in `assets/mascots/art/`, with the SVG as fallback; a top-level `aliases` map resolves spec names such as `doe_form_check` to real keys, and `<char>_turn_*` turnaround sprites feed the gallery); a missing file falls back to an inline SVG placeholder and never triggers the fault boundary. Motion is a 3-frame ping-pong at 8 FPS plus CSS bob and tilt, frozen under `prefers-reduced-motion`. The artwork is the owner's own, cut by `tools/build_mascot_art.mjs`; the in-house SVGs from `tools/build_mascots.mjs` are the fallback.
- **Sprite spec (V7.1)**: every sprite except `aida_favicon*` is a 256x256 transparent WebP (canvas quality 1.0, not truly lossless). The figure sits on a ground anchor at Y=236 (20 px bottom padding), centered on X=128, fitted inside 232x220. The build trims about 14% caption from the panel bottom and insets each cell 2.5% before measuring, flood-fills the edge background (tolerance about 28), and keeps only the largest 8-connected island (a per-row `dilate` option can grow the mask first; no panel uses it today, since every needed part is attached). The build fails when a panel drops more than its `maxDropPx` allowance, and `tests/sprites.test.mjs` enforces a minimum opaque area. Per-panel `bottomTrimPct` and `inset` overrides live in the `ART` table. `aida_favicon` is a centered square plus 32 and 180 px PNGs. CSS allows for about 20 px of transparent space at the bottom and about 12 px at the sides. Flags: `--contact`, `--verify`, `--before-after`. `tests/sprites.test.mjs` enforces the spec and checks that each per-pose `--mf/--mt/--mb/--mx` rule in `docs/style.css` still fits its art (the values are tuned by hand, not generated). Details: `docs/assets/mascots/README.md`.
- **Logo lockup**: emblem (`emblem.svg`, dark `emblem_dark.svg`) plus the HTML wordmark `occuaid` in Geist bold. The sign-in card adds Aida peeking over the emblem, a `LIVE CAPACITY` pill and the mono subline `HOSPITAL ROOM & BED AVAILABILITY SYSTEM`. Favicon: `aida_favicon.svg`.
- **Operate mode**: mascots are excluded from dense data views (tables, room grids, forms in progress). They appear in empty, error, 404 and landing states only.
- **Bog**: 20% spawn chance on route change, tooltip `BOG-01 // SYSTEMS NOMINAL`, click opens a diagnostics drawer (sync latency, cache timestamp, `LET BOG NAP`). Pats count in `localStorage` key `occuaid_bog_pats`; every 5 pats fires `bog.resolved`. The fault boundary shows Bog on offline, 5xx or 404 (`bog.crash` or `bog.error`, then `bog.patched` for 3 seconds).

**Event bus and fault boundary.** `window.Mascots.emit(name)` dispatches `new CustomEvent('occuaid:event', { detail: { name } })` for `bog.crash`, `bog.error`, `bog.patched` and `bog.resolved`. `navigate()` also dispatches `routechange`, which is the Bog spawn trigger. Offline and 5xx emit `bog.crash`, 404 (including an unknown route) emits `bog.error`, and a successful retry emits `bog.patched` and shows the patched Bog for 3000 ms. The setup screen (503 `database_not_configured`) and sign-in (401) are not faults.

## 3. Components

- **Site header**: sticky, 4px blue top rule, glass background. Nav links are 44px tall with a 2px underline for `aria-current`. Below 640px a 44px menu button opens a mobile nav (same glass, 44px rows).
- **Buttons**: `button--primary` (one or two per view), `--secondary`, `--quiet` (underlined link style), `--danger-quiet`. Hover steps color, press moves 1px and scales .985.
- **Fields**: label above, 44px control, 8px radius, 3px focus ring plus soft halo. Disabled controls use a dashed border and diagonal hatch so they read as locked without color.
- **Metric tiles**: label and large tabular value, with no decorative index. Tone classes `metric--blue|green|red`. Home order is the same for every role: Total Rooms, Total Beds, Occupied, Under Maintenance, Available, Awaiting Placement.
- **Room card**: large mono room number, department, status badge (icon plus text), chip row (room type, Isolation unit chip with shield icon), bed count, bed pips (filled square = occupied), gauge, patient rows, admit action pinned to the bottom. Top border color follows status. Hover lifts 2px.
- **Audit Log (Room Management, Administrative Officer only)**: a `section-title` heading and the same scrollable `data-table` pattern below the rooms table. Columns: When (Manila), User, Action (mono), Detail. Newest first, latest 50. Text only, no patient details.
- **Status badge**: pill with icon and word: Available, Near full, Full, Maintenance, Admitted, Discharged, Active.
- **Contagion badge**: red pill with virus icon and the word Contagious.
- **Admit modal**: solid panel, solid dimmed backdrop (no blur). Stepper: numbered circles for Step 1 (room) and Step 2 (bed) with a connector. `#bed_id` stays disabled until a room is chosen. `#modal-error` is an alert with a warning glyph and text. The contagious checkbox sits in a red-soft panel.
- **Condition fieldset** (`.cond`, built by `conditionFieldset` and `wireCondition` in `docs/app.js`, shared by Register Patient and Move Patient): three checkbox cards, each with a round icon and a text label: Stable Condition (green, check), Contagious / Infectious Condition (orange, biohazard), Critical Condition (red, cross). Tokens `--cond-main`, `--cond-dark`, `--cond-soft`, `--cond-border` per variant; label text is the `-dark` color on the `-soft` fill (all above 7:1), icon glyph is white on the main color. Checked cards gain a 2px inner ring. Disabled cards use the dashed hatch of locked fields. Stable excludes the other two; Contagious and Critical combine; nothing is preselected. Error: `field-error` text and `aria-invalid` on the fieldset.
- **Duplicate resolution step** (`#dup-step` in Register Patient, built by `showDup` in `docs/app.js`): shown after a 409 `duplicate_patient`. A fieldset with the amber warning alert, then an `.option-list` radio group of the matches (`P-000123: name`, birthday and contact on a second line). A match with an open admission gets `.option--disabled`, a disabled radio and an Open Admission chip. Below it a second radio group: Select an Existing Patient (disabled when every match is admitted) and Register as a New Patient. The submit button reads Confirm; Cancel closes without creating anything; editing any field above hides the step. The Patients table and Patient Details show the Patient ID.
- **Toast**: glass chrome, left border and glyph per kind (check for ok, warning for error), plus text.
- **Hero**: a single halftone dot tile behind the landing hero only (`.landing::before` in `docs/landing.css`, a repeating 14px `--muted` dot pattern at .05 opacity; the shared `.halftone` motif in `docs/style.css` uses a 10px tile masked to fade on the diagonal). The snapshot card stays solid.

## 3b. V8 workspace, landing, pets, BGM and motion

Additive layers from the V8.1 spec, built as vanilla scripts (`docs/layout.js`, `landing.js`, `pets.js`, `fx.js`, each with its own `.css`). The full spec and the mapped and skipped list are in `.kiro/steering/occuaid-v8-final.md`.

- **Layout** (`layout.js`): the 14rem left rail stays at 1024px and wider. Below 1024px the site header becomes a drawer (Menu button, focus trap, Esc, scrim). A sticky stage bar shows breadcrumbs and four role-gated tabs: Overview, Beds & Rooms, Admissions, Maintenance (`role="tab"` anchors, roving tabindex, arrow keys, Home and End).
- **Right rail**: 16rem at 1280px and wider with Live activity, Room queue and Quick filters, fed by the views' own refreshes (no extra API calls) and empty-state copy when there is nothing. Under 1280px an Activity button toggles it (`aria-expanded`, `occuaid_rail_open`).
- **View toggle**: List or Card on Beds & Rooms, Patients and Admissions, stored in `occuaid_view_mode` (capacity defaults to card, patients and admissions to list). Card grids are `repeat(auto-fill, minmax(260px, 1fr))` with a 16px gap and cards proxy the real table buttons. List rows are 44px. Tables stay solid and mascot free.
- **Landing and gallery** (`landing.js`): the sign-in card sits in a Z layout (wordmark and LIVE CAPACITY pill, SIGN IN / MASCOT GALLERY toggle, headline with Aida, telemetry bar, bento cards). Before sign-in it shows only the data mode, online state, Asia/Manila clock and "Sign in to see live capacity". The gallery has five cards with an expression switcher, turnaround buttons (real views only), PAT counter, GREET cycler and SPAWN AS DESKTOP PET.
- **Pets** (`pets.js`): one `#pet-root` outside `#app`. Pets roam the bottom edge, drag and snap to the nearest viewport edge, and show a speech bubble and count a pat on click. The role pet follows the signed-in role (Doe, Mii, Pip). The header Pets toggle persists in `occuaid_pets`. `occuaid_bog_nap` suppresses all pets. The route-spawn Bog and its diagnostics drawer are unchanged.
- **BGM** (`audio.js`): off by default. `occuaid_bgm_enabled` toggles it, `occuaid_bgm_vol` (0 to 1, default 0.6) sets the level through the header slider. It starts after a user gesture, follows the Sound mute and pauses on hidden tabs. A `assets/audio/bgm.mp3` loops gaplessly through an AudioBuffer when present; without it the generated ambient loop plays.
- **Motion** (`fx.js`): GPU-composited only (transform, opacity, border-color, box-shadow). A completion burst (one canvas, 35 particles at most, removed after about 1.5s), an SVG checkmark draw, a role mascot bounce and a short toast line on admit, place, discharge and maintenance success. A 400ms KPI ticker that ends on the exact value. Hover lift, a border beam on the primary card only, and hover-peek on `peek-host` cards only. A card shake on faults and validation errors. A 250ms staggered fade on navigation (first 12 table rows). Under `prefers-reduced-motion` there is no canvas and no movement; state changes are instant.
- **Fault panel**: adds the verbatim line "Something broke—no worries, we're fixing it." below the existing copy, then shakes. Recovery still shows `bog_patched`.
- **Status colors**: semantic green, orange and red stay the only exception to the single blue accent, always with icon and text.

## 4. Do and don't

Do
- Pair every status color with an icon and a word.
- Keep tables, forms and room data on solid surfaces.
- Put essential layout in `style.css`, not only in Tailwind utilities.
- Keep element IDs, `data-` attributes and the room-first admit flow untouched.
- Use tabular numbers for any count.

Don't
- Don't use `backdrop-filter` on anything containing a table, field or room data.
- Don't add more than one entrance animation, carousels or parallax. Motion beyond that is limited to the effects in section 3b.
- Don't add WebGL, shaders (Vanta included), React, animation libraries or vendored third-party code. V8 effects are vanilla.
- Don't put pets, peeks or bursts over tables, forms in progress or room data (Operate mode).
- Don't color-code without text.
- Don't write copy or CSS copied from the references.

## 5. Accessibility rules

- Contrast: body text and badge text meet WCAG AA (4.5:1). Large numerals exceed 3:1.
- Focus: 3px solid blue outline with 3px offset on every link, button, input, select and focusable scroll region.
- Skip link first in the tab order. `aria-current="page"` on the active nav item. Modal traps focus, marks the background inert, closes on Escape.
- Scrollable table region has `role="region"`, an `aria-label` and `tabindex="0"`.
- Reflow: no horizontal page scroll at 320px. Wide tables scroll inside their own container.
- Glass fallbacks: `@supports not (backdrop-filter)`, `@media (prefers-reduced-transparency: reduce)`, `@media (prefers-contrast: more)` and `@media (forced-colors: active)` all give a solid header and toast with visible borders.
- Motion: `@media (prefers-reduced-motion: reduce)` removes all animation, transitions, hover lift and press transforms.
- Content renders without JS where it did before; the hero entrance is CSS only.

## 5b. Interaction and feedback (HCI)

Every control gives the same feedback, so a press always registers. No palette, font or layout change.

| Principle | Where it is applied |
| --- | --- |
| Immediate feedback | One delegated listener in `docs/app.js` plays `OccuAudio.click()` for every button, link styled as a button, nav tab, summary and checkbox or radio row (toggle cue). Select changes play pop. Keyboard Enter and Space sound too. |
| Affordance, tactile press | `.is-pressed` (added on pointerdown, Enter or Space, kept at least 90 ms) and `:active` give translateY(1px) scale(.98), an inset shadow and a slightly darker fill in 90 ms. Tokens `--press-transform`, `--press-shadow`, `--press-ms`. Hover styles are in `@media (hover: hover)` only. |
| Visibility of system status | `setPending()` disables the button, sets `aria-busy` and shows a spinner plus "Working" text (Signing in, Saving, Discharging, Approving and so on) until the response. Toasts announce through `aria-live`. |
| Error prevention | Disabled controls give a quiet "denied" tick and nothing else. Busy buttons ignore repeat presses. Confirm dialogs before discharge, reset, reject and room removal. |
| Recognition over recall | Placeholders show examples (EMP-2026-0004, 0087654, name@occuaid-hospital.ph). Hints under fields: Format EMP-YYYY-NNNN, 7 digit PRC, work email domain, the password rule, and the government ID rule for the chosen type (SSS 10 digits with hyphens allowed, TIN 9 or 12, and so on). |
| Consistency | The same press look and the same cue on every control in all three roles. One cue per action: a specific cue (success, error, toggle) replaces the generic click. |
| User control | Esc closes dialogs and focus returns to the control that opened them. Sound can be turned off with the header toggle, which also turns off haptics. |
| Fitts's law | 44px minimum targets, including the password eye toggle and the Sound toggle. Primary actions sit at the end of the form row. |
| Accessibility | `aria-pressed` on the Sound and eye toggles, `aria-busy` on working buttons, toast region `aria-live="polite"`, focus trap in dialogs, visible focus outline, reduced motion keeps the colour and shadow change but drops the movement. |
| Haptics | `navigator.vibrate(10)` on press and 25 ms on errors, only where supported (Android browsers) and only while Sound is On. iOS Safari has no vibration API, so it gets sound and the visual press. |

## 6. Reference study

Eight external references were read. Notes are in my own words; nothing was copied.

| Reference | Observed | Inferred | Unknown | Transferable principle | Adaptation here |
|---|---|---|---|---|---|
| apple-design-skill (liquid glass notes) | Glass belongs to the functional layer, not content. Opaque fallbacks for Reduce Transparency and Increase Contrast. Few tinted actions per view. Large hit targets. | Content legibility beats effect. | How it behaves on Android or older browsers. | Glass on chrome only, with fallbacks. | Header, mobile nav and toast only, with four fallback paths. 44px targets. One primary action per area. |
| impeccable | Operate mode favors precision, restraint and checking the rendered result. | Tools used all day need calm density. | Its exact scoring rubric. | Verify at shipped sizes. | Screenshots at 1280, 768 and 320 reviewed for every change. |
| awesome-design-md | A DESIGN.md that records tokens and rules for agents. | A written system keeps later edits consistent. | How each listed brand maps to code. | Document the system in the repo. | This file. |
| taste-skill | One system, equal edges, quiet hover, one entrance moment. | Restraint reads as quality. | Which rules apply only to marketing sites. | Small, consistent micro-interactions. | 2px card lift, 1px button press, one hero entrance. |
| ponytail | Smallest complete change, no new dependencies. | Fewer moving parts means fewer regressions. | Its tooling details. | Prefer CSS over scripts. | CSS only. JS touched only to add icons, pips and chips to rendered markup. |

Deliberately not used
- liquid-glass-js: WebGL and html2canvas, heavy, and it would sit over content.
- shadergradient: needs React and three.js. A static CSS mesh gives the same calm backdrop.
- liquid-logo: a WebGL logo effect, a gimmick for an Operate tool.
- taste-skill photo, shader and scene requirements: aimed at marketing sites.
- agent-reach, graphify, icm-architect, awesome-mcp-servers: not UI references.
