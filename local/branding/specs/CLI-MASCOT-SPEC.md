# Klynt CLI mascot — behaviour and integration spec

Status: **approved and integrated** — V2 fan-eyed mascot is the installed CLI
mascot (`apps/cli/src/tui/components/klynt-frames.generated.json`).

Artifact paths below are relative to the build output root
(`$KLYNT_BRANDING_OUT`, default `<system temp>/klynt-branding/`); see
`local/branding/README.md`.

## 1. Artifacts (chosen V2)

| Deliverable | Path under build output root | Size / format |
|---|---|---|
| Frame sets (schema 2) | `animation/cli/klynt-mascot-frames.json` | 55,154 B; 28 cols × 12 rows; 5 sets + 1 static frame; sha256 `a07d5f7b27960378fba933db73800e02da2bcdf55563f9c143b81f9897a51d1d` |
| Static Unicode fallback | `animation/cli/klynt-mascot-static.txt` | 812 B; tagline + 12-row idle frame 0; sha256 `d950f6906a83d48a362e69e4e0fb9ddb54f281484426d117298dec87ea6276f5` |
| Pure-ASCII fallback | `animation/cli/klynt-mascot-ascii.txt` | 279 B; pure ASCII, 12 lines (10 art rows, max art-row width 25); sha256 `e1fbd64f06b5ac1e954f2b88ed8ab3f6e325df8aa514b51fd4ff74e59e7946e3` |
| Animated preview | `animation/cli/klynt-mascot-preview.gif` | 36 frames, 87,293 B (idle → blink → look → typing) |
| Contact sheet | `animation/cli/klynt-mascot-sheet.png` | all 15 frames, dark terminal, 26,493 B |
| Per-frame previews | `animation/cli/mascot-preview-frames/` | 15 PNGs (`{set}-{nn}.png`; 4+4+2+2+3) |
| Candidate variants | `candidates/mascot/v1/`, `candidates/mascot/v2/` | Both full schema-2 sets, static/ASCII, GIF, sheet, frames. V2 = installed winner; V1 = documented alternative. |
| Review sheets | `previews/mascot-v1-v2-comparison.png`, `mascot-gpu-legibility.png`, `mascot-v1-dark.png`, `mascot-v1-light.png`, `mascot-v2-dark.png`, `mascot-v2-light.png`, `mascot-dark.png`, `mascot-light.png`, `mascot-v1-home-dark.png`, `mascot-v1-home-light.png`, `mascot-v2-home-dark.png`, `mascot-v2-home-light.png`, `mascot-home-dark.png`, `mascot-home-light.png` | V1 vs V2 comparison, GPU legibility at 2× zoom, dark/light terminal sheets, simulated home screens |

Legacy mascot artifacts are archived under `animation/cli/superseded/` in the build output.

Design (V2 fan-eyed GPU-shroud): ember `#FF7A3D` rounded wide head (cols 1–26, rows 1–8) and shoulders (cols 8–19, rows 9–11); two Flint Cream `#FFF4E6` circular fan-eye discs (cols 3–10 and 17–24, rows 3–6; 8×8 half-block units each) drawn as 3-blade Basalt Ink `#101216` GPU-fan rotors around a 2×2-cell ink hub; ink 2-col mouth (cols 13–14, row 7). The eyes *are* the GPU fans: each fan spins through 4 rotor phases and the fan/gaze shifts one cell horizontally (left/right) or one row downward (typing) inside the cream disc, so the eyes-follow behaviour is preserved. Blink halves/closes the cream discs with an ink line. Flat fills only; no gradients; exactly the three palette colours.

V1 (candidate, not installed): ember dual-fan GPU card above the head (cols 1–26, rows 0–2) with two 8×3-cell circular fans, slightly smaller head (cols 4–23, rows 4–9), rectangular eyes (cols 6–10 / 17–21, rows 5–7) and shoulders rows 10–11. V2 wins GPU readability: the fan eyes are the face; a detached card competes with it.

## 2. Frame data schema (v2)

`klynt-mascot-frames.json` uses schema 2, a superset of the earlier schema-1 single-array `klynt-frames.generated.json` format. Schema, timings, set names, dimensions, colours and decode rules are unchanged; the JSON adds an informational top-level `description` string (ignored by the decoder).

```jsonc
{
  "schema": 2,
  "name": "klynt-mascot",
  "description": "...",
  "cols": 28,
  "rows": 12,
  "default_color": "#FF7A3D",
  "palette_hint": { "klynt-ember": "#FF7A3D", "flint-cream": "#FFF4E6", "basalt-ink": "#101216" },
  "states": ["idle", "typing", "look_left", "look_right", "blink"],
  "sets": {
    "idle":       { "frame_ms": 180, "loop": true,  "frames": [ /* 4 frames */ ] },
    "typing":     { "frame_ms": 80,  "loop": true,  "frames": [ /* 4 frames */ ] },
    "look_left":  { "frame_ms": 180, "loop": true,  "frames": [ /* 2 frames */ ] },
    "look_right": { "frame_ms": 180, "loop": true,  "frames": [ /* 2 frames */ ] },
    "blink":      { "frame_ms": 70,  "loop": false, "frames": [ /* 3 frames */ ] }
  },
  "static": { "rows": [ /* 12 rows */ ], "colors": { /* ... */ } }
}
```

Each frame is `{ rows: string[12] (each exactly 28 chars), colors: Record<"x,y", string> }`; cells are `█`, `▀`, `▄` or space; any cell not in `colors` uses `default_color` (`#FF7A3D`); colours are lowercase hex and only `#fff4e6` (cream) and `#101216` (ink) appear in the map. The existing `KlyntFrameView` / `buildRowSegments` renderer works unchanged for any frame.

Validation on decode (`klynt-frames.ts` — unchanged): `schema === 2`; `cols === 28`; `rows === 12`; every set present with expected frame counts `idle 4 / typing 4 / look_left 2 / look_right 2 / blink 3`; each row length 28; each row count 12; every colour in `colors` is a 6-digit hex string; `static` valid. Throw descriptive errors.

## 3. Frame-set inventory

| Set | Frames | Frame time | Loop | Content |
|---|---:|---:|---|---|
| `idle` | 4 | 180 ms (720 ms loop) | yes | Both fan eyes centre; rotor phases 0–3 (one third turn per 4-frame loop ≈ 2.88 s per full turn, ~0.35 rev/s). |
| `typing` | 4 | 80 ms (320 ms loop) | yes | Fan eyes scan down-left → down → down-right → down (gaze shifts one row down inside cream disc); rotors phases 0–3 at 2.25× speed (≈ 0.96 s per turn, ~1.04 rev/s). Retained for data compatibility only: the behaviour state machine no longer plays it — typing activity uses the `idle` spin instead. |
| `look_left` | 2 | 180 ms (360 ms loop) | yes | Fan eyes/rotors shift 1 cell left; phases 0, 2 (half-step shimmer). |
| `look_right` | 2 | 180 ms (360 ms loop) | yes | Fan eyes/rotors shift 1 cell right; phases 0, 2. |
| `blink` | 3 | 70 ms (210 ms one-shot) | no | Half-lids → closed (cream line) → half-lids; returns to the base state after the last frame. |
| `static` | 1 | — | — | Idle frame 0 for non-interactive output. |

## 4. Behaviour state machine

Priority: **typing (spin) > look (left/right) on a recent pointer move > still**. The fan eyes only spin while the user is active: typing plays the centred `idle` spin set — never the accelerated `typing` set (retained in the data but no longer played), and home-view tracks the input caret, not the mouse, while typing, so the eyes stay centred. When not typing, a pointer move outside the dead zone within the look hold plays `look_left`/`look_right`, so the fan eyes still follow the mouse direction; a move inside the dead zone keeps the centred spin. With no activity at all the mascot holds still on the `static` frame. **blink** is a short overlay allowed in every base state. Behaviour lives in `klynt-frames.ts` (`resolveKlyntMascotBaseState`, `resolveKlyntMascotAnimationSet`) and `klynt-animation.tsx`; `tracked-robot.tsx`, `home-view.tsx` and the onboarding wiring are unchanged.

### 4.1 Inputs / signals

- `typing: boolean` (prop on `TrackedRobot`, default `false`): true while the user typed/pasted/deleted in the current view within the last **900 ms**.
  - Home view: `useTypingActivity(inputValue, inputKey, 900)` in `apps/cli/src/tui/views/home-view.tsx` from `inputValue` / `inputKey` changes; `onContentChange` covers printable keys, backspace, paste and submit-clear.
  - Onboarding views (`apps/cli/src/tui/views/onboarding/screens.tsx`): pass `typing` from field value changes where available; otherwise `TrackedRobot` relies on pointer activity (`spin`/`look`) or holds `still`.
- `cursorX`, `cursorY` (existing numeric props): terminal cell coordinates supplied by `useMouseTracker` (30 ms throttle) and the input caret (`trackedCursorX/Y` in `home-view.tsx`). `TrackedRobot` reads terminal width with `useTerminalDimensions()` to compute `dx = cursorX - width / 2`.
- Optional `reducedMotion?: boolean` (default from `process.env.NO_COLOR` or `process.env.KLYNT_REDUCED_MOTION === "1"`): render `static` frame without timers.

### 4.2 States and transitions

1. **spin** (highest, while `typing === true`): plays the `idle` set (centred fan eyes, slow rotor spin) at 180 ms/frame; typing no longer switches to the accelerated set.
2. **look_left / look_right**: when not typing and the cursor moved within the last **650 ms** and `dx <= -3` cells (`look_left`) or `dx >= +3` cells (`look_right`). With `home-view`'s `trackedCursorX` (mouse when input empty, input caret when text present), a pointer crossing left/right of the centred mascot makes the fan eyes follow. On timeout (`now - lastCursorMoveAt >= 650 ms`) the mascot returns to `still`; `|dx| < 3` (dead zone) keeps the centred `spin`.
3. **still**: no typing and no recent pointer move; the mascot holds the `static` frame (idle frame 0) with no frame timer, so the fans rest. Blink overlays still play on top.
4. **blink overlay**: scheduled in every base state for a random **4000–7000 ms** interval (re-arm after each blink); plays the 3 `blink` frames once (210 ms), then restores the current base state (restarting the set from frame 0 is acceptable; documented in code). A base-state change cancels an in-flight blink.

Transitions take effect at the next frame boundary; state changes reset the frame index to 0 of the new set. Use a `setInterval`/`setTimeout` whose delay equals the active set's `frame_ms`, and recompute the timer when the active set changes.

### 4.3 Timing summary

| Parameter | Value |
|---|---:|
| Typing hold | 900 ms after last input |
| Look hold | 650 ms after last cursor movement |
| Look dead-zone | ±3 terminal columns from mascot centre |
| Blink interval | 4000–7000 ms randomized (all base states) |
| Blink duration | 210 ms (3 × 70 ms), one-shot |
| Idle/spin loop | 720 ms (4 × 180 ms) |
| Typing set | unused — retained in the frame data only |
| Look loops | 360 ms (2 × 180 ms) |
| Still hold | `static` frame, no timer |

## 5. Fallbacks and constraints

- **Non-interactive / no animation**: `isInteractiveAnimation()` remains `process.stdout.isTTY === true && !process.env.NO_COLOR`. When false, render the `static` frame (or `KLYNT_SPLASH_STATIC` text) with no timers.
- **Static splash text**: use `animation/cli/klynt-mascot-static.txt` contents for `KLYNT_SPLASH_STATIC` (812 B): line 1 `Klynt — local-first coding agent`, blank line, then the 12 idle-frame rows trimmed of trailing spaces. Keep `KLYNT_TAGLINE`, `KLYNT_REPOSITORY_URL`, `KLYNT_CREDIT` unchanged. Sync `apps/cli/src/tui/components/klynt-splash-static.txt` with the same text.
- **ASCII fallback**: when `process.env.KLYNT_ASCII === "1"` or `process.env.TERM === "dumb"` or `!process.stdout.isTTY`, and Unicode block output is unsafe, use `animation/cli/klynt-mascot-ascii.txt` (279 B, pure ASCII, 12 lines, 10 art rows, max art-row width 25). Exact content:

```text
Klynt - local-first coding agent

     .-----------------.
    /  .-.       .-.   \
   |  ( o )     ( o )   |
   |   '-'       '-'    |
   |         _          |
   |        (_)         |
    \    .---------.   /
     '-----------------'
        |         |
       '-----------'
```

  The two `( o )` circles encode the circular fan eyes in ASCII. In `klynt-splash-static.ts` template literal, a row containing a backslash must use a doubled backslash in source (two backslash characters) so the rendered output keeps one backslash .
- **Light terminals**: cream fan-eye discs are `#FFF4E6` (low contrast on pure white) but the ink rotors, hub and mouth are `#101216` and the ember head carries the silhouette; verified in `previews/mascot-light.png` and `previews/mascot-home-light.png`. No theme detection needed.
- **Palette**: only `#FF7A3D`, `#FFF4E6`, `#101216`; identical to `palette.json` in this folder. No gradients or glow.
- **Performance / memory**: 55.2 KB JSON decoded once at module load; 15 frames × 12 rows of text; no dependencies beyond existing React/OpenTUI primitives; state changes at most every 70–180 ms.
- **Tests to update** (`apps/cli/src/tui/components/klynt-frames.test.ts`): schema/timings/colour-map/static tests pass against the new JSON unchanged. The only hardcoded assertions to update are the ASCII fallback block:
  - replace the `expectedAscii` array with the exact 12-line text above plus a final `""` element so `.join("\n")` ends with the trailing newline;
  - update the containment and width assertions to (TS source; the second string has two backslash characters):

```ts
expect(artRows).toContain("   |  ( o )     ( o )   |");
expect(artRows).toContain("    \\    .---------.   /");
for (const row of artRows) expect(row.length).toBeLessThanOrEqual(25);
```

  (measured max art-row width 25).
- **No changes needed** to `klynt-frames.ts` decode logic, `klynt-animation.tsx` state machine, `tracked-robot.tsx`, `home-view.tsx`, or onboarding typing wiring.

## 6. Engineer integration map (CLI)

| Target (tracked repo) | Source (branding deliverable) | Action |
|---|---|---|
| `apps/cli/src/tui/components/klynt-frames.generated.json` | `animation/cli/klynt-mascot-frames.json` | **REPLACE** with the generated frame JSON. Schema 2 unchanged. |
| `apps/cli/src/tui/components/klynt-splash-static.ts` | `animation/cli/klynt-mascot-static.txt`, `klynt-mascot-ascii.txt` | Update `KLYNT_SPLASH_STATIC` (812 B) and `KLYNT_MASCOT_ASCII` (279 B) string bodies; keep the four header constants unchanged. |
| `apps/cli/src/tui/components/klynt-splash-static.txt` | `animation/cli/klynt-mascot-static.txt` | Sync the unpadded text copy with the static constant. |
| `apps/cli/src/tui/components/klynt-frames.test.ts` | this spec §5 | Update the ASCII `expectedAscii`, containment rows and max-width assertion (`<= 25`). Other schema-2/behaviour tests already pass. |
| `apps/cli/src/tui/components/klynt-frames.ts`, `klynt-animation.tsx`, `tracked-robot.tsx`, `home-view.tsx`, `onboarding/screens.tsx` | — | State machine (typing > look > idle, blink suppression) unchanged. |

Previews for product review: `previews/mascot-v1-v2-comparison.png`, `mascot-gpu-legibility.png`, `mascot-dark.png`, `mascot-light.png`, `mascot-home-dark.png`, `mascot-home-light.png`; animated `animation/cli/klynt-mascot-preview.gif`. All simulated mockups are labelled "not a product screenshot".
