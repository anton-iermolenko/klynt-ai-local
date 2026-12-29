# Klynt palette & typography

Source of truth for color/type values is `palette.json` in this folder.
Artifact paths elsewhere in this document are relative to the build output
root (`$KLYNT_BRANDING_OUT`); see `local/branding/README.md`.

## Concept

**Klynt** = a flint spark: precise, warm, fast, local. The mark is a bold
geometric **K** struck by a four-point **flint spark** at its junction. It replaces
both the upstream Cline robot and the fork's legacy "AI Local" navy/mint mark.

Keywords: sharp, warm, engineered, quiet confidence. No gradients, no glow, no
3D bevels, no robots, no brains, no chat bubbles.

## Palette

| Token | Hex | Role |
|---|---|---|
| Basalt Ink | `#101216` | Icon tile background, primary dark surface |
| Deep Basalt | `#0B0D10` | CLI / terminal background |
| Graphite | `#1A1D22` | Elevated dark panels, cards |
| Klynt Ember | `#FF7A3D` | Primary accent: K mark, focus ring, active indicator |
| Ember Deep | `#A34712` | Accent text/links/active indicator on light surfaces (5.4:1 on Bone Paper) |
| Flint Cream | `#FFF4E6` | Four-point spark; primary text on dark surfaces |
| Warm Slate | `#A8A29A` | Secondary text/captions on dark |
| Bone Paper | `#F4F1EA` | Light surface background |
| Stone Muted | `#6B665E` | Secondary text/captions on light |

Rules
- **Color roles are fixed**: Ember is the brand accent; Cream is the spark and
  dark-surface text; Ink is the tile/surface. Do not introduce new brand hues
  for UI chrome (VS Code theme tokens still drive the rest of the UI).
- **Light vs dark logo**: use the full-color mark (ember K + cream spark) only on
  dark surfaces where cream has contrast. On light surfaces use the monochrome
  glyph in `currentColor` (dark ink) or the explicit `klynt-glyph-light.svg`
  (`#101216`); on dark surfaces use `currentColor` (light foreground) or
  `klynt-glyph-dark.svg` (`#FFF4E6`). Never the cream spark alone on a light surface.
- **Contrast**: Cream on Basalt Ink ≈ 17.3:1; Ember Deep on Bone Paper ≈ 5.4:1;
  Ember on Basalt Ink ≈ 7.2:1; Warm Slate on Basalt Ink ≈ 7.4:1; Stone Muted on Bone Paper ≈ 5.1:1. Do not place Flint Cream on Bone Paper.
- **Flat only**: flat solid fills, crisp vector edges. No gradients, shadows,
  textures or glows in shipped logos/icons.
- Legacy colors `#101f2b`, `#91e7c7`, `#d6eee4`, `#29404d` (AI Local) and the
  Cline blue artwork are superseded and must not appear as Klynt brand colors.

## Typography

| Role | Stack | Weight / tracking | Notes |
|---|---|---|---|
| Wordmark / display | `"Inter", "Space Grotesk", -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` | 700, letter-spacing `-0.01em` | "Klynt" with capital K only; sized ≥ 16 px cap-height; never stretch, outline, or add effects |
| UI body | inherit VS Code: `var(--vscode-font-family)` (Inter/Segoe UI/system) | 400/500 | Keep host typography for UI chrome; do not bundle a font for the extension UI |
| CLI / terminal | inherit terminal font; fallback `"JetBrains Mono", "SFMono-Regular", Menlo, Consolas, "DejaVu Sans Mono", monospace` | 400/700 | Splash uses 24-bit ANSI colors, no embedded font files |
| README / docs | `"Inter", -apple-system, "Segoe UI", Roboto, Arial, sans-serif` for headings and body; code in the repo's existing mono stack | H2/H3 600–700 | Banner lettering is model-rendered geometric grotesk; no font is embedded |

Rules
- The product name is always **Klynt** (capital K, lowercase rest). In all-caps
  UI labels (rare) use `KLYNT` only if a surrounding label style is all-caps.
- Do not bundle webfonts for the logo. If a host lacks Inter, the system stacks
  above preserve the look; the vector mark itself has no font dependency.
- Mono/diagram previews in the build output `previews/` were rendered with DejaVu
  Sans/Mono purely because it is installed on the build host; those fonts are
  not part of the shipped identity.

## Mark construction

- Vector masters (tracked in `assets/branding/`): `klynt-mark.svg` (1024×1024
  tile, corner radius 232 = 22.7%), `klynt-mark-transparent.svg` (tight color
  mark), and the monochrome glyph trio `klynt-glyph-currentcolor.svg`,
  `klynt-glyph-light.svg` (`#101216`), `klynt-glyph-dark.svg` (`#FFF4E6`).
- Colour mark: fill ≈ 50.8% of the tile width/height (centered, x 252–772 in
  1024 space); K stem width 156; arm angle 45°; spark centered at (556, 512).
- **Monochrome glyph (Codicon-aligned)**:
  24×24 viewBox, K drawn as a `1.6` stroke with round caps/joins
  (`M4.4 2.8V21.2M4.4 12L19.6 2.8M4.4 12L19.6 21.2`) and the four-point spark
  as a separate filled path centered at (14.7, 12), radius 3.2
  (`M14.70 8.80 Q15.34 11.36 17.90 12.00 Q15.34 12.64 14.70 15.20 Q14.06 12.64 11.50 12.00 Q14.06 11.36 14.70 8.80 Z`).
  Optical height 20 px including caps, matching standard Codicon bounds and
  outline weight; reads at 16–128 px. Geometry stays the same across
  `currentColor` / light (`#101216`) / dark (`#FFF4E6`) variants; only the colour
  token changes.
- **CLI mascot (fan-eyed GPU-shroud)**: ember `#FF7A3D` wide head and
  shoulders, Flint Cream `#FFF4E6` circular fan-eye discs, Basalt Ink `#101216`
  3-blade rotors/hubs and mouth; 28×12 cells with half-block glyphs; three
  palette colours only. An earlier detached-GPU-card variant is the archived
  fallback; older rectangular-eye mascots are archived under
  `animation/cli/superseded/`.
- **VS Code new-chat hero**: flat three-colour vector of the fan-eyed mascot, transparent background, ember head, cream fan eyes with ink
  rotors, ink mouth; works on light and dark without a theme swap.
- Clear space ≥ 25% of mark height on all sides. Minimum sizes: 16 px for the
  tile icon (with transparent corners preserved), 24 px for the monochrome glyph.
- Do not recolor the spark; do not remove it; do not place text inside the tile.
  Do not revert to a solid-fill monochrome K.
