# Skyline Runway — Dossier

## The game

**Skyline Runway** is a browser flight game built from plain static files — no
libraries, no network, no build step. Open `index.html` in any desktop browser
and fly.

You take off from Runway 27, climb over rolling green terrain dotted with
fields, trees and drifting clouds, and thread **12 glowing target rings**
strung along a 3-nautical-mile course. A mountain ridge sits on the horizon,
the sun hangs in the sky, and your instruments stay lit the whole way. Land
gently back on the runway for a +500 bonus — touch down anywhere else, or too
hard, and it's a crash.

## How to run it

```sh
# any static server, or just double-click index.html
python3 -m http.server 8000
# then open http://localhost:8000/
```

Prerequisites: a desktop browser. Nothing else.

## Controls

| Input | Action |
|---|---|
| ↑ / W | Climb |
| ↓ / S | Descend |
| ← → / A D | Bank & turn |
| Shift | Throttle up |
| Ctrl | Throttle down |
| Mouse move | Steer (bank / pitch follow the cursor) |
| Mouse wheel | Throttle |
| C | Toggle cockpit / chase camera |
| P | Pause |
| R | Restart after crash / landing |
| Enter | Take off from the start screen |

Take-off: hold **Shift** to full throttle, rotate (↑) once past 95 kts.
Stall warning: below 95 kts the aircraft sinks — keep the speed up.
Landing: line up with the runway, descend gently (under 700 fpm) below
190 kts, and touch down inside the runway strip.

## HUD & instruments

- **ALT** — altitude in feet · **SPD** — indicated airspeed in knots
- **HDG** — heading in degrees · **THR** — throttle %
- **SCORE** — 100 points per ring, +500 for a landing · **DIST** — nautical miles flown
- **VSI** — vertical speed in ft/min, with a PULL UP warning below 60 ft
- Cockpit view adds a lit instrument panel: attitude indicator, altimeter,
  airspeed, heading compass and a throttle lever. Chase view shows the
  aircraft banking over the terrain.

## Scoring

- 100 points per ring flown through (12 rings = 1,200 max)
- +500 for a successful runway landing
- Crash: run off the runway end, hit the ground, or land too hard / too fast

## Screenshots

| File | What it shows |
|---|---|
| `screenshots/shot-cockpit.png` | Cockpit view mid-flight: nose and canopy frame, lit instrument panel (attitude, ALT, IAS, HDG, throttle), HUD with altitude/speed/heading, and a target ring ahead over green terrain. |
| `screenshots/shot-chase.png` | Chase view: the aircraft banking over fields and trees, a target ring ahead, clouds and the mountain ridge on the horizon. |
| `screenshots/shot-runway.png` | Cockpit view on final approach: Runway 27 ahead with centreline dashes and threshold marking, HUD live, throttle and VSI visible. |

All three were captured from the running game in headless Chromium at
1280×720 — real renders, not mock-ups.

## Tech notes

- `index.html` — page, HUD (DOM) and overlays (start / pause / game over)
- `style.css` — all styling, including the HUD and instrument panel
- `game.js` — the whole game: seeded pseudo-3D renderer (perspective
  projection of terrain strips, fields, trees, clouds, runway and rings),
  fixed-timestep (1/60 s) flight model, keyboard + mouse input, two cameras
- `main.ts` — the entrypoint: deterministically copies the game, screenshots
  and this dossier into `$MAKEFUN_OUTPUT_DIR` and writes `manifest.json`
  (sorted file list with SHA-256 hashes)
- Deterministic: terrain, rings, trees, fields and clouds all come from one
  seeded RNG, and the simulation runs on a fixed timestep, so the same inputs
  always produce the same flight.
