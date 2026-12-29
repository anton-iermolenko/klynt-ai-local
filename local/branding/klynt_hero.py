#!/usr/bin/env python3
"""Build the Klynt VS Code new-chat hero asset from the chosen fan-eyed mascot.

Produces the transparent vector master + PNG exports and simulated
light/dark/narrow VS Code welcome previews that replace the old
K + 'Klynt' lockup with the fan-eyed mascot.

Note: the installed assets/branding/klynt-mascot-hero.svg has diverged from
this script's output (fan-animation rotor groups were added to the SVG
by hand and the base kept plain); treat this script's output as the editable
vector baseline, not a byte-exact reproduction.

Outputs go under $KLYNT_BRANDING_OUT (default: <system temp>/klynt-branding).
See local/branding/README.md for the venv setup. Run from anywhere:

    local/branding/.venv/bin/python local/branding/klynt_hero.py
"""
from __future__ import annotations

import hashlib
import io
import json
import math
import os
import tempfile
from pathlib import Path

import cairosvg
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
# Build output root; override with KLYNT_BRANDING_OUT to choose where builds land.
BRAND = Path(os.environ.get("KLYNT_BRANDING_OUT", str(Path(tempfile.gettempdir()) / "klynt-branding")))
HERO = BRAND / "hero"
PREV = BRAND / "previews"
REVIEW = BRAND / "review"
SRC = BRAND / "source"
# Tracked branding masters in the repo (the installed glyph).
REPO_BRANDING = ROOT / "assets" / "branding"

EMBER = "#FF7A3D"
CREAM = "#FFF4E6"
INK = "#101216"
BONE = "#F4F1EA"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
CODICON_TTF = Path("/usr/lib/code-server/lib/vscode/out/media/codicon.ttf")
CODICONS = [0xEAF0, 0xEA6D, 0xEA68, 0xEB2C, 0xEAE6]

# Canvas / mascot geometry (1 unit = 1 terminal cell column = 600/26 px)
VIEW_W, VIEW_H = 640, 555
HEAD_X, HEAD_Y, HEAD_W, HEAD_H, HEAD_RX = 20, 24, 600, 369.2, 90
BODY_X, BODY_Y, BODY_W, BODY_H, BODY_RX = 181.5, 370, 276.9, 161, 62
EYE_R = 92.3
EYE_CY = 208.6
EYE_CX = (158.5, 481.5)
INK_HUB_R = 22.5
MOUTH = (296.9, 300.9, 46.2, 46.2)  # x, y, w, h


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def blade_path(cx: float, cy: float, R: float, angle_deg: float) -> str:
    """Curved GPU-fan blade polygon: narrow at hub, wider and swept outward."""
    a0 = math.radians(angle_deg)
    r0, r1 = 0.17, 0.94
    sweep = 0.62
    hw0, hw1 = 0.055, 0.24
    n = 22
    outer, inner = [], []
    for i in range(n + 1):
        t = i / n
        r = r0 + (r1 - r0) * t
        base = a0 + sweep * t
        hw = hw0 + (hw1 - hw0) * t
        outer.append((cx + R * r * math.cos(base + hw), cy + R * r * math.sin(base + hw)))
        inner.append((cx + R * r * math.cos(base - hw), cy + R * r * math.sin(base - hw)))
    pts = outer + inner[::-1]
    cmds = [f"M{pts[0][0]:.2f} {pts[0][1]:.2f}"]
    cmds += [f"L{p[0]:.2f} {p[1]:.2f}" for p in pts[1:]]
    cmds.append("Z")
    return " ".join(cmds)


def fan_svg(cx: float, cy: float, R: float) -> str:
    parts = [f'<circle cx="{cx:.2f}" cy="{cy:.2f}" r="{R:.2f}" fill="{CREAM}"/>']
    for ang in (78, 198, 318):
        parts.append(f'<path d="{blade_path(cx, cy, R, ang)}" fill="{INK}"/>')
    parts.append(f'<circle cx="{cx:.2f}" cy="{cy:.2f}" r="{INK_HUB_R:.2f}" fill="{INK}"/>')
    return "\n    ".join(parts)


def hero_svg() -> str:
    mx, my, mw, mh = MOUTH
    eyes = "\n    ".join(fan_svg(cx, EYE_CY, EYE_R) for cx in EYE_CX)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{VIEW_W}" height="{VIEW_H}" viewBox="0 0 {VIEW_W} {VIEW_H}" role="img" aria-labelledby="title desc">
  <title id="title">Klynt mascot</title>
  <desc id="desc">Klynt mascot: an ember-orange robot with a wide GPU-shroud head, two circular eyes made of three-blade GPU fans (Flint Cream discs with Basalt Ink rotors), a small ink mouth and ember shoulders. Flat three-colour vector artwork on transparent background.</desc>
  <rect x="{BODY_X:.1f}" y="{BODY_Y}" width="{BODY_W:.1f}" height="{BODY_H}" rx="{BODY_RX}" fill="{EMBER}"/>
  <rect x="{HEAD_X}" y="{HEAD_Y}" width="{HEAD_W}" height="{HEAD_H}" rx="{HEAD_RX}" fill="{EMBER}"/>
  <g>
    {eyes}
  </g>
  <rect x="{mx:.1f}" y="{my:.1f}" width="{mw:.1f}" height="{mh:.1f}" rx="9" fill="{INK}"/>
</svg>
'''


def render_svg(svg_text: str, width: int) -> Image.Image:
    png = cairosvg.svg2png(bytestring=svg_text.encode(), output_width=width)
    return Image.open(io.BytesIO(png)).convert("RGBA")


def codicon(cp: int, size: int, color: str) -> Image.Image:
    f = ImageFont.truetype(str(CODICON_TTF), size)
    im = Image.new("RGBA", (size * 2, size * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.text((size // 2, size // 2), chr(cp), font=f, fill=color)
    bbox = im.getbbox()
    return im.crop(bbox) if bbox else im


def paste_center(dst: Image.Image, src: Image.Image, x: int, y: int, w: int, h: int) -> None:
    dst.paste(src, (x + (w - src.width) // 2, y + (h - src.height) // 2), src)


def draw_mockup(path: Path, theme: str, hero_img: Image.Image) -> None:
    if theme == "light":
        outer, panel, header_bg, border, fg, muted, input_bg, sel = "#F3F3F3", "#FFFFFF", "#F8F8F8", "#E5E5E5", "#1F1F1F", "#6B6B6B", "#F3F3F3", "#E4E6F1"
    else:
        outer, panel, header_bg, border, fg, muted, input_bg, sel = "#181818", "#1F1F1F", "#252526", "#3C3C3C", "#D4D4D4", "#9D9D9D", "#2A2D2E", "#37373D"
    W, H = 1020, 660
    im = Image.new("RGB", (W, H), outer)
    d = ImageDraw.Draw(im)
    d.text((20, 12), f"Simulated VS Code new-chat / welcome ({theme}) — mascot hero replaces K + Klynt lockup (not a product screenshot)", font=font(FONT_BOLD, 14), fill=fg if theme == "dark" else "#1F1F1F")
    panels = [
        ("Normal sidebar — 330 px, mascot 168 px", 20, 44, 330),
        ("Narrow sidebar — 260 px, mascot 124 px", 370, 44, 260),
    ]
    for label, px, py, pw in panels:
        ph = 580
        # panel
        d.rectangle([px, py, px + pw, py + ph], fill=panel, outline=border)
        # activity bar
        abw = 40
        d.rectangle([px, py, px + abw, py + ph], fill=header_bg, outline=border)
        d.rectangle([px + abw, py, px + pw, py + 34], fill=header_bg, outline=border)
        d.text((px + abw + 12, py + 9), "KLYNT", font=font(FONT_BOLD, 11), fill=fg)
        d.text((px + 8, py + 10), "‹", font=font(FONT_REG, 12), fill=muted)
        cy = py + 46
        for cp in CODICONS:
            g = codicon(cp, 20, muted)
            paste_center(im, g, px + 8, cy, 24, 24)
            cy += 36
        # selected Klynt glyph (installed repo master, falling back to local build output)
        d.rounded_rectangle([px + 5, py + ph - 46, px + 35, py + ph - 14], radius=4, fill=sel)
        glyph_path = REPO_BRANDING / "klynt-glyph-currentcolor.svg"
        if not glyph_path.exists():
            glyph_path = SRC / "klynt-glyph-currentcolor.svg"
        gsvg = glyph_path.read_text().replace("currentColor", fg)
        paste_center(im, render_svg(gsvg, 20), px + 10, py + ph - 42, 20, 20)
        # content
        cw = pw - abw
        cx = px + abw
        scale = 168 if pw > 300 else 124
        w_img = scale
        h_img = int(round(scale * VIEW_H / VIEW_W))
        mascot = hero_img.resize((w_img, h_img), Image.LANCZOS)
        im.paste(mascot, (cx + (cw - w_img) // 2, py + 78), mascot)
        # Heading under mascot
        hy = py + 78 + h_img + 22
        fh = font(FONT_BOLD, 19 if pw > 300 else 15)
        text = "What can I do for you?"
        tw = d.textlength(text, font=fh)
        # shrink font for narrow if needed
        if tw > cw - 24:
            fh = font(FONT_BOLD, 13)
            tw = d.textlength(text, font=fh)
        d.text((cx + (cw - tw) / 2, hy), text, font=fh, fill=fg)
        # input box
        ix0, ix1 = cx + 18, cx + cw - 18
        iy0, iy1 = hy + 52, hy + 86
        d.rounded_rectangle([ix0, iy0, ix1, iy1], radius=5, fill=input_bg, outline=border)
        d.text((ix0 + 10, iy0 + 9), "> What can I do for you?", font=font(FONT_REG, 11 if pw > 300 else 10), fill=muted)
        # small quick hints
        d.text((ix0, iy1 + 12), "Use / for slash commands", font=font(FONT_REG, 10), fill=muted)
        d.text((px + 8, py + ph - 18), label.split(" — ")[0], font=font(FONT_REG, 9), fill=muted)
        # caption above
        # (labels drawn below panel title area instead to avoid clutter)
    # Before/after reference strip on the right
    rx = 650
    d.rectangle([rx, 44, W - 20, 44 + 270], fill=panel, outline=border)
    d.text((rx + 14, 54), "Before: K glyph + Klynt wordmark", font=font(FONT_BOLD, 12), fill=fg)
    old_path = SRC / "superseded" / "klynt-glyph-currentcolor.svg"
    if old_path.exists():
        old_svg = old_path.read_text().replace("currentColor", fg)
        old_logo = render_svg(old_svg, 64)
        im.paste(old_logo, (rx + 60, 90), old_logo)
    else:
        # The superseded legacy master is an optional review input; label the
        # strip when it is absent.
        d.text((rx + 30, 100), "(legacy glyph not available)", font=font(FONT_REG, 11), fill=muted)
    d.text((rx + 140, 114), "Klynt", font=font(FONT_BOLD, 24), fill=fg)
    d.text((rx + 54, 168), "What can I do for you?", font=font(FONT_BOLD, 16), fill=fg)
    d.text((rx + 24, 204), "Replaced by the fan-eyed mascot hero asset.", font=font(FONT_REG, 11), fill=muted)
    d.text((rx + 24, 222), "Wordmark removed from the new-chat header block.", font=font(FONT_REG, 11), fill=muted)
    # credits / notes box
    d.rectangle([rx, 334, W - 20, 44 + 580], fill=panel, outline=border)
    d.text((rx + 14, 346), "Hero asset usage", font=font(FONT_BOLD, 12), fill=fg)
    lines = [
        "Asset: klynt-mascot-hero.png",
        "  (1024x888, transparent background)",
        "Source: klynt-mascot-hero.svg (640x555)",
        "Display: ~168 px normal sidebar,",
        "  ~124 px narrow sidebar; height auto",
        "Flat 3-colour PNG, light + dark safe",
        "Alt text: Klynt mascot",
        "",
        "No overflow at 260 px sidebar width;",
        "mascot scales proportionally",
        "(viewBox aspect 640:555 = 1.153).",
    ]
    for i, line in enumerate(lines):
        d.text((rx + 14, 372 + i * 20), line, font=font(FONT_REG, 11), fill=fg if line else muted)
    d.text((rx + 14, 604), "Simulated mockup — not a product screenshot.", font=font(FONT_REG, 10), fill=muted)
    im.save(path)


def main() -> None:
    HERO.mkdir(parents=True, exist_ok=True)
    PREV.mkdir(parents=True, exist_ok=True)
    REVIEW.mkdir(parents=True, exist_ok=True)
    svg = hero_svg()
    svg_path = HERO / "klynt-mascot-hero.svg"
    svg_path.write_text(svg)
    png1024 = HERO / "klynt-mascot-hero.png"
    render_svg(svg, 1024).save(png1024)
    png512 = HERO / "klynt-mascot-hero-512.png"
    render_svg(svg, 512).save(png512)
    png256 = HERO / "klynt-mascot-hero-256.png"
    render_svg(svg, 256).save(png256)

    hero_img = Image.open(png1024).convert("RGBA")
    draw_mockup(PREV / "hero-mockup-light.png", "light", hero_img)
    draw_mockup(PREV / "hero-mockup-dark.png", "dark", hero_img)

    summary = {
        "task": "VS Code new-chat hero (fan-eyed mascot)",
        "variant": "v2 fan-eyed mascot",
        "viewBox": [VIEW_W, VIEW_H],
        "aspect": round(VIEW_W / VIEW_H, 4),
        "colors": [EMBER, CREAM, INK],
        "artifacts": {
            "svg": {"path": "hero/klynt-mascot-hero.svg", "bytes": svg_path.stat().st_size, "sha256": sha256(svg_path)},
            "png_1024": {"path": "hero/klynt-mascot-hero.png", "width": 1024, "height": round(1024 * VIEW_H / VIEW_W), "bytes": png1024.stat().st_size, "sha256": sha256(png1024)},
            "png_512": {"path": "hero/klynt-mascot-hero-512.png", "width": 512, "height": round(512 * VIEW_H / VIEW_W), "bytes": png512.stat().st_size, "sha256": sha256(png512)},
            "png_256": {"path": "hero/klynt-mascot-hero-256.png", "width": 256, "height": round(256 * VIEW_H / VIEW_W), "bytes": png256.stat().st_size, "sha256": sha256(png256)},
        },
        "previews": ["previews/hero-mockup-light.png", "previews/hero-mockup-dark.png"],
        "recommended_display": {"normal_width_px": 168, "narrow_width_px": 124, "height": "auto"},
        "alt_text": "Klynt mascot",
    }
    (REVIEW / "hero-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
