# JELLY BLOOM · 水球花园

An original **2D water-balloon soft-body merge game** built for mobile browsers.
The jar is a Canvas 2D stage; every balloon is a closed XPBD membrane filled with
a low-dimensional liquid-inertia proxy.

- **Play the game → <https://kamenseven.github.io/jelly-bloom/>**
- **Open the SoftBody Lab → <https://kamenseven.github.io/jelly-bloom/lab.html>**
- **Source → <https://github.com/kamenseven/jelly-bloom>**

![Start screen](qa-final2/game-start.png)

![Gameplay pile](qa-final2/game-pile.png)

![SoftBody Lab](qa-final2/lab-stack-hero.png)

## Run it

```bash
pnpm install
pnpm dev
```

Open the printed URL. On a phone connected to the same Wi‑Fi, use Vite's Network
URL (the dev server binds `0.0.0.0`).

```bash
pnpm build      # tsc --noEmit && vite build (game + lab)
pnpm preview    # serve the production build
```

No WebGL or Rapier runtime is required. Canvas 2D and ES2020 are the only
browser capabilities the game needs.

## Controls

- **Touch / mouse:** drag left or right to aim, release to drop.
- **Keyboard:** `←` / `→` aim, `Space` drop, `P` or `Esc` pause/resume.
- **Tools:** soft shake (3 charges) or swap the current/next balloon (3 charges).
- **Lab:** press and drag on the canvas to squeeze a water balloon; scenario
  buttons 01–06 and the stress buttons 5/10/20 are below/next to the stage.

## What is implemented

### The water-balloon physics

- 28-node closed 2D membrane per balloon, TypedArray state, fixed 1/60 s step,
  2 substeps, 4–6 XPBD iterations.
- Edge-length and second-difference bending constraints for a soft film.
- Global Shoelace area constraint preserving the water volume proxy.
- Uniform edge-distributed internal pressure so balloons inflate and retain a
  rounded water-filled shape without net momentum drift.
- A virtual liquid centroid with spring/damper dynamics, contact-triggered
  inertia, a gravitational dead-band, and radial dipole deformation that moves
  the **external contour** (not just an internal decoration).
- Node-edge contour collisions against the jar and other balloons, an edge
  spatial hash, a core safety guard, node/edge self-collision guards, contact
  damping and post-solve penetration metrics.
- Fixed-winding area solver plus last-resort numerical sanitisation; a folded
  frame cannot flip the solver into an explosion.

### The game

- Drag aiming, landing preview, live ghost balloon and water film highlights.
- Equal-tier merging with anti-double-merge locks, midpoint spawn, visual pop,
  chain multipliers, floating score and highest-water record.
- All original game flow preserved: start, pause, settings, game over, restart,
  home, persisted best score/tier, touch controls, tools, audio and haptics.
- Complete 2D glass jar, danger line, merge droplets/rings/flashes, aim
  trajectory and adaptive lite shading for dense piles.
- Synthesized Web Audio SFX/music; no external audiovisual assets.

### The independent SoftBody Lab

Six required tests are built into `lab.html`:

1. free fall and landing
2. local squeeze (press/drag)
3. rapid movement and wall stop (liquid inertia)
4. two-ball collision
5. multi-ball stacking
6. continuous kneading

It also has live telemetry, adjustable compliance/liquid/iteration sliders,
node/edge debug drawing, and sequential 5/10/20-body stress tests.

## Physics documentation

- [2D water-balloon architecture](docs/PHYSICS.md) — equations, solver,
  collisions, liquid proxy, limits.
- [Performance measurements](docs/PERFORMANCE.md) — 5/10/20 results, hardware,
  measurement method and optimisation log.
- [Test results](docs/TESTING.md) — six lab scenarios and game integration checks.

## Architecture

```text
src/
  softbody/    SoftBody.ts, SoftBodyWorld.ts, SpatialHash.ts,
               SoftBodyConfig.ts, WaterVisuals.ts, LabApp.ts
  game2d/      Game2D.ts, SoftGameController.ts, SoftGameRenderer.ts
  config/      level palettes, radii and scoring values
  core/        SaveStore (localStorage)
  gameplay/    GameState, ScoreManager
  ui/          HUD, start/pause/game-over screens, settings
  audio/       Web Audio synthesizer
  utils/       colour/math helpers
lab.html       independent SoftBody Lab entry point
docs/          physics, performance and test notes
tools/         Playwright QA and performance scripts
```

Game logic and rendering are separate: `SoftBodyWorld` never imports Canvas or
DOM, and the renderer only reads the live node arrays. `SoftGameController`
bridges the preserved merge/scoring/danger rules to the new 2D world.

## Performance snapshot

Mobile-emulated headless Edge, 390 × 844 CSS, DPR 1.5, Intel UHD 620 class host:

| Balloons | Avg FPS | Area error | Residual penetration |
|---:|---:|---:|---:|
| 5 | ~50 (steady 60) | 0.08% | 0 |
| 10 | ~55 (steady 60) | 0.11% | 0 |
| 20 | ~39–42 | 0.34% | 0.0002 u |

The 20-body stress mode is the current ceiling and is not locked at 60 FPS on
this host. Full method, timings and caveats are in
[PERFORMANCE.md](docs/PERFORMANCE.md).

## Known issues / next steps

- 20-body stress averages ~39–42 FPS on the supplied headless hardware; actual
  phone thermal/perf testing is still required.
- Contact is node-edge plus a core rescue; it is not an exact edge-edge manifold.
  Very fast impacts still rely on 2 substeps and the core safeguard.
- Self-collision is a lightweight crossing guard, not a full self-contact solver.
- The merge abstraction follows the level size curve rather than conserving
  exact combined water volume between tiers.
- The old 3D presentation and its Three.js/Rapier dependencies are gone; the
  repo is now a Canvas 2D application. Remaining next steps: a proper sleep
  state for settled bodies, swept collisions and real-device quality tuning.

## Credits & originality

- Game design, code, procedural visuals, UI and sound are original for this
  project. No existing game's code, art, UI, logo or audio was copied.
- Display font: **Fredoka** by Milena Brandão / Hafontia, used under the SIL
  Open Font License (`src/assets/fonts/OFL-Fredoka.txt`).
- Libraries: **GSAP**, Vite, TypeScript. Physics, collisions and rendering are
  implemented here; no external fluid/FEM library is used.
- Research references: Matthias Müller et al., *XPBD: Position-Based Simulation
  of Compliant Constrained Dynamics* (<https://mmacklin.com/xpbd.pdf>) and the
  Balloonatics project (<https://github.com/Timiodon/Balloonatics>) as
  conceptual background only.

## QA artifacts

`tools/` contains the Playwright checks and performance harness. Final
screenshots live in `qa-final2/`; the lab's six scenarios and the game's final
screens are captured at a 390 × 844 mobile viewport or the desktop lab viewport.
