#!/usr/bin/env python3
"""Build the Klynt CLI mascot iterations and chosen frame set.

Two deterministic pixel-art iterations:
  V1 - dual-fan GPU card above a slightly smaller robot head
  V2 - fan eyes: wide GPU-shroud head whose two circular eyes are 3-blade fans

Both keep the schema-2 frame format, 28x12 grid, timings, state machine and
two-eye following behaviour.  V2 is the chosen winner; its outputs
are the basis for the installed apps/cli/src/tui/components/klynt-frames.generated.json.

Outputs go under $KLYNT_BRANDING_OUT (default: <system temp>/klynt-branding).
See local/branding/README.md for the venv setup. Run from anywhere:

    local/branding/.venv/bin/python local/branding/klynt_cli_mascot.py
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
from pathlib import Path

from PIL import Image

import klynt_mascot as km
from klynt_mascot import CREAM, EMBER, INK, ROWS, W, Grid, font, home_mockup, render_terminal

ROOT = Path(__file__).resolve().parents[2]
# Build output root; override with KLYNT_BRANDING_OUT to choose where builds land.
BRAND = Path(os.environ.get("KLYNT_BRANDING_OUT", str(Path(tempfile.gettempdir()) / "klynt-branding")))
CLI = BRAND / "animation" / "cli"
PREV = BRAND / "previews"
CAND = BRAND / "candidates" / "mascot"
REVIEW = BRAND / "review"

V2_ASCII = """Klynt - local-first coding agent

     .-----------------.
    /  .-.       .-.   \\
   |  ( o )     ( o )   |
   |   '-'       '-'    |
   |         _          |
   |        (_)         |
    \\    .---------.   /
     '-----------------'
        |         |
       '-----------'
"""

V1_ASCII = """Klynt - local-first coding agent

     .-----------------.
    /  .-.       .-.   \\
   |   '-'       '-'    |
    '-----------------'
        .-----------.
       |  .-.   .-.  |
       |  ( o ) ( o )|
       |    _   _    |
        '-----------'
          '-------'
"""

# 8-column eye disc: 8x8 square-unit circle (rows are 2 units tall)
SPANS8 = {0: (1, 6), 1: (0, 7), 2: (0, 7), 3: (1, 6)}
SPANS8x3 = {0: (1, 6), 1: (0, 7), 2: (1, 6)}

# Hand-tuned 3-blade fan rotor arms for the 8x4 cell eye (relative cells)
ARMS8 = [
    [[(3, 0), (2, 0)], [(5, 2), (6, 2)], [(1, 2), (1, 3)]],
    [[(5, 0), (6, 1)], [(5, 2), (5, 3)], [(1, 2), (2, 1)]],
    [[(4, 0), (5, 0)], [(6, 1), (6, 2)], [(1, 3), (2, 2)]],
    [[(2, 0), (2, 1)], [(6, 1), (5, 2)], [(4, 3), (3, 3)]],
]
HUB8 = [(3, 1), (4, 1), (3, 2), (4, 2)]

# 8x3 cell fan rotor (V1 GPU card fans), relative cells
ARMS8x3 = [
    [[(4, 0)], [(5, 2)], [(1, 1)]],
    [[(5, 0)], [(4, 2)], [(2, 2)]],
    [[(3, 0)], [(4, 2)], [(1, 1)]],
    [[(4, 0)], [(2, 2)], [(2, 0)]],
]
HUB8x3 = [(3, 1), (4, 1)]

LOOK_SHIFT = {
    "center": (0, 0),
    "left": (-1, 0),
    "right": (1, 0),
    "down": (0, 1),
    "down_left": (-1, 1),
    "down_right": (1, 1),
}


def fan_eye(g: Grid, x0: int, y0: int, spans: dict[int, tuple[int, int]], rows: int,
            armsets: list, hub: list, phase: int = 0, look: str = "center", eye: str = "open") -> None:
    if eye == "open":
        for r in range(rows):
            a, b = spans[r]
            for c in range(a, b + 1):
                g.put(x0 + c, y0 + r, "█", CREAM)
        cells = [c for arm in armsets[phase % 4] for c in arm] + hub
        dx, dy = LOOK_SHIFT.get(look, (0, 0))
        disc = {(c, r) for r in range(rows) for c in range(spans[r][0], spans[r][1] + 1)}
        for c, r in cells:
            cc, rr = c + dx, r + dy
            if (cc, rr) in disc:
                g.put(x0 + cc, y0 + rr, "█", INK)
    elif eye == "half":
        r0 = rows // 2
        for r in range(r0, rows):
            a, b = spans[r]
            for c in range(a, b + 1):
                g.put(x0 + c, y0 + r, "█", CREAM)
        cx = 3
        g.put(x0 + cx, y0 + r0, "█", INK)
        g.put(x0 + cx + 1, y0 + r0, "█", INK)
    else:  # closed
        r = rows // 2 + 1
        a, b = spans[r]
        for c in range(a, b + 1):
            g.put(x0 + c, y0 + r, "█", CREAM)


def robot_v1(phase: int = 0, eye: str = "open", look: str = "center") -> dict:
    """V1: 26x3-cell dual-fan GPU card above a 20-col head (rows 4-9), body rows 10-11."""
    g = Grid()
    # GPU card shroud: cols 1-26, rows 0-2 (26 x 6 half-block units)
    g.rounded(1, 26, 0, 2, EMBER)
    # two distinct circular fans, cols 3-10 and 17-24, each 8 x 3 cells (8 x 6 units)
    fan_eye(g, 3, 0, SPANS8x3, 3, ARMS8x3, HUB8x3, phase, look, eye)
    fan_eye(g, 17, 0, SPANS8x3, 3, ARMS8x3, HUB8x3, phase, look, eye)
    # slightly smaller head: cols 4-23, rows 4-9 (20 x 12 units)
    g.rounded(4, 23, 4, 9, EMBER)
    g.rounded(8, 19, 10, 11, EMBER)
    # face eyes/box: cols 6-10 and 17-21, rows 5-7, pupils 2 x 2 cells
    if eye == "open":
        g.rect(6, 10, 5, 7, CREAM)
        g.rect(17, 21, 5, 7, CREAM)
        off = {"center": 1, "left": 0, "right": 2}.get(look, 1)
        if look in ("center", "left", "right"):
            g.rect(6 + off, 7 + off, 6, 7, INK)
            g.rect(17 + off, 18 + off, 6, 7, INK)
        else:
            offd = {"down": 1, "down_left": 0, "down_right": 2}.get(look, 1)
            g.rect(6 + offd, 7 + offd, 7, 7, INK)
            g.rect(17 + offd, 18 + offd, 7, 7, INK)
        g.rect(13, 14, 8, 8, INK)
    elif eye == "half":
        g.rect(6, 10, 6, 7, CREAM)
        g.rect(17, 21, 6, 7, CREAM)
        g.rect(7, 8, 6, 6, INK)
        g.rect(18, 19, 6, 6, INK)
        g.rect(13, 14, 8, 8, INK)
    else:
        g.rect(6, 10, 7, 7, CREAM)
        g.rect(17, 21, 7, 7, CREAM)
        g.rect(13, 14, 8, 8, INK)
    return g.to_frame()


def robot_v2(phase: int = 0, eye: str = "open", look: str = "center") -> dict:
    """V2: wide GPU-shroud head (26 cols) with two circular fan eyes (8x4 cells each)."""
    g = Grid()
    g.rounded(1, 26, 1, 8, EMBER)
    g.rounded(8, 19, 9, 11, EMBER)
    fan_eye(g, 3, 3, SPANS8, 4, ARMS8, HUB8, phase, look, eye)
    fan_eye(g, 17, 3, SPANS8, 4, ARMS8, HUB8, phase, look, eye)
    g.rect(13, 14, 7, 7, INK)
    return g.to_frame()


def build_sets(variant: str) -> dict:
    robot = robot_v2 if variant == "v2" else robot_v1
    desc = (
        "Klynt CLI two-eye mascot: wide GPU-shroud head whose two circular eyes are rotating 3-blade GPU fans; fan rotors and gaze follow typing and movement."
        if variant == "v2"
        else "Klynt CLI two-eye mascot: robot with a dual-fan GPU card above a slightly smaller head; eyes follow typing and movement."
    )
    sets = {
        "idle": {"frame_ms": 180, "loop": True, "frames": [robot(p, "open", "center") for p in range(4)]},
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
        "look_left": {"frame_ms": 180, "loop": True, "frames": [robot(0, "open", "left"), robot(2, "open", "left")]},
        "look_right": {"frame_ms": 180, "loop": True, "frames": [robot(0, "open", "right"), robot(2, "open", "right")]},
        "blink": {"frame_ms": 70, "loop": False, "frames": [robot(0, "half", "center"), robot(1, "closed", "center"), robot(2, "half", "center")]},
    }
    return {
        "schema": 2,
        "name": "klynt-mascot",
        "description": desc,
        "cols": W,
        "rows": ROWS,
        "default_color": EMBER,
        "palette_hint": {"klynt-ember": EMBER, "flint-cream": CREAM, "basalt-ink": INK},
        "states": ["idle", "typing", "look_left", "look_right", "blink"],
        "sets": sets,
        "static": robot(0, "open", "center"),
    }


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_static(data: dict, out_dir: Path, ascii_text: str) -> None:
    fr = data["static"]
    rows = [r.rstrip() for r in fr["rows"]]
    txt = "\n".join(["Klynt — local-first coding agent", ""] + rows) + "\n"
    (out_dir / "klynt-mascot-static.txt").write_text(txt)
    (out_dir / "klynt-mascot-ascii.txt").write_text(ascii_text)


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
    d = km.ImageDraw.Draw(im)
    ink = "#E8E3DA" if bg != "#F6F4EF" else "#22262B"
    muted = "#9A948B" if bg != "#F6F4EF" else "#6B665E"
    d.text((pad, 16), title, font=font(km.FONT_BOLD, 18), fill=ink)
    for i, (lab, fr) in enumerate(frames):
        rx, ry = i % cols_per_row, i // cols_per_row
        x0 = pad + rx * (fw + gapx)
        y0 = 56 + ry * (fh + label_h + gapy)
        d.text((x0, y0 + 10), lab, font=font(km.FONT_MONO, 12), fill=muted)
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


def build_gif(data: dict, path: Path) -> tuple[int, int]:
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
    imgs[0].save(path, save_all=True, append_images=imgs[1:], duration=dur, loop=0, optimize=True, disposal=2)
    return len(imgs), path.stat().st_size


def build_variant(variant: str, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    frames_dir = out_dir / "mascot-preview-frames"
    if frames_dir.exists():
        shutil.rmtree(frames_dir)
    frames_dir.mkdir(parents=True, exist_ok=True)
    data = build_sets(variant)
    json_path = out_dir / "klynt-mascot-frames.json"
    json_path.write_text(json.dumps(data, indent=2) + "\n")
    write_static(data, out_dir, V2_ASCII if variant == "v2" else V1_ASCII)
    for name, s in data["sets"].items():
        for i, fr in enumerate(s["frames"]):
            render_terminal(fr, label=f"{variant} {name} frame {i} — {s['frame_ms']} ms", label_h=20).save(
                frames_dir / f"{name}-{i:02d}.png"
            )
    sheet = out_dir / "klynt-mascot-sheet.png"
    render_sheet(data, sheet, "#0F1115", f"Klynt CLI mascot {variant.upper()} — frame sets (idle / typing / look_left / look_right / blink)")
    gif_frames, gif_bytes = build_gif(data, out_dir / "klynt-mascot-preview.gif")
    return {
        "variant": variant,
        "description": data["description"],
        "cols": data["cols"],
        "rows": data["rows"],
        "states": {n: {"frames": len(s["frames"]), "frame_ms": s["frame_ms"], "loop": s["loop"]} for n, s in data["sets"].items()},
        "json_bytes": json_path.stat().st_size,
        "json_sha256": sha256(json_path),
        "static_bytes": (out_dir / "klynt-mascot-static.txt").stat().st_size,
        "ascii_bytes": (out_dir / "klynt-mascot-ascii.txt").stat().st_size,
        "sheet_bytes": sheet.stat().st_size,
        "gif_frames": gif_frames,
        "gif_bytes": gif_bytes,
    }


def comparison_sheet(v1: dict, v2: dict, path: Path) -> None:
    """Side-by-side V1 vs V2 at idle, typing and look states on light and dark."""
    panels = [
        ("V1 idle (GPU card above head)", v1["sets"]["idle"]["frames"][0]),
        ("V2 idle (fan eyes / GPU shroud)", v2["sets"]["idle"]["frames"][0]),
        ("V1 typing", v1["sets"]["typing"]["frames"][1]),
        ("V2 typing", v2["sets"]["typing"]["frames"][1]),
        ("V1 look_left", v1["sets"]["look_left"]["frames"][0]),
        ("V2 look_left", v2["sets"]["look_left"]["frames"][0]),
    ]
    cw, ch = 12, 24
    fw, fh = W * cw + 32, ROWS * ch + 44
    gap = 18
    pad = 24
    cols = 3
    w = pad * 2 + cols * fw + (cols - 1) * gap
    h = 64 + 2 * (36 + 2 * fh + gap + 30) + pad
    im = Image.new("RGB", (w, h), "#0F1115")
    d = km.ImageDraw.Draw(im)
    d.text((pad, 16), "Mascot iterations — V1 (GPU card above head, smaller head) vs V2 (fan eyes / GPU-shroud head)", font=font(km.FONT_BOLD, 18), fill="#FFF4E6")
    y = 64
    for bg, bname, ink, muted in [
        ("#0F1115", "dark terminal", "#E8E3DA", "#9A948B"),
        ("#FFFFFF", "light terminal", "#1A1D22", "#6B665E"),
    ]:
        d.text((pad, y), bname, font=font(km.FONT_BOLD, 14), fill="#E8E3DA")
        y += 28
        for i, (lab, fr) in enumerate(panels):
            rx, ry = i % cols, i // cols
            x0 = pad + rx * (fw + gap)
            y0 = y + ry * (fh + gap)
            d.rectangle([x0, y0, x0 + fw - 1, y0 + fh - 1], fill=bg)
            d.text((x0 + 12, y0 + 8), lab, font=font(km.FONT_MONO, 11), fill=muted)
            ox, oy = x0 + 16, y0 + 32
            for ry2, row in enumerate(fr["rows"]):
                for cx2, chx in enumerate(row):
                    if chx == " ":
                        continue
                    col = fr["colors"].get(f"{cx2},{ry2}", EMBER)
                    px, py = ox + cx2 * cw, oy + ry2 * ch
                    if chx == "█":
                        d.rectangle([px, py, px + cw - 1, py + ch - 1], fill=col)
                    elif chx == "▀":
                        d.rectangle([px, py, px + cw - 1, py + ch // 2 - 1], fill=col)
                    elif chx == "▄":
                        d.rectangle([px, py + ch // 2, px + cw - 1, py + ch - 1], fill=col)
        y += 2 * fh + gap + 30
    im.save(path)


def closeup_sheet(v1_frame: dict, v2_frame: dict, path: Path) -> None:
    """Enlarged GPU-legibility closeups of V1's card and V2's fan eyes at 2x."""
    scale = 2
    cw, ch = 14 * scale, 28 * scale
    # crop V1 rows 0..2 (cols 1..26) and V2 rows 3..6 (cols 2..25)
    def crop(frame, x0, x1, y0, y1):
        rows = [r[x0:x1+1] for r in frame["rows"][y0:y1+1]]
        colors = {}
        for key, val in frame["colors"].items():
            cx, cy = [int(v) for v in key.split(",")]
            if x0 <= cx <= x1 and y0 <= cy <= y1:
                colors[f"{cx-x0},{cy-y0}"] = val
        return {"rows": rows, "colors": colors}
    v1c = crop(v1_frame, 1, 26, 0, 2)
    v2c = crop(v2_frame, 2, 25, 3, 6)
    panels = [("V1 GPU card (2x)", v1c, 26, 3), ("V2 fan eyes (2x)", v2c, 24, 4)]
    pad = 24
    gap = 24
    widths = [w * cw for _, _, w, _ in panels]
    height = 60 + max(r * ch for _, _, _, r in panels) + pad + 20
    im = Image.new("RGB", (pad * 2 + sum(widths) + gap, height), "#0F1115")
    d = km.ImageDraw.Draw(im)
    d.text((pad, 16), "GPU legibility at CLI resolution (2x zoom): V1 detached card fans vs V2 fan eyes", font=font(km.FONT_BOLD, 16), fill="#FFF4E6")
    x = pad
    for lab, fr, w, _ in panels:
        d.text((x, 48), lab, font=font(km.FONT_MONO, 12), fill="#9A948B")
        y0 = 70
        for ry, row in enumerate(fr["rows"]):
            for cx, chx in enumerate(row):
                if chx == " ":
                    continue
                col = fr["colors"].get(f"{cx},{ry}", EMBER)
                px = x + cx * cw
                py = y0 + ry * ch
                if chx == "█":
                    d.rectangle([px, py, px + cw - 1, py + ch - 1], fill=col)
                elif chx == "▀":
                    d.rectangle([px, py, px + cw - 1, py + ch // 2 - 1], fill=col)
                elif chx == "▄":
                    d.rectangle([px, py + ch // 2, px + cw - 1, py + ch - 1], fill=col)
        x += w * cw + gap
    im.save(path)


def main() -> None:
    PREV.mkdir(parents=True, exist_ok=True)
    REVIEW.mkdir(parents=True, exist_ok=True)
    CLI.mkdir(parents=True, exist_ok=True)

    # Archive the previously installed mascot outputs once before overwriting.
    archive = CLI / "superseded"
    archive.mkdir(parents=True, exist_ok=True)
    for name in [
        "klynt-mascot-frames.json",
        "klynt-mascot-static.txt",
        "klynt-mascot-ascii.txt",
        "klynt-mascot-preview.gif",
        "klynt-mascot-sheet.png",
    ]:
        src = CLI / name
        if src.exists() and not (archive / name).exists():
            shutil.copy2(src, archive / name)
    old_frames = CLI / "mascot-preview-frames"
    if old_frames.exists() and not (archive / "mascot-preview-frames").exists():
        shutil.copytree(old_frames, archive / "mascot-preview-frames")

    v1_dir = CAND / "v1"
    v2_dir = CAND / "v2"
    v1_info = build_variant("v1", v1_dir)
    v2_info = build_variant("v2", v2_dir)

    # Candidate preview sheets (full frame sheets on dark/light)
    d1 = build_sets("v1")
    d2 = build_sets("v2")
    render_sheet(d1, PREV / "mascot-v1-dark.png", "#0F1115", "V1 — GPU card above head (dark terminal)")
    render_sheet(d1, PREV / "mascot-v1-light.png", "#F6F4EF", "V1 — GPU card above head (light terminal)")
    render_sheet(d2, PREV / "mascot-v2-dark.png", "#0F1115", "V2 — fan eyes / GPU-shroud head (dark terminal)")
    render_sheet(d2, PREV / "mascot-v2-light.png", "#F6F4EF", "V2 — fan eyes / GPU-shroud head (light terminal)")
    render_sheet(d2, PREV / "mascot-dark.png", "#0F1115", "Klynt CLI mascot (chosen) — dark terminal")
    render_sheet(d2, PREV / "mascot-light.png", "#F6F4EF", "Klynt CLI mascot (chosen) — light terminal")
    comparison_sheet(d1, d2, PREV / "mascot-v1-v2-comparison.png")
    closeup_sheet(d1["sets"]["idle"]["frames"][0], d2["sets"]["idle"]["frames"][0], PREV / "mascot-gpu-legibility.png")

    # Simulated CLI home mockups for V1 and V2, light/dark
    home_mockup(d1["sets"]["idle"]["frames"][0], PREV / "mascot-v1-home-dark.png", "#0F1115", "#F4F1EA", "#9A948B", "#14171C", "#2A2E35", EMBER, "Simulated Klynt CLI home (dark) — V1 (not a product screenshot)")
    home_mockup(d2["sets"]["idle"]["frames"][0], PREV / "mascot-v2-home-dark.png", "#0F1115", "#F4F1EA", "#9A948B", "#14171C", "#2A2E35", EMBER, "Simulated Klynt CLI home (dark) — V2 chosen (not a product screenshot)")
    home_mockup(d1["sets"]["typing"]["frames"][1], PREV / "mascot-v1-home-light.png", "#FFFFFF", "#1A1D22", "#6B665E", "#F6F4EF", "#D8D4CC", "#B34F16", "Simulated Klynt CLI home (light) — V1 (not a product screenshot)")
    home_mockup(d2["sets"]["typing"]["frames"][1], PREV / "mascot-v2-home-light.png", "#FFFFFF", "#1A1D22", "#6B665E", "#F6F4EF", "#D8D4CC", "#B34F16", "Simulated Klynt CLI home (light) — V2 chosen (not a product screenshot)")
    # Chosen names used by docs/handoff
    shutil.copy2(PREV / "mascot-v2-home-dark.png", PREV / "mascot-home-dark.png")
    shutil.copy2(PREV / "mascot-v2-home-light.png", PREV / "mascot-home-light.png")

    # Install chosen V2 outputs into the main CLI delivery paths
    for item in [
        "klynt-mascot-frames.json",
        "klynt-mascot-static.txt",
        "klynt-mascot-ascii.txt",
        "klynt-mascot-preview.gif",
        "klynt-mascot-sheet.png",
    ]:
        shutil.copy2(v2_dir / item, CLI / item)
    dst_frames = CLI / "mascot-preview-frames"
    if dst_frames.exists():
        shutil.rmtree(dst_frames)
    shutil.copytree(v2_dir / "mascot-preview-frames", dst_frames)

    # Verify chosen ASCII is pure ASCII and line lengths
    ascii_lines = V2_ASCII.splitlines()
    summary = {
        "task": "Klynt CLI mascot (chosen fan-eyed build)",
        "chosen": "v2",
        "rationale": "V2 makes the GPU readable at CLI size: two large circular 3-blade fan eyes dominate the wide GPU-shroud head, so the dual-fan GPU cue is the face rather than a small detached cap; V1 keeps a detached dual-fan card above a smaller head, which competes with the face and is less legible at 28x12.",
        "v1": v1_info,
        "v2": v2_info,
        "installed": {
            "json_bytes": (CLI / "klynt-mascot-frames.json").stat().st_size,
            "json_sha256": sha256(CLI / "klynt-mascot-frames.json"),
            "static_bytes": (CLI / "klynt-mascot-static.txt").stat().st_size,
            "ascii_bytes": (CLI / "klynt-mascot-ascii.txt").stat().st_size,
            "gif_bytes": (CLI / "klynt-mascot-preview.gif").stat().st_size,
            "sheet_bytes": (CLI / "klynt-mascot-sheet.png").stat().st_size,
        },
        "ascii_check": {"lines": len(ascii_lines), "art_rows": len(ascii_lines) - 2, "max_width": max(len(l) for l in ascii_lines), "pure_ascii": all(ord(c) < 128 for c in V2_ASCII)},
    }
    (REVIEW / "cli-mascot-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
