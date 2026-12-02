# SoftBody Lab — Performance Notes

## Test setup

- **Browser:** Microsoft Edge (Chromium), hardware acceleration enabled
  (`--enable-gpu --ignore-gpu-blocklist`), headless.
- **Host GPU/CPU:** Intel UHD 620 class integrated graphics (development
  machine).
- **Viewport:** 390 × 844 CSS pixels, mobile touch emulation.
- **Canvas:** DPR capped at 1.5.
- **Simulation:** 28 nodes per balloon, 1/60 s fixed step, 2 substeps,
  6 iterations at 5–10 bodies, 4 iterations at 20 bodies, collision node
  stride 2 in dense piles, lite water shading above 12 bodies.
- Stress mode fills bodies **sequentially**, then the lab samples a 4 second
  window after a short settling delay. This is the repeatable test in
  `tools/lab-perf2.mjs`.

This is a browser/GPU simulation, not a physical phone measurement. Numbers will
differ on real Safari/Chrome hardware, thermal states and background load.

## Results

Last captured run (`qa-final2/perf-final.txt`, 2026-12-02):

| Balloons | Avg FPS (4 s window) | Steady FPS observed | Physics step (ms) | Collision detect (ms) | Constraint solve (ms) | Canvas render (ms) | Area error avg | Residual max penetration |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 | 50.2 | ~60 | 0.90 | 0.20 | 0.70 | 0.90 | 0.082% | 0 |
| 10 | 55.2 | ~60 | 3.20 | 0.60 | 2.40 | 0.90 | 0.110% | 0 |
| 20 | 39.1 | ~42 | 3.30 | 0.90 | 2.10 | 1.00 | 0.343% | 0.00019 u |

Notes:

- The 4 s average includes settling motion after the last body lands. The steady
  FPS column is the lab's rolling FPS after the pile has stabilised.
- `Physics step` includes detection + solving + integration; the detect/solve
  columns are sub-parts.
- Area error is the average absolute error of all live bodies. Penetration is
  measured after the final solve of the step.
- 20 bodies is the current performance ceiling of this software Canvas build on
  the test machine. It is **not locked at 60 FPS**; 5 and 10 are effectively
  60 FPS in the stabilised state.

## Optimisations applied

1. **TypedArray node state** and pre-allocated constraint lambdas; no body
   allocations inside the solver loops.
2. **Reusable edge spatial hash** with explicit active-cell clearing. An early
   stale-cell bug caused unbounded cell growth; it was found and fixed.
3. **2 substeps** for collision stability, with iteration count reduced
   adaptively for dense piles.
4. **Collision node stride** of 2 above 14 bodies; internal constraints still
   use all nodes.
5. **Core-overlap safety** only for pathological tunnelling, keeping normal
   collisions contour based.
6. **Fixed winding** and area-gradient guard to prevent the solver from
   exploding on a folded frame.
7. **Uniform bulk damping** for bodies in contact (instead of tangential
   node friction that made free balloons drift sideways).
8. **Lite rendering** at 12+ bodies drops the interior liquid core, caustics and
   bounce gradients while keeping the deforming silhouette, rim, glint and
   number.
9. **DPR cap 1.5** on mobile-sized canvases.
10. **Residual penetration measurement** after the solve, so metrics are not
    inflated by the transient overlap that triggered the first correction.

## Known performance limits

- 20-body stress is CPU/physics-bound on the supplied environment. The browser
  frame average is ~39–42 FPS rather than 60.
- The lab at a 1280 × 820 desktop canvas renders more pixels and can show lower
  FPS for the same body count; the table above is the mobile-emulated run.
- Actual phone testing is still required. Recommended next steps: real-device
  traces, a sleep state for settled bodies, edge-edge manifolds, and an
  optional lower node count / reduced render mode on thermal throttling.
