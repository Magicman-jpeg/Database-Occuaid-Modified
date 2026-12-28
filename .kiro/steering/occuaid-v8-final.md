---
inclusion: always
---

# OccuAid V8.1 final (vanilla stack)

The V8.1 spec adapted to what this repo is: a static, hash-routed vanilla JS/CSS app in `docs/` with no React, TypeScript, bundler, npm or network. Brand tokens stay in `.kiro/steering/occuaid-brand.md` and `DESIGN.md`; this file adds the V8 workspace, landing, pets, BGM and motion rules. Everything is additive: existing element IDs, `data-` attributes, API strings and the room-first admit flow are untouched.

Module globals (all optional-guarded in `docs/app.js`, each a plain script with a CommonJS guard so Node tests can load it): `OccuLayout`, `OccuLanding`, `OccuPets`, `OccuFx`, plus the existing `Mascots` and `OccuAudio`. Cache-bust query strings live in `docs/index.html`.

## 01 Mascot registry, aliases and turnarounds

- Source of truth is `docs/assets/mascots/mascotRegistry.json`. A top-level `aliases` object maps spec names to real keys (27 entries, for example `doe_form_check` -> `doe_confused`, `aida_empty_bed` -> `aida_empty_1`, `bog_debugging` -> `bog_404`). `Mascots.entry(key)` resolves one hop. A real key always wins over an alias, and an alias of an alias is not followed. Spec names that already are real keys (`aida_available`, `bog_error`, `bog_patched`, `bog_resolved`, `bog_peek`, `bog_chill`, `bog_walk`, `bog_nap`, `bog_dangle`, `bog_crash`) are not in the table.
- `Mascots` also exposes `aliases()` (a copy), `keys()`, `character(key)` and `turnaround(character)`.
- Turnaround sprites: `<char>_turn_front|three_quarter|side|back`. Only views that a character's sheet really has are registered; all five sheets (Aida, Bog, Doe, Mii, Pip) have all four, so 20 sprites. `turnaround()` lists only views present in the registry, in front, three_quarter, side, back order.
- Sprites keep the V7.1 contract (256x256 transparent WebP, ground anchor Y=236, one island). Existing sprites and keys are never regenerated or renamed. New art is added with `HOME=/projects/sandbox/.chrome-tmp node tools/build_mascot_art.mjs --only _turn_`.
- Load chain stays WebP, PNG, SVG, inline placeholder. A missing file never triggers the fault boundary.
- User uploads at the `docs/assets/mascots/` folder level (`*.jpeg`, `*.jpg`, `*.gif`, `*.png`) are read only.

## 02 Staff workspace layout (`docs/layout.js`, `docs/layout.css`)

- Left rail: the existing 14rem sidebar at 1024px and wider. Below 1024px the site header becomes a drawer (Menu button, focus trap, Esc, scrim).
- Sticky stage bar: breadcrumbs plus four role-gated tabs: Overview (`home`), Beds & Rooms (`capacity`), Admissions (`admissions`), Maintenance (`rooms`). A role sees only tabs whose route allows it. Tabs are `role="tab"` anchors with a roving tabindex (arrow keys, Home, End).
- Right rail: 16rem fixed at 1280px and wider, with Live activity, Room queue and Quick filters. It shows real data from the views' own refreshes (`OccuLayout.publish`), never a new API call, and uses empty-state copy when there is nothing. Below 1280px it collapses behind an Activity button (`aria-expanded`, key `occuaid_rail_open`).
- View toggle: List or Card on Beds & Rooms, Patients and Admissions. Key `occuaid_view_mode` (`card` or `list`). Defaults: capacity card, patients list, admissions list. Card grid is `repeat(auto-fill, minmax(260px, 1fr))` with a 16px gap. List rows are 44px.
- Header extras injected before logout: Pets toggle (`#pets-toggle`) and a BGM volume slider (`#bgm-volume`).
- Operate mode holds: no mascots inside tables, forms in progress or room data.

## 03 Sign-in landing and Mascot Gallery (`docs/landing.js`, `docs/landing.css`)

- Z layout around the unchanged sign-in card: wordmark and LIVE CAPACITY pill top left, SIGN IN / MASCOT GALLERY toggle top right, headline, Aida and the card in the centre, telemetry bar at the bottom, bento entry cards below the fold. `OccuLanding.mount` moves the existing `.auth-card` node into the layout, so every sign-in id, handler and lockout flow stays.
- Honest data only. Before sign-in the telemetry shows the data mode (Browser, Server, Shared), online or offline, the Asia/Manila clock and "Sign in to see live capacity". No capacity numbers, no patient data, no health fetch.
- Gallery (also opens at `#gallery`): five character cards with an expression switcher (only poses present in the registry), turnaround buttons (only real views), PAT counter (`occuaid_gallery_pats`; Bog also calls `Mascots.pat()`), GREET cycler and SPAWN AS DESKTOP PET (calls `OccuPets.spawn(char, { sandbox: true })`, disabled with a title when pets are unavailable). Cards are `peek-host` with a `peek-slot` (`data-peek-mascot=<char>_peek`; only `bog_peek` exists).

## 04 Pet layer and BGM

Pets (`docs/pets.js`, `docs/pets.css`):
- One `#pet-root` on `document.body`, outside `#app`, so route changes never re-render it. Container `pointer-events: none`, sprites `auto`, z-index 35.
- Pets stroll slowly along the bottom edge, drag and drop snaps to the nearest viewport edge with a micro-bounce, click pats and shows a speech bubble. Pat counts: `occuaid_pet_pats_<char>`; resting position `occuaid_pet_pos_<char>`. Bog pats go through `Mascots.pat()`, so the every-5 `bog.resolved` rule is intact.
- The role pet follows the signed-in role (Doe for admitting staff, Mii for supervisor nurse, Pip for Administrative Officer). `routechange` carries `{ name, role }`.
- `occuaid_pets` (`1` default, `0` off) persists the header toggle. `sessionStorage occuaid_bog_nap = 1` suppresses every pet. Sandbox spawns from the gallery ignore nap, the toggle and the 1024px gate, but still obey reduced motion.
- The route-spawn Bog (`button.bog-pet`, 20% chance, diagnostics drawer) in `mascots.js` is unchanged. `OccuPets.spawn('bog')` is a separate roaming pet.
- `#pet-tray` (body sibling of `#pet-root`, bottom left, offset by `--rail-w`, 44px buttons, aria-pressed per character, hidden below 1024px) spawns sandbox pets. Arrow keys move a focused pet.
- API: `enabled`, `setEnabled`, `spawn`, `despawn`, `list`, `suppressed`, `setRole`, `mount`, `pats`.

BGM (`docs/audio.js`):
- Keys `occuaid_bgm_enabled` (unset means on after the first gesture, `1` on, `0` explicit off) and `occuaid_bgm_vol` (0 to 1, default 0.6). The old `occuaid_music` key is migrated once, then removed. Music starts only after a user gesture (the toggle shows a 'Tap anywhere to start music' status while blocked), follows the Sound mute and pauses while the tab is hidden.
- Gapless: if `assets/audio/bgm.mp3` exists it is decoded to an AudioBuffer and looped with `AudioBufferSourceNode.loop`. Without `decodeAudioData` it plays through an `<audio>` element. With no file, the generated ambient loop plays (the default today).

Sign-in extras: `#login-rule-hint` states the 5 tries then 30 second pause rule and the password rule; the card shows Aida with the Hospital Cross (`aida_emblem`). Dark mode mascots carry a dark inner and white outer sticker outline.

## 05 Motion effects (`docs/fx.js`, `docs/fx.css`)

Vanilla WAAPI, canvas and CSS only, GPU-composited properties only (transform, opacity, border-color, box-shadow). All effects are off under `prefers-reduced-motion`, except instant state changes (checkmark static, numbers set at once).
- Completion burst: `OccuFx.burst(x, y)` makes one canvas overlay (fixed, `pointer-events: none`, `data-fx="burst"`), at most 35 particles in ink, gray and the accent blue read from CSS vars, removed after about 1.5s. One canvas at a time.
- `OccuFx.complete(kind, { el, role })` for `admit`, `placed`, `ready`, `maintenance`, `sanitized`, `discharged`: burst, SVG checkmark draw (stroke-dashoffset), role mascot bounce and a short Nunito toast line (Doe ADMITTED, Mii PLACED, Pip ROOM READY). Wired into the real success handlers in `docs/app.js` (register and admit, placement, discharge, maintenance PATCH). Existing toast text that tests read is not changed.
- `OccuFx.ticker(el, from, to)`: 400ms count on Home KPI values, final text exactly the value, only the numeric text node is updated.
- Hover: 1px border highlight and 2px lift on cards, tabs and buttons (`hover: hover` only). A border beam on the primary card only. Hover-peek on `peek-host` cards only, never inside tables, hidden on touch and under reduced motion.
- `OccuFx.shake(el)`: horizontal shake with a red hairline on the offline, 404 and 5xx fault panel and on validation failure. The fault panel adds the line "Something broke—no worries, we're fixing it." (user-specified, used verbatim, the one em dash exception) under the unchanged COPY strings; recovery still shows `bog_patched`.
- Navigation: header reveal and a staggered fade, 250ms total stagger budget, first 12 table rows only, opacity and transform only.
- Pure helpers (particle generator, ticker interpolation, stagger budget) are exported for `tests/fx.test.mjs`.

## Mapped and skipped

| V8.1 spec item | Here | Notes |
|---|---|---|
| `src/config/mascotRegistry.ts` | `docs/assets/mascots/mascotRegistry.json` + `docs/mascots.js` | Aliases in the JSON `aliases` object, resolved by `Mascots.entry()` |
| `audioEngine.ts` | `docs/audio.js` | Keys `occuaid_bgm_enabled`, `occuaid_bgm_vol`, legacy migration |
| `MascotPetLayer` | `docs/pets.js` + `docs/pets.css` | Vanilla, mounted once outside `#app` |
| Motion, Magic UI, React Bits, Animata, tsParticles, dotLottie | Vanilla `docs/fx.js` + `docs/fx.css` | WAAPI, canvas and CSS only, no libraries |
| Layout components | `docs/layout.js` + `docs/layout.css` | Rails, tabs, view toggle |
| Landing and gallery | `docs/landing.js` + `docs/landing.css` | Z layout, bento, gallery |
| Vanta / WebGL backgrounds | Skipped | No WebGL, shaders or vendored code (DESIGN.md section 4) |
| Component hubs (Magic UI, React Bits, Animata) | Skipped | Unreachable offline and not needed; effects rebuilt in vanilla |
| Wordmark `.webp` files | Skipped | Files absent; the HTML wordmark plus `aida_wordmark` art stay |
| `public/` folder tree | Skipped | The site is served from `docs/`; assets stay in `docs/assets/` |
| BGM audio file | Skipped | `assets/audio/bgm.mp3` is absent; the generated loop is the default and the file is picked up if added |
| 9px mono labels | Raised to 11px | Brand rule: mono labels at 11px or larger |
| Extra accent colors | Semantic green, orange and red only | Status colors remain an exception, always with icon and text; the single accent is Clinical Status Blue |
| Turnaround views for every character | Only where the sheet has them | All five sheets have all four views today |
| Em dashes in copy | Avoided | Single exception: the Bog fault line "Something broke—no worries, we're fixing it." |

## Rules for future work

- Keep module edits to `app.js`, `style.css` and `mascots.js` small and local. Each V8 module owns its own files.
- Overlay containers use `pointer-events: none`; only clickable sprites use `auto`. Z-index: pets and peeks 35, drawer and modals 50 and up, toast 70.
- New storage keys: `occuaid_pets`, `occuaid_bgm_enabled`, `occuaid_bgm_vol`, `occuaid_view_mode`, `occuaid_rail_open`, `occuaid_pet_pats_<char>`, `occuaid_pet_pos_<char>`, `occuaid_gallery_pats`. `occuaid_bog_pats` is unchanged.
- The site works with no network and with the Tailwind CDN down.
