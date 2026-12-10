import { gsap } from 'gsap';
import { AudioManager } from '../audio/AudioManager';
import { getLevel, type JellyLevel } from '../config/levels';
import { SaveStore } from '../core/SaveStore';
import { ScoreManager } from '../gameplay/ScoreManager';
import { GameState } from '../gameplay/GameState';
import { SoftBody } from '../softbody/SoftBody';
import { WATER_GAME } from '../softbody/SoftBodyConfig';
import { HUD } from '../ui/HUD';
import { DeveloperPanel } from '../ui/DeveloperPanel';
import { ScreenManager } from '../ui/ScreenManager';
import { SoftGameController } from './SoftGameController';
import { SoftGameRenderer } from './SoftGameRenderer';

const FIXED = 1 / 60;
const HINT_MS = 5600;
const gameOverFormatter = new Intl.NumberFormat('en-US');

/**
 * 2D water-balloon game shell. It reuses the polished DOM HUD/screens/audio
 * from the previous build, but the stage, physics and scoring bridge are the
 * new Canvas 2D soft-body stack.
 */
export class Game2D {
  private readonly save = new SaveStore();
  private readonly score = new ScoreManager(this.save);
  private readonly state = new GameState();
  private readonly audio = new AudioManager(this.save.settings.sound);
  private readonly hud: HUD;
  private readonly screens: ScreenManager;
  private readonly renderer: SoftGameRenderer;
  private readonly controller: SoftGameController;
  private readonly developerPanel: DeveloperPanel;
  private readonly canvas: HTMLCanvasElement;
  private readonly stage: HTMLElement;
  private stageSize = { width: 0, height: 0 };
  private raf = 0;
  private lastTime = 0;
  private accumulator = 0;
  private replayHintTimer = 0;
  private gameOverTimer = 0;
  private pausedByVisibility = false;
  private draggingPointer: number | null = null;
  private aimPointerStart = { x: 0, y: 0 };

  private cancelAimPointer(): void {
    const pointer = this.draggingPointer;
    this.draggingPointer = null;
    this.controller.dragging = false;
    if (pointer !== null && this.stage.hasPointerCapture(pointer)) {
      this.stage.releasePointerCapture(pointer);
    }
  }

  constructor() {
    const canvas = document.getElementById('game-canvas');
    const stage = document.querySelector('.stage') as HTMLElement | null;
    if (!(canvas instanceof HTMLCanvasElement) || !stage) {
      throw new Error('Game stage is missing');
    }
    this.canvas = canvas;
    this.stage = stage;
    this.renderer = new SoftGameRenderer(canvas);
    this.hud = new HUD({
      onPause: () => this.pause(),
      onToggleSound: () => this.toggleSound(),
      onShake: () => {
        if (this.state.phase !== 'playing') return;
        this.controller.useShake();
      },
      onSwap: () => {
        if (this.state.phase !== 'playing') return;
        this.controller.useSwap();
      },
    });
    this.controller = new SoftGameController({
      renderer: this.renderer,
      hud: this.hud,
      audio: this.audio,
      score: this.score,
      haptics: (pattern) => this.haptics(pattern),
      onGameOver: () => this.handleGameOver(),
    });
    this.developerPanel = new DeveloperPanel(this.controller, () => this.state.phase === 'playing',
      () => this.score.markPractice());
    this.screens = new ScreenManager({
      onStart: () => this.startRun(),
      onResume: () => this.resume(),
      onRestart: () => this.startRun(true),
      onHome: () => this.goHome(),
      onToggleSound: () => this.toggleSound(),
      onToggleHaptics: () => this.toggleHaptics(),
    });
    this.state.force('menu');
    this.screens.syncSettings(this.save.settings);
    this.screens.showStart(this.score.bestScore, this.score.bestLevel);
    this.screens.setStartReady(true);
    this.hud.setSound(this.save.settings.sound);
    this.hud.setBestBaseline(this.score.bestScore);
    this.bindInput();
    this.bindLifecycle();
    this.startLoop();
    this.renderer.render(this.controller.world, this.aimState(), 0, 0, 0);
    this.exposeDebugApi();
  }

  // ------------------------------------------------------------------ flow

  private startRun(isRestart = false): void {
    this.cancelAimPointer();
    if (this.gameOverTimer) {
      window.clearTimeout(this.gameOverTimer);
      this.gameOverTimer = 0;
    }
    if (this.replayHintTimer) {
      window.clearTimeout(this.replayHintTimer);
      this.replayHintTimer = 0;
    }
    this.screens.hideStart();
    this.screens.hidePause();
    this.screens.hideGameOver();
    this.developerPanel.close();
    this.score.reset();
    this.controller.start();
    this.state.force('playing');
    this.hud.resetTransient();
    this.hud.resetScore();
    this.hud.setBestBaseline(this.score.bestScore);
    this.hud.setMaxLevel(getLevel(2));
    this.hud.setToolCharges(3, 3);
    this.hud.setInteractionEnabled(true);
    this.hud.setDanger(0, 0);
    this.hud.setScore(0, this.score.bestScore, false);
    this.animateChromeIn();
    this.hud.setHintVisible(true);
    this.replayHintTimer = window.setTimeout(() => this.hud.setHintVisible(false), HINT_MS);
    this.audio
      .unlock()
      .then(() => {
        if (this.state.phase !== 'playing') return;
        this.audio.startGame();
        this.audio.startMusic();
      })
      .catch(() => {
        /* Audio is optional. */
      });
    this.resetClock();
    if (isRestart) this.hud.showToast('再来一局，水球重新装满了', 1800);
    this.renderer.render(
      this.controller.world,
      this.aimState(),
      this.controller.danger,
      performance.now() / 1000,
      0,
    );
  }

  private pause(): void {
    if (this.state.phase !== 'playing') return;
    this.cancelAimPointer();
    this.developerPanel.cancelGesture();
    this.state.transition('paused');
    this.controller.setPaused(true);
    this.hud.setInteractionEnabled(false);
    this.audio.pause();
    this.screens.showPause(this.score.score, getLevel(this.score.highestLevel));
  }

  private resume(): void {
    if (this.state.phase !== 'paused') return;
    this.screens.hidePause();
    this.state.transition('playing');
    this.controller.setPaused(false);
    this.hud.setInteractionEnabled(true);
    this.audio.resume();
    this.resetClock();
  }

  private handleGameOver(): void {
    if (this.state.phase !== 'playing') return;
    this.state.transition('gameover');
    this.developerPanel.close();
    this.controller.stop();
    this.hud.setInteractionEnabled(false);
    this.score.persist(true);
    this.audio.gameOver();
    this.audio.stopMusic();
    this.haptics([12, 50, 20, 50, 30]);
    this.renderer.render(
      this.controller.world,
      { ...this.aimState(), visible: false },
      this.controller.danger,
      performance.now() / 1000,
      0,
    );
    const isNewRecord = this.score.isNewRecord;
    this.gameOverTimer = window.setTimeout(() => {
      this.screens.showGameOver({
        score: this.score.score,
        best: this.score.bestScore,
        bestLevel: this.score.bestLevel,
        merges: this.controller.merges,
        isNewRecord,
      });
      if (isNewRecord) this.audio.newRecord();
      this.gameOverTimer = 0;
    }, 620);
  }

  private goHome(): void {
    if (this.gameOverTimer) {
      window.clearTimeout(this.gameOverTimer);
      this.gameOverTimer = 0;
    }
    if (this.replayHintTimer) {
      window.clearTimeout(this.replayHintTimer);
      this.replayHintTimer = 0;
    }
    this.score.persist(true);
    this.developerPanel.close();
    this.controller.stop();
    this.state.force('menu');
    this.audio.pause();
    this.audio.stopMusic();
    this.hud.setInteractionEnabled(false);
    this.hud.setHintVisible(false);
    this.screens.showStart(this.score.bestScore, this.score.bestLevel);
    this.screens.setStartReady(true);
    this.screens.syncSettings(this.save.settings);
    this.hud.setBestBaseline(this.score.bestScore);
  }

  private toggleSound(): void {
    const enabled = !this.save.settings.sound;
    this.save.update({ settings: { sound: enabled } });
    this.audio.setEnabled(enabled);
    this.hud.setSound(enabled);
    this.screens.syncSettings(this.save.settings);
  }

  private toggleHaptics(): void {
    const enabled = !this.save.settings.haptics;
    this.save.update({ settings: { haptics: enabled } });
    this.screens.syncSettings(this.save.settings);
    if (enabled) this.haptics(5);
  }

  private haptics(pattern: number | number[]): void {
    if (!this.save.settings.haptics) return;
    if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  }

  // ------------------------------------------------------------------ loop

  private startLoop(): void {
    if (this.raf) return;
    this.lastTime = 0;
    const tick = (time: number): void => {
      this.raf = requestAnimationFrame(tick);
      if (!this.lastTime) {
        this.lastTime = time;
        return;
      }
      const rawDt = Math.min(0.05, Math.max(0.001, (time - this.lastTime) / 1000));
      this.lastTime = time;
      const phase = this.state.phase;
      if (phase === 'menu') return;
      if (phase === 'playing') {
        this.accumulator = Math.min(this.accumulator + rawDt, FIXED * 4);
        let steps = 0;
        while (this.accumulator >= FIXED && steps < 4) {
          this.controller.update(FIXED);
          this.accumulator -= FIXED;
          steps++;
          if (this.state.phase !== 'playing') break;
        }
        if (this.state.phase === 'playing') {
          this.hud.update(rawDt);
          this.renderer.render(
            this.controller.world,
            this.aimState(),
            this.controller.danger,
            time / 1000,
            rawDt,
          );
        }
      } else {
        // Keep the paused / game-over aquarium responsive to a resize, but
        // do not advance physics or particles.
        this.renderer.render(
          this.controller.world,
          { ...this.aimState(), visible: false },
          this.controller.danger,
          time / 1000,
          0,
        );
      }
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (!this.raf) return;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private resetClock(): void {
    this.accumulator = 0;
    this.lastTime = 0;
  }

  private animateChromeIn(): void {
    const hud = document.getElementById('hud');
    const dock = document.getElementById('dock');
    if (hud) {
      gsap.killTweensOf(hud);
      gsap.fromTo(
        hud,
        { y: -12, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.48, ease: 'power3.out', clearProps: 'transform,opacity' },
      );
    }
    if (dock) {
      gsap.killTweensOf(dock);
      gsap.fromTo(
        dock,
        { y: 14, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.48, delay: 0.04, ease: 'power3.out', clearProps: 'transform,opacity' },
      );
    }
  }

  private aimState(): ReturnType<SoftGameController['getAimState']> {
    return this.controller.getAimState();
  }

  // ------------------------------------------------------------------ input

  private bindInput(): void {
    this.stage.addEventListener('pointerdown', (event) => {
      if (this.state.phase !== 'playing') return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (this.draggingPointer !== null) return;
      const x = this.renderer.screenToWorldX(event.clientX);
      const y = this.renderer.screenToWorldY(event.clientY);
      const picked = this.controller.pickSupply(x, y);
      if (!picked && !this.controller.hasSelection()) return;
      this.draggingPointer = event.pointerId;
      this.aimPointerStart = { x: event.clientX, y: event.clientY };
      this.stage.setPointerCapture(event.pointerId);
      this.hud.setHintVisible(false);
      event.preventDefault();
    });
    this.stage.addEventListener('pointermove', (event) => {
      if (this.state.phase !== 'playing') return;
      if (this.draggingPointer !== null && event.pointerId !== this.draggingPointer) return;
      if (this.draggingPointer === null || !this.controller.hasSelection()) return;
      if (!this.controller.dragging && Math.hypot(
        event.clientX - this.aimPointerStart.x,
        event.clientY - this.aimPointerStart.y,
      ) < 6) return;
      this.controller.setAim(
        this.renderer.screenToWorldX(event.clientX),
        this.renderer.screenToWorldY(event.clientY),
        true,
      );
    });
    const finish = (event: PointerEvent): void => {
      if (this.state.phase !== 'playing') return;
      if (this.draggingPointer !== event.pointerId) return;
      this.draggingPointer = null;
      if (this.controller.dragging) {
        const ok = this.controller.releaseLaunch();
        if (ok) {
          this.hud.setHintVisible(false);
          if (this.replayHintTimer) {
            window.clearTimeout(this.replayHintTimer);
            this.replayHintTimer = 0;
          }
        }
      }
      try {
        this.stage.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    };
    this.stage.addEventListener('pointerup', finish);
    const cancel = (event: PointerEvent): void => {
      if (this.draggingPointer === event.pointerId) this.cancelAimPointer();
    };
    this.stage.addEventListener('pointercancel', cancel);
    this.stage.addEventListener('lostpointercapture', cancel);
    window.addEventListener('keydown', (event) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'A')
      ) {
        return;
      }
      if (event.code === 'Escape' || event.code === 'KeyP') {
        if (this.state.phase === 'playing') this.pause();
        else if (this.state.phase === 'paused') this.resume();
        event.preventDefault();
        return;
      }
      if (this.state.phase !== 'playing') return;
      if (event.code === 'Digit1' || event.code === 'Digit2' || event.code === 'Digit3' || event.code === 'Digit4') {
        this.controller.selectSlot(Number(event.code.slice(-1)) - 1);
        event.preventDefault();
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.code)) {
        if (!this.controller.hasSelection()) return;
        const aim = this.aimState();
        const dx = event.code === 'ArrowLeft' ? -0.32 : event.code === 'ArrowRight' ? 0.32 : 0;
        const dy = event.code === 'ArrowUp' ? -0.32 : event.code === 'ArrowDown' ? 0.32 : 0;
        this.controller.setAim(aim.x + dx, aim.y + dy, true);
        event.preventDefault();
      } else if (event.code === 'Space') {
        if (!this.controller.hasSelection()) return;
        const ok = this.controller.releaseLaunch();
        if (ok) this.hud.setHintVisible(false);
        event.preventDefault();
      }
    });
    const resize = (): void => {
      const rect = this.stage.getBoundingClientRect();
      this.stageSize = { width: rect.width, height: rect.height };
    };
    resize();
    window.addEventListener('resize', resize);
  }

  private bindLifecycle(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.suspendForVisibility();
        if (this.state.phase === 'playing') {
          this.pausedByVisibility = true;
          this.pause();
        }
      } else {
        this.audio.resumeFromVisibility();
        this.pausedByVisibility = false;
      }
    });
  }

  // ------------------------------------------------------------------ debug

  private exposeDebugApi(): void {
    if (!import.meta.env.DEV) return;
    const game = this;
    const api = {
      state: () => ({
        phase: game.state.phase,
        score: game.score.score,
        best: game.score.bestScore,
        bestLevel: game.score.bestLevel,
        highest: game.score.highestLevel,
        level: game.controller.current.value,
        next: game.controller.nextLevel.value,
        bodies: game.controller.world.bodies.length,
        danger: game.controller.danger,
        tools: game.controller.toolCharges,
      }),
      drop: (x = 0) => {
        if (!game.controller.selectSlot(0)) return false;
        game.controller.setAim(x, WATER_GAME.container.spawnY + 1.6, true);
        return game.controller.releaseLaunch();
      },
      shake: () => game.controller.useShake(),
      swap: () => game.controller.useSwap(),
      pause: () => game.pause(),
      resume: () => game.resume(),
      home: () => game.goHome(),
      restart: () => game.startRun(true),
      forceGameOver: () => game.handleGameOver(),
      world: game.controller.world,
      controller: game.controller,
      renderer: game.renderer,
      simulate: (seconds: number) => {
        const steps = Math.floor(seconds / FIXED);
        for (let i = 0; i < steps; i++) game.controller.update(FIXED);
      },
      restoreRepro: (json: string) => {
        const snapshot = JSON.parse(json) as ReturnType<SoftGameController['captureRepro']>;
        if (snapshot.format !== 'jelly-bloom-repro' || snapshot.version !== 1) throw new Error('Unsupported repro format');
        game.startRun();
        game.controller.restoreRepro(snapshot);
        game.pause();
        game.renderer.render(game.controller.world, game.aimState(), game.controller.danger, performance.now() / 1000, 0);
      },
      snapshot: () => ({
        bodies: game.controller.world.bodies.map((b) => ({
          level: b.level.value,
          x: b.centerX,
          y: b.centerY,
          top: b.top,
          area: b.areaRatio,
          liquid: Math.hypot(b.liquidX, b.liquidY) / b.radius,
        })),
        stats: game.controller.world.stats,
      }),
      spawnPair: (value: number, x = 0) => {
        const level = getLevel(value);
        const add = (offset: number): SoftBody => {
          const b = new SoftBody(
            {
              id: 9000 + Math.floor(Math.random() * 1000),
              level,
              x: x + offset,
              y: 1.2,
              radius: level.radius,
              nodeCount: game.controller.tuning.nodes,
              seed: Math.random() * 99,
            },
            game.controller.tuning,
          );
          game.controller.world.addBody(b);
          return b;
        };
        add(-level.radius * 0.7);
        add(level.radius * 0.7);
      },
      dangerLine: WATER_GAME.container.dangerY,
    };
    (window as unknown as { __JELLY_DEBUG__: typeof api }).__JELLY_DEBUG__ = api;
  }
}
