#!/usr/bin/env python3
"""Build the Klynt VS Code activity-bar glyph aligned with Codicons.

Explores thin-stroke K + spark candidates on the 24x24 grid, compares them with
real Codicon glyphs rendered from the host's codicon.ttf, picks a winner and
exports currentcolor / light / dark masters plus 24-128 px PNGs and previews.

The winner masters are the installed assets/branding/klynt-glyph-*.svg files.

Outputs go under $KLYNT_BRANDING_OUT (default: <system temp>/klynt-branding).
See local/branding/README.md for the venv setup. Run from anywhere:

    local/branding/.venv/bin/python local/branding/klynt_glyph.py
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import tempfile
from pathlib import Path

import cairosvg
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
# Build output root; override with KLYNT_BRANDING_OUT to choose where builds land.
BRAND = Path(os.environ.get("KLYNT_BRANDING_OUT", str(Path(tempfile.gettempdir()) / "klynt-branding")))
SRC = BRAND / "source"
ICONS = BRAND / "icons"
PREV = BRAND / "previews"
CAND = BRAND / "candidates" / "glyph-candidates"
REVIEW = BRAND / "review"

EMBER = "#FF7A3D"
CREAM = "#FFF4E6"
INK = "#101216"
BONE = "#F4F1EA"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
CODICON_TTF = Path("/usr/lib/code-server/lib/vscode/out/media/codicon.ttf")

# Codicon glyphs shown in the activity bar (files, search, source control, run, extensions)
CODICONS = {
    "files": 0xEAF0,
    "search": 0xEA6D,
    "source-control": 0xEA68,
    "run": 0xEB2C,
    "extensions": 0xEAE6,
}


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def spark_path(cx: float, cy: float, r: float) -> str:
    return (
        f"M{cx:.2f} {cy-r:.2f} Q{cx+r*0.20:.2f} {cy-r*0.20:.2f} {cx+r:.2f} {cy:.2f} "
        f"Q{cx+r*0.20:.2f} {cy+r*0.20:.2f} {cx:.2f} {cy+r:.2f} "
        f"Q{cx-r*0.20:.2f} {cy+r*0.20:.2f} {cx-r:.2f} {cy:.2f} "
        f"Q{cx-r*0.20:.2f} {cy-r*0.20:.2f} {cx:.2f} {cy-r:.2f} Z"
    )


def glyph_svg(k: str, sw: float, star: str, color: str, description: str) -> str:
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" role="img" aria-labelledby="title desc">
  <title id="title">Klynt</title>
  <desc id="desc">{description}</desc>
  <path d="{k}" fill="none" stroke="{color}" stroke-width="{sw:.1f}" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="{star}" fill="{color}"/>
</svg>
'''


# Candidate K geometries (24x24 grid); winner is j16_big.
CANDIDATES = {
    "g15": dict(k="M4.6 3V21M4.6 12L19.4 3M4.6 12L19.4 21", sw=1.5, star=(14.6, 12.0, 3.0)),
    "h16": dict(k="M4.6 3V21M4.6 12L19.4 3M4.6 12L19.4 21", sw=1.6, star=(14.6, 12.0, 3.0)),
    "i17": dict(k="M4.6 3V21M4.6 12L19.4 3M4.6 12L19.4 21", sw=1.7, star=(14.6, 12.0, 3.1)),
    "j16_big": dict(k="M4.4 2.8V21.2M4.4 12L19.6 2.8M4.4 12L19.6 21.2", sw=1.6, star=(14.7, 12.0, 3.2)),
    "k17_big": dict(k="M4.4 2.8V21.2M4.4 12L19.6 2.8M4.4 12L19.6 21.2", sw=1.7, star=(14.7, 12.0, 3.2)),
    "l16_med": dict(k="M4.8 3.2V20.8M4.8 12L19.2 3.2M4.8 12L19.2 20.8", sw=1.6, star=(14.7, 12.0, 2.9)),
}
WINNER = "j16_big"
DESC_CURRENT = (
    "Codicon-aligned Klynt monochrome glyph: thin-stroke geometric K with a small four-point flint spark in the open counter. "
    "Use the light variant on light backgrounds and the dark variant on dark backgrounds; the currentColor master follows the theme."
)


def render_svg(svg: str, size: int) -> Image.Image:
    png = cairosvg.svg2png(bytestring=svg.encode(), output_width=size, output_height=size)
    return Image.open(io.BytesIO(png)).convert("RGBA")


def coverage(im: Image.Image) -> float:
    a = im.getchannel("A")
    return sum(1 for v in a.get_flattened_data() if v > 32) / (im.width * im.height)


def codicon_glyph(cp: int, size: int, color: str) -> Image.Image:
    f = ImageFont.truetype(str(CODICON_TTF), size)
    im = Image.new("RGBA", (size * 2, size * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.text((size // 2, size // 2), chr(cp), font=f, fill=color)
    bbox = im.getbbox()
    return im.crop(bbox) if bbox else im


def paste_centered(dst: Image.Image, src: Image.Image, box: tuple[int, int, int, int]) -> None:
    x0, y0, x1, y1 = box
    x = x0 + (x1 - x0 - src.width) // 2
    y = y0 + (y1 - y0 - src.height) // 2
    dst.paste(src, (x, y), src)


def build_preview_sheet(winner_svg_current: str) -> None:
    W, H = 1280, 720
    im = Image.new("RGB", (W, H), "#FFFFFF")
    d = ImageDraw.Draw(im)
    d.text((28, 18), "Icon alignment — new Klynt activity-bar glyph beside Codicons (24 px)", font=font(FONT_BOLD, 20), fill="#101216")
    d.text((28, 48), "Codicon glyphs rendered from the host codicon.ttf; candidate labels show opaque-pixel coverage of the 96 px canvas (Codicon bbox coverage 25-47% at 24-48 px).", font=font(FONT_REG, 12), fill="#6B665E")
    f_tiny = font(FONT_REG, 11)
    # Two theme rows + scale row
    row_specs = [("#FFFFFF", "#101216", "Light theme", 86), ("#1F1F1F", "#D4D4D4", "Dark theme", 336)]
    for bg, fg, label, y0 in row_specs:
        d.rectangle([20, y0 - 14, W - 20, y0 + 190], fill=bg)
        d.text((34, y0 - 4), label, font=font(FONT_BOLD, 14), fill=fg if bg == "#FFFFFF" else "#C8C2B8")
        x = 48
        # Codicons at 24 and 48
        for name, cp in CODICONS.items():
            g24 = codicon_glyph(cp, 24, fg)
            g48 = codicon_glyph(cp, 48, fg)
            paste_centered(im, g24, (x, y0 + 30, x + 60, y0 + 90))
            paste_centered(im, g48, (x, y0 + 96, x + 60, y0 + 156))
            d.text((x + 2, y0 + 164), name[:11], font=f_tiny, fill="#8C867E")
            x += 82
        # legacy glyph
        legacy_path = SRC / "superseded" / "klynt-glyph-light.svg"
        if legacy_path.exists():
            legacy = legacy_path.read_text().replace(INK, fg).replace(CREAM, fg)
            im.paste(render_svg(legacy, 24), (x, y0 + 33), render_svg(legacy, 24))
            im.paste(render_svg(legacy, 48), (x, y0 + 96), render_svg(legacy, 48))
            d.text((x + 2, y0 + 164), "legacy (stroke 3.0)", font=f_tiny, fill="#8C867E")
            x += 94
        # candidate/winner new glyph
        win = winner_svg_current.replace("currentColor", fg)
        im.paste(render_svg(win, 24), (x, y0 + 33), render_svg(win, 24))
        im.paste(render_svg(win, 48), (x, y0 + 96), render_svg(win, 48))
        d.text((x + 2, y0 + 164), "winner (1.6)", font=f_tiny, fill="#8C867E")
        x += 94
        # other candidates at 24px with coverage labels
        for cname, spec in CANDIDATES.items():
            if cname == WINNER:
                continue
            svg = glyph_svg(spec["k"], spec["sw"], spark_path(*spec["star"]), "#101216", DESC_CURRENT).replace("#101216", fg)
            im24 = render_svg(svg, 24)
            im.paste(im24, (x, y0 + 33), im24)
            cov = coverage(render_svg(svg, 96))
            d.text((x, y0 + 86), cname, font=f_tiny, fill="#8C867E")
            d.text((x, y0 + 100), f"{cov*100:.1f}%", font=f_tiny, fill="#8C867E")
            x += 72
    # scale row bottom
    d.rectangle([20, 590, W - 20, 690], fill="#F4F1EA")
    d.text((34, 602), "Winner at 16 / 24 / 32 / 48 / 64 / 96 px (light; dark mirrored in deliverables)", font=font(FONT_BOLD, 12), fill="#101216")
    x = 44
    for sz in [16, 24, 32, 48, 64, 96]:
        im_g = render_svg(winner_svg_current.replace("currentColor", INK), sz)
        im.paste(im_g, (x, 630 + (96 - sz) // 2), im_g)
        x += sz + 42
    im.save(PREV / "icon-sheet.png")


def build_activitybar_mockups(winner_svg_current: str) -> None:
    """Side-by-side simulated code-server activity bars: before and after."""
    for theme, bg, fg, sel, label in [
        ("light", "#F3F3F3", "#616161", "#E4E6F1", "light"),
        ("dark", "#181818", "#C5C5C5", "#37373D", "dark"),
    ]:
        W, H = 420, 560
        im = Image.new("RGB", (W, H), bg)
        d = ImageDraw.Draw(im)
        d.text((18, 12), f"Simulated activity bar ({label}) — before vs after", font=font(FONT_BOLD, 13), fill=fg)
        # before and after columns
        cols = [("Before: legacy stroke 3.0", 80), ("After: winner stroke 1.6", 290)]
        for title, cx in cols:
            d.text((cx - 46, 38), title, font=font(FONT_REG, 10), fill=fg)
            cy = 62
            for name, cp in CODICONS.items():
                g = codicon_glyph(cp, 24, fg)
                paste_centered(im, g, (cx - 24, cy, cx + 24, cy + 24))
                cy += 68
            # selected slot with Klynt glyph
            d.rounded_rectangle([cx - 24, cy + 10, cx + 24, cy + 58], radius=5, fill=sel)
            if title.startswith("Before"):
                legacy_path = SRC / "superseded" / "klynt-glyph-light.svg"
                if legacy_path.exists():
                    legacy = legacy_path.read_text().replace(INK, fg).replace(CREAM, fg)
                    g = render_svg(legacy, 24)
                else:
                    # The superseded legacy master is an optional review input;
                    # draw a labelled placeholder when it is absent.
                    g = None
                if g is not None:
                    paste_centered(im, g, (cx - 24, cy + 10, cx + 24, cy + 58))
                else:
                    d.text((cx - 20, cy + 28), "legacy n/a", font=font(FONT_REG, 9), fill=fg)
            else:
                g = render_svg(winner_svg_current.replace("currentColor", fg), 24)
                paste_centered(im, g, (cx - 24, cy + 10, cx + 24, cy + 58))
        im.save(PREV / f"icon-activitybar-{theme}.png")


def build_scale_sheet(winner_svg_current: str) -> None:
    W, H = 640, 360
    im = Image.new("RGB", (W, H), "#FFFFFF")
    d = ImageDraw.Draw(im)
    for row, (bg, fg, name) in enumerate([("#F4F1EA", INK, "light"), ("#101216", CREAM, "dark")]):
        y0 = 20 + row * 170
        d.rectangle([0, y0 - 10, W, y0 + 150], fill=bg)
        d.text((20, y0), f"Klynt glyph — {name} background", font=font(FONT_BOLD, 14), fill=fg)
        x = 24
        for sz in [16, 24, 32, 48, 64, 96]:
            g = render_svg(winner_svg_current.replace("currentColor", fg), sz)
            im.paste(g, (x, y0 + 30 + (96 - sz) // 2), g)
            d.text((x, y0 + 132), f"{sz} px", font=font(FONT_REG, 10), fill=fg)
            x += sz + 34
    im.save(PREV / "icon-scale.png")


def main() -> None:
    PREV.mkdir(parents=True, exist_ok=True)
    REVIEW.mkdir(parents=True, exist_ok=True)
    SRC.mkdir(parents=True, exist_ok=True)
    ICONS.mkdir(parents=True, exist_ok=True)
    CAND.mkdir(parents=True, exist_ok=True)

    # Archive existing glyph masters/icons before writing new versions.
    for sub, names in [
        (SRC / "superseded", ["klynt-glyph-currentcolor.svg", "klynt-glyph-light.svg", "klynt-glyph-dark.svg"]),
    ]:
        sub.mkdir(parents=True, exist_ok=True)
        for name in names:
            p = SRC / name
            if p.exists() and not (sub / name).exists():
                shutil.copy2(p, sub / name)
    legacy_icons = ICONS / "superseded"
    legacy_icons.mkdir(parents=True, exist_ok=True)
    for p in sorted(ICONS.glob("klynt-glyph-*.png")):
        if p.parent == ICONS and not (legacy_icons / p.name).exists():
            shutil.copy2(p, legacy_icons / p.name)

    # Candidate SVGs
    cand_summary = {}
    for name, spec in CANDIDATES.items():
        star = spark_path(*spec["star"])
        svg = glyph_svg(spec["k"], spec["sw"], star, "currentColor", DESC_CURRENT)
        p = CAND / f"{name}.svg"
        p.write_text(svg)
        im96 = render_svg(svg, 96)
        cov = coverage(im96)
        cfg = coverage(render_svg(glyph_svg(spec["k"], spec["sw"], star, INK, DESC_CURRENT), 96))
        cand_summary[name] = {
            "stroke_width": spec["sw"],
            "spark_center": [spec["star"][0], spec["star"][1]],
            "spark_radius": spec["star"][2],
            "coverage_96": round(cov, 4),
            "coverage_on_bbox": round(cfg, 4),
            "svg_sha256": sha256(p),
        }

    win_spec = CANDIDATES[WINNER]
    star = spark_path(*win_spec["star"])
    cur = glyph_svg(win_spec["k"], win_spec["sw"], star, "currentColor", DESC_CURRENT)
    light = glyph_svg(win_spec["k"], win_spec["sw"], star, INK, DESC_CURRENT)
    dark = glyph_svg(win_spec["k"], win_spec["sw"], star, CREAM, DESC_CURRENT)
    (SRC / "klynt-glyph-currentcolor.svg").write_text(cur)
    (SRC / "klynt-glyph-light.svg").write_text(light)
    (SRC / "klynt-glyph-dark.svg").write_text(dark)

    exports = []
    for tone, svg in [("light", light), ("dark", dark)]:
        for sz in [24, 48, 64, 128]:
            out = ICONS / f"klynt-glyph-{tone}-{sz}.png"
            render_svg(svg, sz).save(out)
            exports.append({"path": f"icons/{out.name}", "size": sz, "bytes": out.stat().st_size, "sha256": sha256(out)})

    build_preview_sheet(cur)
    build_activitybar_mockups(cur)
    build_scale_sheet(cur)

    summary = {
        "task": "Klynt activity-bar glyph (Codicon-aligned)",
        "winner": WINNER,
        "winner_spec": {
            "k_path": win_spec["k"],
            "stroke_width": win_spec["sw"],
            "stroke_linecap": "round",
            "stroke_linejoin": "round",
            "spark_path": star,
            "spark_center": [win_spec["star"][0], win_spec["star"][1]],
            "spark_radius": win_spec["star"][2],
        },
        "rationale": "The stroke-3.0 solid-weight K read as a heavy block beside 1.5-2 px outline Codicons. The winner keeps the same geometric K + four-point spark silhouette but reduces stroke to 1.6 with round caps/joins, extends the K to 20 px optical height (y 2.0-22.0 including caps) so it optically matches the 20-24 px Codicon glyphs, and uses a small 3.2-radius filled spark that stays ~3 px clear of the K arms at 24 px.",
        "codicon_reference": str(CODICON_TTF),
        "candidates": cand_summary,
        "masters": {
            "currentcolor": {"path": "source/klynt-glyph-currentcolor.svg", "bytes": (SRC / "klynt-glyph-currentcolor.svg").stat().st_size, "sha256": sha256(SRC / "klynt-glyph-currentcolor.svg")},
            "light": {"path": "source/klynt-glyph-light.svg", "bytes": (SRC / "klynt-glyph-light.svg").stat().st_size, "sha256": sha256(SRC / "klynt-glyph-light.svg")},
            "dark": {"path": "source/klynt-glyph-dark.svg", "bytes": (SRC / "klynt-glyph-dark.svg").stat().st_size, "sha256": sha256(SRC / "klynt-glyph-dark.svg")},
        },
        "exports": exports,
        "previews": ["previews/icon-sheet.png", "previews/icon-activitybar-light.png", "previews/icon-activitybar-dark.png", "previews/icon-scale.png"],
    }
    (REVIEW / "icon-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({k: summary[k] for k in ["winner", "masters", "exports"]}, indent=2))


if __name__ == "__main__":
    main()
