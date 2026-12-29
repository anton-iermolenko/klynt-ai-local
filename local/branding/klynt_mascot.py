#!/usr/bin/env python3
"""Klynt CLI two-eye mascot pixel-art library (shared by klynt_cli_mascot.py).

Library module imported by klynt_cli_mascot.py (Grid, render_terminal,
home_mockup, palette constants). Running this file directly builds a legacy
frame set for reference; the installed CLI mascot is the fan-eyed build
(klynt_cli_mascot.py).

Outputs go under $KLYNT_BRANDING_OUT (default: <system temp>/klynt-branding).
See local/branding/README.md for the venv setup.
"""
from __future__ import annotations

import json
import math
import os
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
# Build output root; override with KLYNT_BRANDING_OUT to choose where builds land.
BRAND = Path(os.environ.get("KLYNT_BRANDING_OUT", str(Path(tempfile.gettempdir()) / "klynt-branding")))
CLI = BRAND / "animation" / "cli"
PREV = BRAND / "previews"
FRAMES_DIR = CLI / "mascot-preview-frames"

EMBER = "#FF7A3D"
CREAM = "#FFF4E6"
INK = "#101216"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
FONT_MONO_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"

W, ROWS = 28, 12
CX, CY = 13.5, 2.5  # fan centre in the 28 x 6 pixel rotor area


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


class Grid:
    """Cell grid: each cell is (half-block char, colour). One fg colour per cell."""

    def __init__(self) -> None:
        self.c: list[list[tuple[str, str] | None]] = [[None] * W for _ in range(ROWS)]

    def put(self, x: int, y: int, ch: str, col: str) -> None:
        if 0 <= x < W and 0 <= y < ROWS:
            self.c[y][x] = (ch, col)

    def rect(self, x0: int, x1: int, y0: int, y1: int, col: str, ch: str = "█") -> None:
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.put(x, y, ch, col)

    def rounded(self, x0: int, x1: int, y0: int, y1: int, col: str) -> None:
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                ch = "█"
                if y == y0 and x in (x0, x1):
                    ch = "▄"
                if y == y1 and x in (x0, x1):
                    ch = "▀"
                self.put(x, y, ch, col)

    def to_frame(self) -> dict:
        rows: list[str] = []
        colors: dict[str, str] = {}
        for y in range(ROWS):
            s = ""
            for x in range(W):
                cell = self.c[y][x]
                if cell is None:
                    s += " "
                else:
                    ch, col = cell
                    s += ch
                    if col.lower() != EMBER.lower():
                        colors[f"{x},{y}"] = col.lower()
            rows.append(s)
        return {"rows": rows, "colors": colors}


def fan_pixels(phase: int) -> dict[tuple[int, int], str]:
    """Three-blade GPU-fan rotor in a 28 x 6 pixel strip (cols 7..20, rows 0..2)."""
    x0, x1 = 7, 21
    rx = (x1 - x0) / 2.0 - 0.5
    ry = 3 - 0.45
    hub = 0.24
    band = (0.72, 1.02)
    blade = 0.36
    theta0 = phase * (2 * math.pi / 3) / 4  # four phases = one third turn (3 blades)
    pix: dict[tuple[int, int], str] = {}
    for py in range(6):
        for px in range(x0, x1):
            em = cr = 0
            for sy in range(4):
                for sx in range(4):
                    fx = px + (sx + 0.5) / 4
                    fy = py + (sy + 0.5) / 4
                    dx = (fx - CX) / rx
                    dy = (fy - CY) / ry
                    r = math.hypot(dx, dy)
                    if r <= hub:
                        cr += 1
                    elif band[0] <= r <= band[1]:
                        em += 1
                    elif r < band[0]:
                        ang = math.atan2(dy, dx)
                        for k in range(3):
                            a = theta0 + k * 2 * math.pi / 3
                            da = (ang - a + math.pi) % (2 * math.pi) - math.pi
                            if abs(da) < blade and r > hub:
                                em += 1
                                break
            total = 16
            # keep the hub to its stable centre cells: cols 12..14, cell row 1
            in_hub_cell = px in (12, 13, 14) and py in (2, 3)
            if cr >= total * 0.40 and in_hub_cell:
                pix[(px, py)] = "cream"
            elif em >= total * 0.30 and not (px in (12, 13, 14) and py in (2, 3)):
                pix[(px, py)] = "ember"
    return pix


def place_fan(g: Grid, phase: int) -> None:
    pix = fan_pixels(phase)
    for row in range(3):
        for x in range(7, 21):
            top = pix.get((x, 2 * row))
            bot = pix.get((x, 2 * row + 1))
            if not top and not bot:
                continue
            if top and bot:
                c = top if top == bot else ("cream" if "cream" in (top, bot) else top)
                g.put(x, row, "█", EMBER if c == "ember" else CREAM)
            else:
                c = top or bot
                g.put(x, row, "▀" if top else "▄", EMBER if c == "ember" else CREAM)
    # stable 3 x 1 cell cream hub (3 x 2 px) centred at x = 13.5, pixel rows 2..3
    g.rect(12, 14, 1, 1, CREAM)


def draw_pupils(g: Grid, look: str) -> None:
    if look in ("center", "left", "right"):
        off = {"center": 1, "left": 0, "right": 2}[look]
        g.rect(6 + off, 7 + off, 5, 6, INK)
        g.rect(16 + off, 17 + off, 5, 6, INK)
    else:
        off = {"down": 1, "down_left": 0, "down_right": 2}[look]
        g.rect(6 + off, 7 + off, 6, 7, INK)
        g.rect(16 + off, 17 + off, 6, 7, INK)


def draw_face(g: Grid, eye: str, look: str) -> None:
    if eye == "open":
        g.rect(6, 11, 4, 7, CREAM)
        g.rect(16, 21, 4, 7, CREAM)
        draw_pupils(g, look)
        g.rect(13, 14, 8, 8, INK)  # mouth
    elif eye == "half":
        g.rect(6, 11, 6, 7, CREAM)
        g.rect(16, 21, 6, 7, CREAM)
        off = {"left": 0, "center": 1, "right": 2}.get(look, 1)
        g.rect(6 + off, 7 + off, 6, 6, INK)
        g.rect(16 + off, 17 + off, 6, 6, INK)
        g.rect(13, 14, 8, 8, INK)
    elif eye == "closed":
        g.rect(6, 11, 7, 7, CREAM)
        g.rect(16, 21, 7, 7, CREAM)
        g.rect(13, 14, 8, 8, INK)


def robot(phase: int = 0, eye: str = "open", look: str = "center") -> dict:
    g = Grid()
    place_fan(g, phase)
    g.rounded(3, 24, 3, 9, EMBER)  # head rows 3..9 (22 cols wide)
    g.rounded(8, 19, 10, 11, EMBER)  # shoulders / base rows 10..11
    draw_face(g, eye, look)
    return g.to_frame()


def build_sets() -> dict:
    sets = {
        "idle": {
            "frame_ms": 180,
            "loop": True,
            "frames": [robot(p, "open", "center") for p in range(4)],
        },
        "typing": {
            "frame_ms": 80,
            "loop": True,
            "frames": [
                robot(0, "open", "down_left"),
                robot(1, "open", "down"),
                robot(2, "open", "down_right"),
                robot(3, "open", "down"),
            ],
        },
        "look_left": {
            "frame_ms": 180,
            "loop": True,
            "frames": [robot(0, "open", "left"), robot(2, "open", "left")],
        },
        "look_right": {
            "frame_ms": 180,
            "loop": True,
            "frames": [robot(0, "open", "right"), robot(2, "open", "right")],
        },
        "blink": {
            "frame_ms": 70,
            "loop": False,
            "frames": [robot(0, "half", "center"), robot(1, "closed", "center"), robot(2, "half", "center")],
        },
    }
    return {
        "schema": 2,
        "name": "klynt-mascot",
        "description": "Klynt CLI two-eye mascot with GPU-fan cap; eyes follow typing and movement.",
        "cols": W,
        "rows": ROWS,
        "default_color": EMBER,
        "palette_hint": {"klynt-ember": EMBER, "flint-cream": CREAM, "basalt-ink": INK},
        "states": ["idle", "typing", "look_left", "look_right", "blink"],
        "sets": sets,
        "static": robot(0, "open", "center"),
    }


def render_terminal(frame: dict, cols: int = W, rows: int = ROWS, cw: int = 12, ch: int = 24, bg: str = "#0F1115", label: str | None = None, label_h: int = 0) -> Image.Image:
    w = cols * cw + 48
    h = rows * ch + 32 + label_h
    im = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(im)
    if label:
        d.text((24, 10), label, font=font(FONT_MONO, 12), fill="#9A948B" if bg != "#F6F4EF" else "#6B665E")
    y0 = 16 + label_h
    for ry, row in enumerate(frame["rows"]):
        for cx, chx in enumerate(row):
            if chx == " ":
                continue
            col = frame["colors"].get(f"{cx},{ry}", EMBER)
            px = 24 + cx * cw
            py = y0 + ry * ch
            if chx == "█":
                d.rectangle([px, py, px + cw - 1, py + ch - 1], fill=col)
            elif chx == "▀":
                d.rectangle([px, py, px + cw - 1, py + ch // 2 - 1], fill=col)
            elif chx == "▄":
                d.rectangle([px, py + ch // 2, px + cw - 1, py + ch - 1], fill=col)
    return im


def render_sheet(data: dict, path: Path, bg: str, title: str) -> None:
    frames: list[tuple[str, dict]] = []
    for name, s in data["sets"].items():
        for i, fr in enumerate(s["frames"]):
            frames.append((f"{name} {i} ({s['frame_ms']} ms)", fr))
    cw, ch = 10, 20
    fw, fh = W * cw, ROWS * ch
    cols_per_row = 4
    pad, gapx, gapy, label_h = 20, 20, 44, 52
    row_count = (len(frames) + cols_per_row - 1) // cols_per_row
    w = pad * 2 + cols_per_row * fw + (cols_per_row - 1) * gapx
    h = 56 + row_count * (fh + label_h + gapy) + pad
    im = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(im)
    d.text((pad, 16), title, font=font(FONT_BOLD, 18), fill="#E8E3DA" if bg != "#F6F4EF" else "#22262B")
    for i, (lab, fr) in enumerate(frames):
        rx, ry = i % cols_per_row, i // cols_per_row
        x0 = pad + rx * (fw + gapx)
        y0 = 56 + ry * (fh + label_h + gapy)
        d.text((x0, y0 + 10), lab, font=font(FONT_MONO, 12), fill="#9A948B" if bg != "#F6F4EF" else "#6B665E")
        y_off = y0 + 34
        for ryy, row in enumerate(fr["rows"]):
            for cxx, chx in enumerate(row):
                if chx == " ":
                    continue
                col = fr["colors"].get(f"{cxx},{ryy}", EMBER)
                px = x0 + cxx * cw
                py = y_off + ryy * ch
                if chx == "█":
                    d.rectangle([px, py, px + cw - 1, py + ch - 1], fill=col)
                elif chx == "▀":
                    d.rectangle([px, py, px + cw - 1, py + ch // 2 - 1], fill=col)
                elif chx == "▄":
                    d.rectangle([px, py + ch // 2, px + cw - 1, py + ch - 1], fill=col)
    im.save(path)


def home_mockup(frame: dict, path: Path, bg: str, fg: str, muted: str, panel: str, border: str, accent: str, title: str) -> None:
    """Simulated CLI home screen at 80 x 24 cells to show mascot scale and context."""
    cw, ch = 11, 22
    cols, rows = 80, 24
    w, h = cols * cw + 48, rows * ch + 80
    im = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(im)
    d.text((24, 14), title, font=font(FONT_BOLD, 14), fill=accent)
    # mascot centred horizontally at 12 px cell? reuse 12 x 24 cells at cw=12, ch=24
    mw, mh = W * 12, ROWS * 24
    mx = (w - mw) // 2
    my = 46
    for ryy, row in enumerate(frame["rows"]):
        for cxx, chx in enumerate(row):
            if chx == " ":
                continue
            col = frame["colors"].get(f"{cxx},{ryy}", EMBER)
            px = mx + cxx * 12
            py = my + ryy * 24
            if chx == "█":
                d.rectangle([px, py, px + 11, py + 23], fill=col)
            elif chx == "▀":
                d.rectangle([px, py, px + 11, py + 11], fill=col)
            elif chx == "▄":
                d.rectangle([px, py + 12, px + 11, py + 23], fill=col)
    y = my + mh + 24
    q = "What can I do for you?"
    tw = d.textlength(q, font=font(FONT_BOLD, 24))
    d.text(((w - tw) / 2, y), q, font=font(FONT_BOLD, 24), fill=fg)
    hint = "Use / for slash commands, @ for file mentions, Ctrl+P for menu"
    tw = d.textlength(hint, font=font(FONT_MONO, 14))
    d.text(((w - tw) / 2, y + 46), hint, font=font(FONT_MONO, 14), fill=muted)
    # input box
    bx0, bx1, by0, by1 = 24, w - 24, y + 86, y + 132
    d.rounded_rectangle([bx0, by0, bx1, by1], radius=4, fill=panel, outline=border)
    d.text((bx0 + 16, by0 + 14), "> What can I do for you?", font=font(FONT_MONO, 16), fill=fg)
    # status footer
    fy = by1 + 20
    d.text((24, fy), "openrouter/deepseek/deepseek-v4.1-flash-1214", font=font(FONT_MONO, 14), fill=muted)
    d.text((w - 250, fy), "○ Plan  ● Act  (Tab)", font=font(FONT_MONO, 14), fill=accent)
    d.text((24, fy + 26), "(0 last input) $0.00", font=font(FONT_MONO, 14), fill=muted)
    d.text((24, fy + 52), "klynt-rebrand (local-main)", font=font(FONT_MONO, 14), fill=fg)
    d.text((24, fy + 78), "▶▶ Auto-approve all enabled (Shift+Tab)", font=font(FONT_MONO, 14), fill=accent)
    im.save(path)


def write_static(data: dict) -> None:
    fr = data["static"]
    rows = [r.rstrip() for r in fr["rows"]]
    txt = "\n".join(["Klynt — local-first coding agent", ""] + rows) + "\n"
    (CLI / "klynt-mascot-static.txt").write_text(txt)
    ascii_art = """Klynt - local-first coding agent

            .-.
           (fan)
             |
      .------+------.
     /   .-.   .-.   \\
    |    |o|   |o|    |
    |    '-'   '-'    |
    |       ___       |
     \\     '---'     /
      '-------------'
"""
    (CLI / "klynt-mascot-ascii.txt").write_text(ascii_art)


def build_gif(data: dict) -> list[int]:
    seq: list[tuple[str, int]] = []
    seq += [("idle", i) for i in range(4)] * 2
    seq += [("blink", i) for i in range(3)]
    seq += [("idle", 0)]
    seq += [("look_left", i) for i in range(2)] * 2
    seq += [("look_right", i) for i in range(2)] * 2
    seq += [("typing", i) for i in range(4)] * 3
    seq += [("idle", i) for i in range(4)]
    imgs: list[Image.Image] = []
    dur: list[int] = []
    for name, idx in seq:
        s = data["sets"][name]
        imgs.append(render_terminal(s["frames"][idx]))
        dur.append(s["frame_ms"])
    gif = CLI / "klynt-mascot-preview.gif"
    imgs[0].save(gif, save_all=True, append_images=imgs[1:], duration=dur, loop=0, optimize=True, disposal=2)
    return [len(imgs), gif.stat().st_size]


def main() -> None:
    CLI.mkdir(parents=True, exist_ok=True)
    PREV.mkdir(parents=True, exist_ok=True)
    FRAMES_DIR.mkdir(parents=True, exist_ok=True)
    data = build_sets()
    (CLI / "klynt-mascot-frames.json").write_text(json.dumps(data, indent=2) + "\n")
    write_static(data)

    # per-frame previews for all sets
    for name, s in data["sets"].items():
        for i, fr in enumerate(s["frames"]):
            render_terminal(fr, label=f"{name} frame {i} — {s['frame_ms']} ms", label_h=20).save(
                FRAMES_DIR / f"{name}-{i:02d}.png"
            )

    render_sheet(data, CLI / "klynt-mascot-sheet.png", "#0F1115", "Klynt CLI mascot — frame sets (idle / typing / look_left / look_right / blink)")
    render_sheet(data, PREV / "mascot-dark.png", "#0F1115", "Klynt CLI mascot — dark terminal")
    render_sheet(data, PREV / "mascot-light.png", "#F6F4EF", "Klynt CLI mascot — light terminal")
    gif_info = build_gif(data)
    home_mockup(
        data["sets"]["idle"]["frames"][0],
        PREV / "mascot-home-dark.png",
        "#0F1115", "#F4F1EA", "#9A948B", "#14171C", "#2A2E35", EMBER,
        "Simulated Klynt CLI home (dark terminal) — not a product screenshot",
    )
    home_mockup(
        data["sets"]["typing"]["frames"][1],
        PREV / "mascot-home-light.png",
        "#FFFFFF", "#1A1D22", "#6B665E", "#F6F4EF", "#D8D4CC", "#B34F16",
        "Simulated Klynt CLI home (light terminal) — not a product screenshot",
    )
    summary = {
        "schema": data["schema"],
        "cols": data["cols"],
        "rows": data["rows"],
        "states": {n: {"frames": len(s["frames"]), "frame_ms": s["frame_ms"], "loop": s["loop"]} for n, s in data["sets"].items()},
        "json_bytes": (CLI / "klynt-mascot-frames.json").stat().st_size,
        "gif_frames": gif_info[0],
        "gif_bytes": gif_info[1],
        "static_bytes": (CLI / "klynt-mascot-static.txt").stat().st_size,
        "ascii_bytes": (CLI / "klynt-mascot-ascii.txt").stat().st_size,
    }
    (BRAND / "review" / "mascot-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
