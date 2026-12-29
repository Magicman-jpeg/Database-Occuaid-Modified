---
name: occuaid-design
description: Apply the bryl-minimal visual system to OccuAid's static front end. Use for "restyle", "bryl minimal", "design system", "dark mode tokens", "polish the UI".
---

# OccuAid design

Rules: `.kiro/steering/kit-design-system.md`, `.kiro/steering/occuaid-brand.md`,
`.kiro/steering/occuaid-v8-final.md` and `DESIGN.md`. Upstream visual skill:
`docs/reference/bryl-minimal-SKILL.md` (read it, do not duplicate it). Hard constraints:
`HANDOFF.md` section 7.

## Procedure

1. Read `docs/reference/bryl-minimal-SKILL.md` and `.kiro/steering/kit-design-system.md` first.
   Follow bryl's restyle order for type, spacing, borders, shadows and motion, and note where
   `kit-design-system.md` records that OccuAid overrides it.
2. Do not redefine the tokens. The light, dark and system scales already exist as custom properties
   in the `:root` block of `docs/style.css`, and the `:root[data-theme="dark"]` block must stay
   value-identical to the `prefers-color-scheme` block below it, because `tests/e2e.browser.cjs`
   compares them. Work within that scale. Self-hosting the fonts is deferred, not part of this
   skill.
3. Restyle surfaces inside the existing scale: hairline borders, radii 16/12/8/6, soft
   negative-spread shadows, fade-up stagger.
4. Apply the restraint caps: number only meaningful things, mono uppercase for metadata only and
   never below 11px, pills only when meaningful, halftone at most once per page and never behind
   tables, forms or room data, no gradient behind data or forms, no periods in titles.
5. Prefer native `<dialog>`, `<details>` and popover for **new** overlays only. Do not retrofit the
   admit modal or the mobile drawer: that would move DOM ids the tests read. No new libraries.
   Lazy-load assets and defer scripts.
6. Honour `prefers-reduced-motion`, `prefers-reduced-transparency` and `prefers-color-scheme`, plus
   the in-site theme control, which writes `data-theme` on `:root`.
7. Finish by running `tools/check.sh`, which includes the contrast check and the storage-key check,
   and by rendering the affected views as screenshots in both light and dark. Chromium launches in
   this sandbox (`.kiro/steering/agent-lessons.md`), so a visual change is not verified until you
   have looked at the pictures. Bump the `?v=` cache-bust string in `docs/index.html` for every
   asset you changed.

Out of scope: three.js, WebGL, shaders, liquid glass, Vite, downloaded audio, and the Duolingo
interaction layer, which is rejected rather than deferred.
