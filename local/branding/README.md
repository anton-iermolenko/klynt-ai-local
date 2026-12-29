# Branding build tooling

Deterministic generators for the Klynt branding assets that ship in the
repository. All builds are pure vector/pixel generation — no network calls and
no image-model usage.

## What ships where

| Generator | Repo assets it produces / baselines |
| --- | --- |
| `klynt_cli_mascot.py` | CLI mascot frame sets (schema 2, 28x12, fan eyes) — basis for `apps/cli/src/tui/components/klynt-frames.generated.json` |
| `klynt_glyph.py` | `assets/branding/klynt-glyph-{currentcolor,light,dark}.svg` + glyph PNGs (Codicon-aligned winner `j16_big`) |
| `klynt_hero.py` | `assets/branding/klynt-mascot-hero.svg` baseline + PNG exports |
| `klynt_mascot.py` | Library dependency of `klynt_cli_mascot.py` (Grid, terminal/mockup renderers, palette). Its own `main()` builds a legacy frame set; run it only for reference. |

Design references:

- `specs/CLI-MASCOT-SPEC.md` — CLI mascot behaviour + integration spec (frame sets, timers, fallbacks, tests)
- `specs/PALETTE-TYPOGRAPHY.md` — colors, contrast, type stacks, mark/glyph/mascot construction rules
- `specs/palette.json` — machine-readable palette

The specs use the scripts' build-output layout for artifact paths; see
"Running" below for where that root lives.

## Known divergence

The installed `assets/branding/klynt-mascot-hero.svg` is **not** a byte-exact
`klynt_hero.py` output: the fan-animation rotor groups were added to the SVG
by hand (commits `d8843ed2a0`, `0ee54f827a`) and the base kept plain. Treat the
script output as the editable vector baseline; when rebuilding the hero,
re-apply the fan rig from the installed SVG.

The review mockups optionally reference a superseded legacy glyph master; when
those are absent the scripts draw labelled placeholders instead of failing.

## Setup

Requires Python 3 with Pillow + CairoSVG in a project-local venv (the repo
`.gitignore` already covers `.venv`):

```bash
python3 -m venv local/branding/.venv
local/branding/.venv/bin/pip install pillow cairosvg
```

Previews also need the system DejaVu fonts (present on this workstation) and,
for the Codicon comparison sheets, the host `codicon.ttf`
(`/usr/lib/code-server/lib/vscode/out/media/codicon.ttf`, configurable via the
`CODICON_TTF` constant).

## Running

All output goes to `$KLYNT_BRANDING_OUT` (default: `<system temp>/klynt-branding/`),
never into the repo.

```bash
export KLYNT_BRANDING_OUT=/tmp/klynt-branding   # optional
local/branding/.venv/bin/python local/branding/klynt_cli_mascot.py
local/branding/.venv/bin/python local/branding/klynt_glyph.py
local/branding/.venv/bin/python local/branding/klynt_hero.py
```

After any regeneration, compare against the tracked files under
`assets/branding/`, `apps/cli/src/tui/components/klynt-frames.generated.json`
and `apps/vscode/webview-ui/src/assets/` before proposing updates, and run the
webview/CLI tests for the touched surface.

Note: the mascot generator writes 2-space-indented JSON, while the tracked
`klynt-frames.generated.json` is repo-formatter (biome) formatted. After
copying a regenerated file over the tracked one, re-run the repo formatter
(`bunx --bun @biomejs/biome format --write apps/cli/src/tui/components/klynt-frames.generated.json`)
and review the data diff rather than whitespace.