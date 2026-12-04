# 2D Water-Balloon Physics — Architecture Notes

This document describes the 2D soft-body system that replaced the previous
Rapier 3D jelly presentation. The game presentation, HUD, screens, synthesized
audio and merge/scoring rules are retained; the simulation and stage rendering
are new.

## 1. Migration decision

The old build coupled Three.js and Rapier 3D directly to the gameplay
controller. Rather than introducing an orthographic 3D camera, the stage was
rebuilt on a single Canvas 2D surface:

- The physics world is a closed 2D contour solver.
- The camera is a fixed orthographic fit; no perspective or depth simulation.
- The DOM HUD, dialogs, audio and scoring were kept.
- The old 3D source and its Three/Rapier dependencies were removed from the
  production dependency graph.

This keeps rendering cheap, makes contour collision/deformation direct, and
avoids maintaining a second 3D scene just for a flat visual.

## 2. Membrane representation

Each water balloon is a closed loop of **28 nodes** (24–48 supported):

- `Float32Array` stores `px/py` (current), `ppx/ppy` (previous), `vx/vy`
  (velocity), constraint lambdas, and contact flags.
- Node mass is uniform (`invMass = 1`).
- The rest outline is generated from a circle with a sub-percent organic
  modulation. The winding is fixed at construction.
- The rendered contour is a closed Catmull-Rom spline through the nodes, never
  a scaled circle or a CSS squash transform.

Key files:

| File | Responsibility |
|---|---|
| `src/softbody/SoftBody.ts` | Node state, stretch/bend/area XPBD, liquid proxy, self-collision, velocity finalisation |
| `src/softbody/SoftBodyWorld.ts` | Fixed-step orchestration, spatial broadphase, wall/body contacts, metrics, safety guard |
| `src/softbody/SpatialHash.ts` | Reusable edge uniform grid + closest-point helper |
| `src/softbody/SoftBodyConfig.ts` | All tunable physics and game-layout constants |
| `src/softbody/WaterVisuals.ts` | Spline tracing and water-balloon rendering |
| `src/game2d/SoftGameController.ts` | Drop, merge, danger, tools and queue integration |
| `src/game2d/SoftGameRenderer.ts` | 2D glass jar, aim preview, effects and dynamic contour rendering |
| `src/softbody/LabApp.ts` | Six interactive tests, stress modes, telemetry |

## 3. XPBD constraints

The world advances at a fixed `1/60 s` step with **2 substeps**. Each substep
has 6 iterations normally, reduced to 4–6 in dense piles. Lambdas are reset
per substep and accumulated inside each constraint solve.

### Stretch (edge length)

For adjacent nodes `i, j` with current direction `n`:

```
C = |x_j - x_i| - L0
alpha = compliance_stretch / dt^2
dLambda = (-C - alpha * lambda) / (2 + alpha)
p_i -= dLambda * n
p_j += dLambda * n
```

`compliance_stretch = 2.4e-5`, soft enough to allow local indentation but firm
enough to preserve the membrane perimeter.

### Bending

A second-difference distance constraint connects nodes `i` and `i+2`. It is
deliberately softer (`5e-5`) than stretch so the silhouette can form broad
dents without becoming faceted. The spline renderer then removes any residual
polygonal reading.

### Global area (the water volume proxy)

Shoelace signed area is used with the fixed winding:

```
A = 0.5 * sum(x_i * y_{i+1} - x_{i+1} * y_i)
C = A - A_rest
grad_i = 0.5 * (y_{i+1} - y_{i-1}, x_{i-1} - x_{i+1})
```

The uniform XPBD area update is applied to all nodes. Its gradient sums to zero
over a closed loop, so it cannot add net linear momentum. `compliance_area` is
`2.2e-6`, keeping area error generally below 1%.

Dense contact quality: bodies below 20 use every membrane node (no stride),
12–19 bodies run 8 constraint iterations, and pairwise mass ratios are capped
at 32 to stop a tiny ball from chattering under a very heavy one.

The constraint is skipped when the signed area is below 8% of rest area. This
is a deliberate stability guard: a folded/inside-out contour would otherwise
flip the gradient discontinuously and inject a huge impulse. Stretch, bending
and self-collision recover the loop instead.

### Pressure / film tension

A uniform outward pressure is distributed per **edge**, not per node:

```
force_edge = pressure * edgeLength * normal
add force_edge / 2 to both endpoints
```

The vector sum over a closed polygon is zero, preventing the "walking balloon"
bug seen when per-node normals were used. The area constraint consumes the
average expansion, so pressure maintains a taut, rounded membrane rather than
continuously inflating it.

## 4. Liquid inertia proxy

One virtual liquid centroid is maintained per balloon:

- `liquidX/Y`: liquid offset relative to the membrane centre.
- `liquidVX/VY`: its velocity.
- `liquidStiffness = 48`, `liquidDamping = 4.4`.

A spring/damper is forced by **contact velocity jumps**, not by raw
accelerometer-like centre acceleration:

```
dvx = vx_center - vx_center_prev
dvy = vy_center - vy_center_prev - gravity*dt
if touched and |dvx| > deadZone: liquidVX -= dvx * inertiaGain
if touched and |dvy| > deadZone: liquidVY -= dvy * inertiaGain
liquidV += (-k * liquidPos - c * liquidV) * dt
```

The dead-band removes the tiny support/gravity cancellation that otherwise
pumped the liquid to its clamp while a balloon was resting. Free-fall produces
no relative liquid forcing.

The offset deforms the contour through a radial dipole:

```
bulge_i = dot(liquidOffset + sag, normal_i) * shapeGain
p_i += normal_i * bulge_i
```

The average displacement is subtracted, so the liquid can deform the outline
without translating the whole body. Area preservation redistributes the
dipole into a local bulge and an opposing dent. A small downward static sag
gives a resting balloon a hydrostatic bias.

Measured on the lab sudden-stop test, the liquid offset reaches about **5% of
the radius** during a wall impact and decays to below 0.1% after settling,
while area stays within 0.2%.

## 5. Collisions

### Membrane broadphase

An edge uniform grid (cell ~0.36 world units) is rebuilt once per substep.
Node-versus-edge candidates are queried only from the node's cell. In dense
piles the collision pass samples every second node; internal XPBD still uses all
28 nodes. Capped candidate counts prevent pathological allocation.

### Node-edge response

For a node of body A against an edge of body B:

- Find the closest point and the edge's outward normal.
- If the node is inside B (negative signed distance), push A outward and the
  edge locally inward, weighted by barycentric weights.
- Position corrections are distributed 1 : (1-t, t) between the node and the
  edge endpoints.
- Residual penetration is measured **after** the solve, not only at contact
  detection.

### Core safety

If two balloon centres tunnel into pathological overlap, a very soft
whole-body separation is applied (`0.78 * radiusSum` target, limited to 0.05
units per iteration). This is a numerical rescue path, not the primary contact
model; normal contact remains contour based.

### Self-collision

- Non-adjacent nodes repel below `0.024` units.
- Non-adjacent edges have a tiny crossing guard that pushes a folded loop apart.
- The correction is intentionally small; it prevents tangles but does not add
  an energy source.

### Damping and stability

- Air damping is light.
- A body in contact receives uniform bulk damping (`0.955`) plus node contact
  damping. Uniform damping does not create sideways drift, unlike per-node
  tangential damping.
- The world clamps pathological areas/coordinates as a last-resort guard and
  never lets such values reach the spatial hash.

## 6. Integration with gameplay

`SoftGameController` owns the world and preserves the original loop:

- Four floating supply balloons enter from alternating side walls with a low
  initial velocity and participate in contacts/merges from birth. Only height
  is constrained; horizontal motion remains free. Refills use a dynamic cap at
  max(4, current largest tier / 4), capped at 128.
- The level curve is open-ended: lazily generated tiers continue past 2048;
  radius follows 0.30 × √1.4^index (2D area exactly ×1.4 per tier) with no
  additional global scale, but the actual gameplay radius is capped at 1.5 so
  two giants can fit inside the 6.3-wide jar. If field balls occupy 56% of the
  container area for 1 second, the overflow game-over rule fires.
- Tap/select one supply balloon, drag toward the target and release. The launch
  velocity is mapped from drag direction and distance; the dotted preview is a
  real gravity parabola.
- Same-level contact merges; `readyAt` prevents same-step double merges.
- Inter-body position and impulse corrections are weighted by inverse tier mass
  (`1 / value`), so small projectiles cannot punt a 32/512-tier ball.
- Contact spacing is 0.032 world units, self-collision distance 0.030, and the
  base XPBD iteration count is 8; contact damping is 0.55.
- Merged body spawns at the midpoint; the visual pop uses the new age.
- Chain multiplier, external score feed, best score/highest tier persistence.
- The stage expands to the full mobile width; two permanent left/right
  pressure gauges sit outside the glass, with no full-screen danger vignette.
- **Two active side bumpers:** their semicircles are pressure sensors, not
  colliders. Contact removes no velocity and moves no nodes, so they cannot
  alter a ball trajectory. Compression follows inward speed without a rate
  cap, recovers at 2.0 progress/second (full recovery in 0.5 s), and both fully
  retracted for 5 seconds is the game-over condition.
- Tools: shake applies node impulses; swap rerolls the four supply balloons.
- Tool charges, pause, restart, home and page-visibility pause are retained.

The 2D camera maps world units to the stage with a uniform scale. The vertical
view is cropped to the arena so width, not browser chrome height, determines the
scale; on mobile the glass uses ~96% of the screen width. The bottom-left and
bottom-right container corners are 45-degree chamfers of 0.58 world units, and
the same chamfer is traced by the glass and the collision walls.

## 7. Rendering

- Closed Catmull-Rom path from the live nodes.
- **Flat, high-contrast water bodies**: one saturated fill and one small
  top-left reflection, with no membrane outline. There are no concentric gloss
  rings, making contact boundaries unambiguous.
- Numbers use one fixed world-space size regardless of tier and are clipped to
  the live contour.
- The glass arena, two side bumpers, four supply balloons, dotted parabolic
  trajectory and merge effects are Canvas 2D.
- Merge droplets/rings/flashes are pooled.

## 8. Validation

Automated browser checks cover free fall, local press, rapid stop, two-ball
collision, 8-body stack, continuous knead, sequential 5/10/20 stress fills,
pause/resume, tools, restart/home, game over and persistence. See
`docs/TESTING.md` and `docs/PERFORMANCE.md`.

## 9. Deliberate limits

This is a real-time approximation, not a fluid solver. It does not model:

- full 2D Navier–Stokes flow;
- surface tension as a true curvature flow;
- exact self-contact manifolds;
- exact volume conservation across a merge (the gameplay size curve intentionally
  loses/abstracts water between tiers).

The next sensible upgrades are an edge-edge manifold, swept contact for very
fast impacts, a proper sleep state, and device-specific quality scaling.
