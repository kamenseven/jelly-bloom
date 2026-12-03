# SoftBody Lab — Test Results

The independent lab is served at `/lab.html` (production:
<https://kamenseven.github.io/jelly-bloom/lab.html>). Every test runs on the same
`SoftBodyWorld` and canonical 28-node membrane used by the game.

## Six required scenarios

| # | Scenario | What was verified | Result |
|---:|---|---|---|
| 1 | Free fall | Landing squash, area recovery, secondary oscillation | Area settles to ~0.08% error; no residual floor penetration; the body regains a round silhouette. |
| 2 | Local squeeze | Press a point on the membrane; local dent and opposing bulge; recovery on release | The silhouette indents on the pressed side while the opposite side bulges; area error measured at 0.02% in the press test. Screenshot: `qa-final2/lab-squeeze-pressed.png`. |
| 3 | Rapid move / stop | Wall impact; liquid proxy lag; outline hysteresis | Liquid offset reaches ~5% of radius during/after the stop, then decays to <1%; area remains ~0.999. |
| 4 | Two-ball collision | Mutual indentation, separation, no visible pass-through | Tested with a head-on collision; contact normals separate the membranes and both recover; see `qa-final2/lab-collide.png`. |
| 5 | Multi-ball stack | 8 bodies settle in the container without explosion or persistent jitter | Area error ~0.10%, residual penetration 0, all eight remain distinct; see `qa-final2/lab-stack-hero.png`. |
| 6 | Continuous knead | Repeated directional presses; area and self-intersection stability | Automated press cycle for several seconds; area remains in the sub-1% band and the contour does not tangle or explode. |

## Game integration checks

Run at a 390 × 844 mobile-emulated viewport with real touch events:

- start screen → play transition;
- four floating supply balloons entering from the side walls and merging
  immediately with any same-tier ball;
- unlimited merge past 2048 with a generated 4096/8192 tier;
- full-width arena, lowered field, chamfered bottom corners, two permanent
  bumper gauges, no red overlay, and chain feedback above the glass;
- touch drag produces the dotted parabolic preview and launches a soft body;
- equal-level merge, score, chain banner, floating score, highest-water record;
- shake and reroll tools decrement and visibly respond;
- bumper contacts accumulate compression without affecting ball paths;
  full recovery takes 0.5 s and both plates must stay retracted for 5 s;
- only supply height is constrained; horizontal supply motion is free;
- 2-tier projectile nudges a 32-tier ball (measured 0.081 vs 0.373 reverse)
  without punting it; launch speed is capped at 10.5;
- 512 renders magenta, not white; labels have no shadow and are smoothed.
- waiting/field cross-tier merges, dynamic spawn cap and fixed label clipping;
- pause/resume, restart from pause, home from game over;
- no page scroll and no console errors in the flow test;
- production build starts from the public static assets.

The bumper game-over path was additionally tested with real collision impulse
sequences on both sides, not only a forced debug state.

## QA scripts

- `tools/qa-final-launch.mjs` — final supply, aim, pile, bumper and game-over
  screenshots.
- `tools/qa-launch.mjs` — four-ball selection/launch and bumper transition.
- `tools/qa-cross-merge.mjs` — waiting/field merge and four-slot preservation.
- `tools/qa-spawn-cap.mjs` — dynamic spawn cap and weighted tiers.
- `tools/qa-unlimited.mjs` — merge beyond 2048 and width/gauge checks.
- `tools/qa-game2d-flow.mjs` — game flow, tools, pause/restart/home and sound.
- `tools/lab-tests.mjs` — liquid peak and press measurements.
- `tools/lab-perf2.mjs` — 5/10/20 stress benchmark.

Synthetic `PointerEvent` automation cannot call `setPointerCapture` without a
native active pointer; that console message is test-only. Real browser pointer
input uses capture successfully.
