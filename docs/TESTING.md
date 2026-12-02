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
- touch drag + release to drop; queue advances;
- equal-level merge, score, chain banner, floating score, highest-water record;
- shake and swap tools decrement and visibly respond;
- pause → resume; restart from pause; home from game over;
- forced game-over overlay with correct final score/best/level/merge count;
- no page scroll and no console errors in the flow test;
- production build starts from the public static assets.

The **game-over overlay** is exercised via the debug force hook because the
normal danger-line path needs a long, high-tier pile. The danger logic itself
only counts settled bodies and excludes fast-falling bodies.

## QA scripts

- `tools/qa-game2d-flow.mjs` — start, real drops, tools, pause/restart, forced
  game over, home, sound toggle.
- `tools/qa-game2d.mjs` — visual capture and touch-drop flow.
- `tools/qa-hero2d.mjs` — final screenshot capture of game and lab.
- `tools/lab-tests.mjs` — liquid peak and press measurements.
- `tools/lab-perf2.mjs` — 5/10/20 stress benchmark.

Synthetic `PointerEvent` automation cannot call `setPointerCapture` without a
native active pointer; that console message is test-only. Real browser pointer
input uses capture successfully.
