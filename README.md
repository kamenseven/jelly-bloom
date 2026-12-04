# JELLY BLOOM · 水球花园

An original **2D water-balloon soft-body merge game** built for mobile browsers.
The arena is a Canvas 2D stage; every water balloon is a closed XPBD membrane
filled with a low-dimensional liquid-inertia proxy. The launch loop is inspired
by Slimee-style slingshot play: four selectable water balloons float above the
arena, and the two side bumpers are the game-over pressure gauge.

- **Play the game → <https://kamenseven.github.io/jelly-bloom/>**
- **Open the SoftBody Lab → <https://kamenseven.github.io/jelly-bloom/lab.html>**
- **Source → <https://github.com/kamenseven/jelly-bloom>**

![Four selectable water balloons](qa-final2/final-supply.png)

![Parabolic launch aiming](qa-final2/final-aim.png)

![Arena pile and side bumpers](qa-final2/final-pile.png)

![SoftBody Lab](qa-final2/final-lab.png)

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

- **Touch / mouse:** pick one of the four floating balloons at the top, then
  drag toward the launch direction. A dotted **parabola** previews the shot;
  release to fire. A simple tap only selects.
- **Keyboard:** `1`–`4` select a balloon, arrow keys adjust the shot, `Space`
  fires, `P` or `Esc` pauses/resumes.
- **Tools:** soft shake (3 charges) or reroll the floating supply balloons
  (3 charges).
- **Win/lose:** equal-tier balloons merge on contact. Every impact on a gray
  side semicircle pushes it into the wall. When **both** bumpers are fully
  compressed, the round ends.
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
- Side bumper contacts with cumulative compression, exposed in the stage and
  used as the game-over condition.
- Fixed-winding area solver plus last-resort numerical sanitisation; a folded
  frame cannot flip the solver into an explosion.

### The game

- **Four selectable supply balloons** enter from the side walls at low speed
  and collide/merge immediately. Their horizontal position is free; only their
  height is held to keep the waiting row readable. New refills exclude the tier
  of the nearest waiting ball on that entry side.
- **No tier ceiling:** merging continues past 2048 with lazily generated
  levels/colours, so a maximum water ball no longer disappears.
- **Full-width pink stage:** the jar uses almost the entire phone width, sits
  lower for thumb reach, and has chamfered bottom corners. Two permanent
  pressure bars sit above the field outside the glass.
- **Chain feedback** is shown in a compact HUD pill above the field, not over
  the water.
- **Direct slingshot aim** with a live dotted parabolic trajectory, speed based
  on drag distance (maximum launch speed 8.5). Collisions use tier-weighted
  mass, so a large water ball shrugs off a small projectile.
- **Candy palette:** every tier has a distinct high-saturation colour; 128 is
  violet, 1024 royal blue and 2048 electric lime (no duplicate with 128).
- **2D area ×1.4 per tier** (radius ×√1.4 ≈ 1.1832); there is no extra 0.85
  global scale. Actual radius is capped at 1.5 so two top-tier balls can still
  fit side by side.
- **Capacity loss:** if field-ball area occupies ≥56% of the jar for one second,
  the round ends with a separate “水球挤爆啦” result.
- Numbers have no shadow, use one fixed 0.25-world-unit size, and follow a
  smoothed contour centre instead of jumping between sampled points.
- **Active side bumpers:** gray semicircles at mid-wall are pressure sensors.
  Fast bodies push them in without changing their trajectory; both fully
  compressed for 5 seconds ends the round, otherwise they spring back in
  about 0.5 seconds.
- **Clear solid silhouettes:** one saturated fill, a single small reflection
  and **no ball outline**. Numbers use one fixed size and are clipped inside
  the live contour, so they never float outside a deformed ball.
- Smaller arena balloons and a clean top supply row layout.
- A **traditional SUM** card shows the arithmetic sum of every waiting and
  field ball (merging does not change it; refills do).
- New refill tiers are capped at 128; merges themselves remain uncapped.
- Equal-tier merging with anti-double-merge locks, midpoint spawn, visual pop,
  chain multipliers, floating score and highest-water record.
- All original flow preserved: start, pause, settings, game over, restart,
  home, persisted best score/tier, touch controls, tools, audio and haptics.
- Score gain popups are shown in an external feed above the field, not over
  the water balls.
- Merge droplets/rings/flashes and a 2D glass jar.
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
bridges the preserved merge/scoring rules, four-ball launch loop and side
bumper pressure into the new 2D world.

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
- Bumper compression is a game rule layered on top of the soft-body contacts;
  it accumulates per-body impact impulses rather than a rigid-body joint.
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
