# Klynt branding

The Klynt mark is a geometric K with a four-point flint spark at its junction, set on a basalt ink tile with the warm ember and flint cream palette. It represents a local-first coding agent built for sustained coding and investigation.

- `klynt-mark.svg`: editable colour master (Basalt Ink rounded square tile); `klynt-mark-1024.png` is its 1024 × 1024 RGBA raster export.
- `klynt-mark-transparent.svg`: tight transparent master for dark surfaces (the cream spark needs a dark background).
- `klynt-glyph-currentcolor.svg`: 24 × 24 re-weighted monochrome glyph (stroke + spark, `currentColor`) used for the activity-bar icon and UI logo; matched byte-for-byte to `apps/vscode/assets/icons/icon.svg`.
- `klynt-glyph-light.svg`: 24 × 24 explicit light-background glyph (Basalt Ink `#101216`).
- `klynt-glyph-dark.svg`: 24 × 24 explicit dark-background glyph (Flint Cream `#FFF4E6`).
- `klynt-banner.png`: 2240 × 680 README banner raster; `klynt-banner-1120.png` is its 1120 × 340 native crisp export. Banner copy: kicker **BUILT FOR LOCAL AI**, wordmark **Klynt**, descriptor **A workflow for sustained coding and investigation.**, characteristics **Compaction · Execution · Autonomy**.
- `klynt-about-art-1024.png`: 1024 × 1024 K-branded About artwork (the K tile on radial basalt facets); the bundled 640 × 640 webview copy lives at `apps/vscode/webview-ui/src/assets/klynt-about-art-640.png`.

The primary tagline is **Built for Local AI.** with the descriptor **A workflow for sustained coding and investigation.** and characteristics **Compaction · Execution · Autonomy**. The banner uses Arial/Helvetica with system sans-serif fallback; the mark and glyph contain no font dependency. The root README uses the banner with the tagline block below the image. `local/release.py` copies that README, banner and PNG compaction diagrams into the VSIX during a build, then restores source files. SVG diagram sources are retained in [assets/docs](../docs/README.md). `local/release.json` owns the release display name and description; a branding edit does not increment the version or create a release.

VS Code icon targets live in `apps/vscode/assets/icons/`: `icon.png` (128 × 128 RGBA) is the extension icon, and `icon.svg` (24 × 24 `currentColor` re-weighted glyph) is the activity-bar icon. The CLI uses the two-eye mascot frame set (schema 2, 28 × 12, five sets plus static) in `apps/cli/src/tui/components/klynt-frames.generated.json`; its static and ASCII fallbacks live in `apps/cli/src/tui/components/klynt-splash-static.ts` and `klynt-splash-static.txt`. The F3 pulse assets (`klynt-pulse-sheet-6x4.png`, `klynt-pulse-128.gif`) remain the VS Code webview welcome/chat animation in `apps/vscode/webview-ui/src/assets/klynt/`. Upstream Cline artwork is no longer shipped in Klynt branding surfaces; required Apache-2.0 copyright and Cline original-creation credit remain in `LICENSE`, `apps/vscode/LICENSE` and the README/About pages.
