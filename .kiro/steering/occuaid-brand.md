---
inclusion: always
---

# OccuAid V6.0 brand

Source of truth for brand work in `docs/`. Tokens also live in `DESIGN.md` and `docs/style.css`. Keep the site working with no network (no CDN dependency for essentials).

## Palette

One accent: Clinical Status Blue. Green, amber, orange and red remain semantic status colors only (never decoration, never alone without icon and text).

| Role | Light | Dark |
|---|---|---|
| Accent (Clinical Status Blue) | `#2563EB` | `#3B82F6` |
| Background | `#FFFFFF` | `#0C0C0F` |
| Ink | `#0A0A0A` | `#F4F4F5` |
| Gray 1 | `#FAFAFA` | `#18181B` |
| Gray 2 | `#F5F5F5` | `#1E1E22` |
| Gray 3 | `#E9E9E9` | `#2A2A30` |
| Gray 4 | `#D4D4D4` | `#3A3A42` |
| Gray 5 | `#A3A3A3` | `#8A8A92` |
| Gray 6 | `#737373` | `#A0A0A8` |

## Theme

Theme follows `prefers-color-scheme`. Switching themes crossfades colors over 500ms (background-color, color, border-color). The crossfade is removed under `prefers-reduced-motion`.

## Fonts

| Use | Font | Fallbacks |
|---|---|---|
| UI text | Geist | `local("Geist")`, system-ui, sans-serif |
| Numbers, codes, labels | Geist Mono | `local("Geist Mono")`, ui-monospace, monospace |
| Pixel accents | Geist Pixel Square | `local()`, Geist Mono, monospace |
| Editorial copy | Source Serif 4 | `local()`, Georgia, serif |
| Friendly accents | Nunito | `local()`, system-ui, sans-serif |

No network is assumed at test time, so every face needs `local()` and system fallbacks.

## Radii

Large 16px, medium 12px, small 8px, extra small 6px, pill 999px.

## Halftone motif

A halftone dot pattern (radial-gradient dots on a small repeating tile, low opacity, accent or gray) is the decorative motif for empty areas, hero and sidebar footer. Never place it behind tables, forms or room data.

## Sidebar

At 1024px and wider, navigation is a 14rem sidebar. Below 1024px the existing header and mobile nav apply.

## Voice

Duolingo is a voice reference only. It is not a palette or layout reference.

- Playful, warm, short. Calm and plain for clinical content.
- Buttons are ALL CAPS with no end punctuation. Apply with CSS `text-transform: uppercase`; do not change the source strings that tests read.
- Headers use sentence case.
- Use digits for numerals (3 rooms, not three rooms).
- Say staff, patients, coordinators. Never "users".
- Errors never blame. Say what happened and what to do next.

| Do | Don't |
|---|---|
| `SAVE CHANGES` | `Save Changes!` |
| Room availability | Room Availability |
| 3 beds are free | Three beds are free |
| We could not save that. Try again in a moment. | You entered invalid data. |
| Ask a coordinator to approve this staff account. | The user must be approved. |

## Mascots

Artwork must be supplied by the owner. Do not fabricate or copy artwork; ship placeholders until real files exist. Duolingo material is voice reference only.

| Tier | Style | Character | Role or use |
|---|---|---|---|
| 1 | Painterly | Aida | Wordmark, favicon, available and empty states |
| 2 | Flat chibi | Bog | 404, errors, desktop pet |
| 2 | Flat chibi | Doe | Admitting Staff |
| 2 | Flat chibi | Mii (whale) | Supervisor Nurse |
| 2 | Flat chibi | Pip (Shiba) | Administrative Officer |

Mascots are excluded from dense data views (tables, room grids, forms in progress).

### Asset registry

`docs/assets/mascots/mascotRegistry.json` maps about 50 `.webp` paths served under `/assets/mascots/`. Code reads paths from the registry only. When a file is missing, show an inline SVG placeholder for that character.

### Motion

3-frame ping-pong at 8 FPS plus a CSS bob and tilt. Prefer PNG frames with CSS or canvas bob and tilt. Everything freezes on the first frame under `prefers-reduced-motion`.

## Bog pet

- 20% chance to spawn on each route change, desktop only.
- Hover tooltip: `BOG-01 // SYSTEMS NOMINAL`.
- Click opens a diagnostics drawer: sync latency, cache timestamp, and a `LET BOG NAP` button.
- Pats are counted in `localStorage` key `occuaid_bog_pats`. Every 5 pats fires the `bog.resolved` event.

## Fault boundary

Bog appears on offline, 5xx or 404. Events: `bog.crash` or `bog.error` first, then `bog.patched` which holds for 3 seconds. Messages are zero-blame and say what to do next.
