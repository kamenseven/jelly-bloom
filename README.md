# JELLY BLOOM · 果冻花园

An original 3D jelly-merging puzzle game built for mobile browsers.

**Play now → https://kamenseven.github.io/jelly-bloom/**

The public build is served from the `gh-pages` branch via GitHub Pages.

Drag, release, and let soft candy collide. Equal jellies fuse into a bigger,
brighter jelly. Keep the glass jar below the danger line and chase the highest
candy tier.

![JELLY BLOOM start screen](qa/hero-start.png)

![JELLY BLOOM gameplay](qa/hero-game.png)

## Run it

```bash
pnpm install
pnpm dev
```

Open the printed URL — on a phone, connect to the same Wi‑Fi and use the
Network URL (the dev server listens on `0.0.0.0`).

Production build:

```bash
pnpm build
pnpm preview
```

Requires a WebGL 2 capable browser (modern Safari / Chrome / Edge / Firefox).

## Controls

- **Touch / mouse:** drag left or right to aim, release to drop.
- **Keyboard:** `←` / `→` to aim, `Space` / `Enter` to drop, `P` or `Esc` to
  pause, `Esc` to resume / leave the game-over screen.
- **Tools:** one soft shake to loosen the pile, one exchange to swap the
  current and next candy.

## Features

- Original procedural 3D jellies with layered candy colour, fake subsurface
  scattering, clearcoat reflections, a studio-window glint, subtle surface
  wobble, and level-specific rainbow / pearl treatments.
- Real Rapier 3D rigid bodies with impact squish, spring recovery, bouncy
  collisions, and careful anti-double-merge / chain-merge state handling.
- Twelve progressive colour tiers from blush pink `2` to a cosmic `2048`.
- Merge choreography: two ghost jellies kiss at the centre, a flash and a
  shockwave bloom, then the new jelly pops in.
- Combo multipliers, escalating chain feedback, floating scores and a
  persistent best score / highest jelly record.
- Glass container with frosted back glass, real soft shadows, danger line,
  dreamy bokeh backdrop, and an etched house mark.
- Complete game flow: start, gameplay, pause, settings, game over, restart,
  home, records saved to `localStorage`.
- Responsive portrait-first layout, a compact landscape layout, safe-area
  support, pointer + keyboard input, and no page scroll while playing.
- Adaptive performance: DPR, shadow resolution and transmission resolution
  scale down smoothly on slower GPUs.
- All SFX and the ambient music bed are synthesized at runtime with the Web
  Audio API; no third-party sounds are used.

## Architecture

```text
src/
  core/        Game, fixed-step game loop, scene manager, save store
  physics/     Rapier world wrapper, container colliders, candy bodies
  entities/    JellyBall (body + soft-body presentation layer)
  rendering/   procedural textures, jelly shader/material, glass jar,
               studio environment, effects pools, aim indicator
  gameplay/    run controller, merge rules, scoring, input, state machine
  ui/          HUD, start/pause/game-over screens, settings
  audio/       Web Audio synthesizer
  config/      level palettes, radii, camera and gameplay tuning
```

The physics world owns only colliders. Visual softness (directional squash,
wobble, pop, labels, particles) listens to physics and never feeds back into
the simulation. Temporary effects are pooled; jelly visuals are recycled.

## Credits & originality

- Game design, code, procedural textures, geometry, UI and sound are original
  for this project. No existing game's code, art, UI, logo, or audio was copied.
- Display font: **Fredoka** by Milena Brandão / Hafontia, used under the SIL
  Open Font License (`src/assets/fonts/OFL-Fredoka.txt`).
- Libraries: Three.js, Rapier 3D, GSAP, Vite, TypeScript.

## QA artifacts

Development QA scripts live in `tools/`; screenshots from the latest pass are
in `qa/`. They are not part of the production bundle. The latest hardware-run
checks covered a 390×844 touch viewport, 320×568, landscape 844×390, real
touch drags, pause/settings, danger-line overflow, restart/home, full reload
persistence, a 28-jelly stress board at ~57 fps on an Intel UHD 620, and a
clean production build with no console errors.

## Browser support

Built for iPhone 14+ and modern Android browsers. Requires WebGL 2 and
`100dvh` / safe-area-inset support (iOS 15.4+, current Chrome / Edge).
