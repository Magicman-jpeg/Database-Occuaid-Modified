# Mascot artwork

The Aida, Bog, Doe, Mii and Pip artwork was supplied as chat attachments and is not in this repository. The owner needs to drop the files here. Until then every mascot shows an inline SVG placeholder (a blue circle with the character's initials), so nothing breaks.

File names come from `mascotRegistry.json`. Each entry needs a `.webp` and a `.png` fallback with the same base name (for example `bog_idle_1.webp` and `bog_idle_1.png`). The loader tries `.webp`, then `.png`, then the placeholder.

| Character | Base names |
|---|---|
| Aida | `aida_wordmark`, `aida_favicon`, `aida_available`, `aida_empty_1`, `aida_empty_2`, `aida_empty_3` |
| Bog | `bog_idle`, `bog_wave`, `bog_nap`, `bog_crash`, `bog_error`, `bog_patched`, `bog_404`, `bog_resolved`, each with frames `_1`, `_2`, `_3` |
| Doe | `doe_idle`, `doe_wave`, each with frames `_1`, `_2`, `_3` |
| Mii | `mii_idle`, `mii_wave`, each with frames `_1`, `_2`, `_3` |
| Pip | `pip_idle`, `pip_wave`, each with frames `_1`, `_2`, `_3` |

Frames play as a ping-pong (1, 2, 3, 2) at 8 FPS and freeze on frame 1 under `prefers-reduced-motion`.
