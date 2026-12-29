---
inclusion: fileMatch
fileMatchPattern: 'docs/**'
---

# Kit design system, reconciled with OccuAid

This file records what survived when the kiro-kit design system met OccuAid's own. It loads only for
front-end work.

**OccuAid wins every disputed point. The kit contributes its restraint caps, its decorative-numbering
rule and its insistence on an automated contrast check.** The reason: `.kiro/steering/occuaid-brand.md`
and `DESIGN.md` are specific, implemented and test-backed, and the kit's design system is a one-page
summary of a different product. Where a general rule meets a specific one that is already shipping,
the specific one wins. Clinical legibility and WCAG AA come first.

bryl-minimal is the upstream visual lineage, and OccuAid's palette already **is** bryl's ramp, value
for value: `--gray-1`..`--gray-6` = `#FAFAFA #F5F5F5 #E9E9E9 #D4D4D4 #A3A3A3 #737373`, paper/ink
`#FFFFFF`/`#0A0A0A`, dark `#0C0C0F`/`#F4F4F5`, radii 16/12/8/6, Geist, Geist Mono, Geist Pixel Square
and Source Serif 4. Read `docs/reference/bryl-minimal-SKILL.md` for the upstream skill; do not
duplicate it here.

## Precedence

| # | Disputed point | Kit says | OccuAid says | Winner | Why |
|---|---|---|---|---|---|
| 1 | Accent colour | No accent colour. Emphasis by inversion. | One accent: Clinical Status Blue `#2563EB` light, `#3B82F6` dark. | **OccuAid** | Inversion cannot carry a focus ring, and `DESIGN.md` section 5 requires a 3px visible focus outline on every control. `#1D4ED8` on white measures 6.70:1. |
| 2 | Duolingo interaction layer | Duolingo owns interaction and motivation: path home, bite-sized lessons, streak, XP, hearts, celebration. | Duolingo is a voice reference only, not a palette or layout reference. | **OccuAid** | A hospital bed-allocation tool has no lessons to gamify, and streaks would reward speed over accuracy. Kept from Duolingo: the zero-blame error voice and the short completion motion already in `docs/fx.js`. |
| 3 | Mono micro-label size | 9px to 11px uppercase mono. | 11px minimum. | **OccuAid** | Clinical legibility first. `occuaid-v8-final.md` already records this as a deliberate raise of the V8.1 spec. |
| 4 | Gradients | No gradient backgrounds. | `DESIGN.md` section 3 describes a radial gradient mesh behind the landing hero. | **Narrowed** | Gradients are permitted on chrome and backgrounds, never behind data or forms. Note that the mesh is no longer in `docs/style.css`; only the halftone tile remains, so that sentence in `DESIGN.md` is stale. |
| 5 | Halftone | At most once per page, never on study surfaces. | Empty areas, hero and sidebar footer; never behind tables, forms or room data. | **Both** | The kit adds a per-page budget OccuAid lacks; OccuAid is stricter about where. Apply both. |
| 6 | Decorative numbering | Number only meaningful things. Zero-padded "01" labels are AI slop. | Metric tiles carry label, index and value. | **Kit** | The `01` to `06` metric indexes were `aria-hidden="true"` decoration that no copy referenced and no test asserted. Removed. The "How it works" numbers 1 to 3 are real sequence and stay. |
| 7 | Native primitives | Prefer native `<dialog>`, `<details>` and popover over custom JS. | Custom modal with focus trap, `inert` background and Escape-to-close. | **OccuAid for existing overlays, kit for new ones** | Retrofitting would move `#modal-error`, `#bed_id` and the stepper DOM, which the PHP, store and E2E suites read and which the hard constraints forbid moving. The kit's rule is the default for overlays added from now on. |
| 8 | Fonts | Self-host; Google Fonts leaks visitor IPs. | `docs/index.html` loads Geist, Geist Mono, Source Serif 4 and Nunito from `fonts.googleapis.com`, with `local()` and system fallbacks. | **Kit on principle, deferred in practice** | The privacy argument is correct, but the repo holds no `.woff2` files and there is no network here to fetch them. See Deferred item 1. |
| 9 | Cookie and privacy wording | Privacy note only, for a free site that stores no user data on a server. | api and shared modes set an HttpOnly `occuaid_sid` cookie, and shared mode stores data in Upstash Redis. | **OccuAid** | The kit's premise is factually false for OccuAid. The real position: no analytics, no third-party embeds, and one session cookie in api and shared modes. |

## Restraint caps that OccuAid adopts

- Number only meaningful things.
- Mono uppercase for metadata only, never for body copy, and never below 11px.
- Pills only when they mean something.
- Halftone at most once per page, and never behind tables, forms or room data.
- No gradient behind data or forms. Chrome and backgrounds only.
- No periods in titles.
- No new libraries. CSS and the Web Animations API only.
- Honour `prefers-reduced-motion`, `prefers-reduced-transparency` and `prefers-color-scheme`, plus
  the in-site theme and effects controls.
- WCAG AA, enforced by `tools/contrast.mjs` through `tools/check.sh`, not by promise.

## Storage-key stability

Salvaged from the kit's content-integrity rules, which are otherwise about quiz questions OccuAid
does not have: **browser-storage keys and their shapes stay stable across redesigns.** OccuAid has 17
documented keys (`HANDOFF.md` section 3), and a redesign that renamed one would silently lose staff
preferences. `tools/storage-keys.mjs` reads the documented key list and fails if a key is missing
from the shipped JS. It runs inside `tools/check.sh`.

## Deferred

Each item is documented with the measurement or the blocker that stopped it. None is done.

1. **Self-host Geist, Geist Mono, Source Serif 4 and Nunito** and drop the two
   `fonts.googleapis.com` requests from `docs/index.html`. Blocked: no `.woff2` in the repo and no
   network in this sandbox.
2. **`--gray-6` `#737373` to `#707070`.** `--gray-6` on `--gray-2` measures 4.35:1 in light mode,
   below AA, and `--gray-2` is the chip, table-head and patient-row fill. `#707070` is the minimum
   that clears the bar: 4.54:1 on `#F5F5F5`, 4.95:1 on white. Blocked: it repaints every piece of
   secondary text on the site, which is a user-visible change and needs the user's decision. The
   contrast checker reports this pair as a known near-miss and exits 0. `--gray-5` is excluded from
   the AA assertions entirely, because `DESIGN.md` section 2 scopes it to placeholder and disabled
   text, which WCAG 1.4.3 exempts.
3. **Metric value tone colours.** `metric--blue|green|red` paint bare numerals. Each tile carries a
   text label, so it is defensible, but a red `0` for "Occupied" reads as an alarm when it is the
   best possible value. Needs a product decision.
4. **Native `<dialog>` and `<details>` retrofit** for the admit modal and the mobile drawer.
   Blocked: it would move DOM ids the tests read.
5. **Correct `DESIGN.md` section 3's stale "radial gradient mesh" sentence.** The mesh is not in
   `docs/style.css`; only the halftone tile is. Documentation only.

## Rejected, not deferred

The Duolingo interaction layer: path home, bite-sized lessons, streak, XP, hearts and celebration
screens. This is a refusal, not a backlog item. Do not pick it up later.

Also out of scope: three.js, WebGL, shaders, liquid glass, Vite, downloaded audio.
