import { gsap } from 'gsap';
import { GameLoop } from './GameLoop';
import { SceneManager } from './SceneManager';
import { SaveStore } from './SaveStore';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { EffectsManager } from '../rendering/EffectsManager';
import { AimIndicator } from '../rendering/AimIndicator';
import { AudioManager } from '../audio/AudioManager';
import { GameController, type GameOverInfo } from '../gameplay/GameController';
import { InputController } from '../gameplay/InputController';
import { GameState } from '../gameplay/GameState';
import { ScoreManager } from '../gameplay/ScoreManager';
import { HUD } from '../ui/HUD';
import { ScreenManager } from '../ui/ScreenManager';
import { GAME_CONFIG, getLevel, LEVELS } from '../config/levels';
import type { QualityTier } from './SceneManager';

const HINT_DURATION_MS = 5600;

export class Game {
  private canvas: HTMLCanvasElement;
  private stage: HTMLElement;
  private app: HTMLElement;

  private save!: SaveStore;
  private state = new GameState();
  private physics!: PhysicsWorld;
  private sceneManager!: SceneManager;
  private effects!: EffectsManager;
  private aim!: AimIndicator;
  private hud!: HUD;
  private screens!: ScreenManager;
  private audio!: AudioManager;
  private score!: ScoreManager;
  private controller!: GameController;
  private input!: InputController;
  private loop!: GameLoop;

  private resizeObserver: ResizeObserver | null = null;
  private resizeQueued = false;
  private ready = false;
  private starting = false;
  private gameOverOverlayShown = false;
  private gameOverInfo: GameOverInfo | null = null;
  private gameOverTimer = 0;
  private recordTimer = 0;
  private hintTimer = 0;
  private lastElapsed = 0;
  private qualityTimer = 0;
  private lowQualityChecks = 0;
  private highQualityChecks = 0;
  private autoQuality = true;
  private forcedQuality: QualityTier | null = null;

  constructor() {
    const canvas = document.getElementById('game-canvas');
    const stage = document.getElementById('stage');
    const app = document.getElementById('app');
    if (!canvas || !stage || !app) {
      throw new Error('Jelly Bloom: required DOM nodes are missing.');
    }
    this.canvas = canvas as HTMLCanvasElement;
    this.stage = stage;
    this.app = app;
  }

  async init(): Promise<void> {
    this.save = new SaveStore();
    this.parseQualityPreference();

    try {
      await document.fonts.ready;
    } catch {
      // System fonts are a perfectly fine fallback.
    }

    try {
      this.physics = new PhysicsWorld();
      await this.physics.init();
      this.sceneManager = new SceneManager(this.canvas);
      this.effects = new EffectsManager(this.sceneManager.world, this.sceneManager.assets);
      this.aim = new AimIndicator(this.sceneManager.world, this.sceneManager.assets);

      this.hud = new HUD({
        onPause: () => this.pauseGame(),
        onToggleSound: () => this.toggleSound(),
        onShake: () => this.controller.useShake(),
        onSwap: () => this.controller.useSwap(),
      });
      this.screens = new ScreenManager({
        onStart: () => void this.startRun(),
        onResume: () => this.resumeGame(),
        onRestart: () => void this.restartRun(),
        onHome: () => this.goHome(),
        onToggleSound: () => this.toggleSound(),
        onToggleHaptics: () => this.toggleHaptics(),
      });

      this.audio = new AudioManager(this.save.settings.sound);
      this.score = new ScoreManager(this.save);

      this.controller = new GameController({
        scene: this.sceneManager.world,
        assets: this.sceneManager.assets,
        effects: this.effects,
        aim: this.aim,
        physics: this.physics,
        hud: this.hud,
        audio: this.audio,
        score: this.score,
        camera: this.sceneManager.camera,
        stage: this.stage,
        vibrate: (pattern) => this.vibrate(pattern),
        onGameOver: (info) => this.handleGameOver(info),
      });

      this.input = new InputController(this.stage, this.sceneManager.camera, {
        canInteract: () => this.state.phase === 'playing' && this.controller.isInteractive,
        getAimLimit: () => this.controller.getAimLimit(),
        onAim: (x, active) => this.controller.setAim(x, active),
        onDrop: (x) => this.controller.requestDrop(x),
        onPauseRequest: () => this.pauseGame(),
        onFirstInteraction: () => {
          void this.audio.unlock();
          this.hud.setHintVisible(false);
        },
      });

      this.loop = new GameLoop(
        GAME_CONFIG.physics.fixedStep,
        GAME_CONFIG.physics.maxSubSteps,
        {
          onFixedStep: (dt, now) => {
            if (this.state.phase === 'playing') this.controller.fixedStep(dt, now);
          },
          onFrame: (dt, elapsed) => this.onFrame(dt, elapsed),
        },
      );

      this.bindEvents();
      this.applyInitialUi();
      this.resize();
      this.observeResize();

      // Draw the start scene at the correct size while warming shaders.
      this.hud.setScore(0, this.save.progress.bestScore, false);
      this.hud.setBestBaseline(this.save.progress.bestScore);
      this.hud.setMaxLevel(getLevel(this.save.progress.bestLevel));
      this.hud.setSound(this.save.settings.sound);
      this.screens.syncSettings(this.save.settings);
      this.screens.showStart(this.save.progress.bestScore, this.save.progress.bestLevel);
      this.state.transition('menu');

      await this.sceneManager.warmup();
      this.sceneManager.render();
      this.resize();
      this.ready = true;
      this.screens.setStartReady(true);
      this.screens.syncSettings(this.save.settings);
      this.setupDebugApi();
    } catch (error) {
      console.error('[Jelly Bloom] Failed to initialise the 3D scene.', error);
      this.showFallback(error);
    }
  }

  private parseQualityPreference(): void {
    const value = new URLSearchParams(window.location.search).get('quality');
    if (value === 'low' || value === '0') {
      this.forcedQuality = 0;
      this.autoQuality = false;
    } else if (value === 'medium' || value === '1') {
      this.forcedQuality = 1;
      this.autoQuality = false;
    } else if (value === 'high' || value === '2') {
      this.forcedQuality = 2;
      this.autoQuality = false;
    }
  }

  private applyInitialUi(): void {
    this.hud.setInteractionEnabled(false);
    this.hud.setHintVisible(false);
    this.hud.setDanger(0);
    this.screens.syncSettings(this.save.settings);
    this.screens.setStartReady(false);
  }

  private bindEvents(): void {
    document.addEventListener('visibilitychange', () => this.handleVisibilityChange());
    window.addEventListener('pagehide', () => this.score?.persist(true));
    window.addEventListener('beforeunload', () => this.score?.persist(true));
    window.addEventListener('keydown', (event) => {
      if (event.code !== 'Escape') return;
      if (this.state.phase === 'paused') {
        event.preventDefault();
        this.resumeGame();
      } else if (this.state.phase === 'gameover' && this.gameOverOverlayShown) {
        event.preventDefault();
        this.goHome();
      }
    });
    window.addEventListener('resize', () => this.queueResize());
    window.addEventListener('orientationchange', () => {
      window.setTimeout(() => this.resize(), 160);
      window.setTimeout(() => this.resize(), 460);
    });
    // Keep double-tap zoom from turning a quick drop into a viewport zoom on iOS.
    this.stage.addEventListener('touchstart', (event) => {
      if (event.touches.length > 1) event.preventDefault();
    }, { passive: false });
    this.stage.addEventListener('dblclick', (event) => event.preventDefault());
  }

  private observeResize(): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.resizeObserver = new ResizeObserver(() => this.queueResize());
    this.resizeObserver.observe(this.stage);
  }

  private queueResize(): void {
    if (this.resizeQueued) return;
    this.resizeQueued = true;
    requestAnimationFrame(() => {
      this.resizeQueued = false;
      this.resize();
    });
  }

  private resize(): void {
    if (!this.sceneManager) return;
    const rect = this.stage.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    this.sceneManager.resize(rect.width, rect.height);
    if (this.forcedQuality !== null) {
      this.sceneManager.setQuality(this.forcedQuality);
    }
    this.effects?.setViewScale(this.sceneManager.viewportScale);
    if (!this.loop?.isRunning) {
      if (this.state.phase === 'paused' || this.state.phase === 'gameover') {
        this.sceneManager.update(0, this.lastElapsed, this.controller?.dangerLevel ?? 0);
        this.sceneManager.render();
      }
    }
  }

  private onFrame(dt: number, elapsed: number): void {
    this.lastElapsed = elapsed;
    const phase = this.state.phase;
    if (phase !== 'playing' && !(phase === 'gameover' && !this.gameOverOverlayShown)) {
      return;
    }
    if (!this.controller) return;
    this.controller.frame(dt, elapsed);
    this.sceneManager.update(dt, elapsed, this.controller.dangerLevel);
    this.sceneManager.render();
    if (phase === 'playing') this.updateAdaptiveQuality(dt);
  }

  private updateAdaptiveQuality(dt: number): void {
    if (!this.autoQuality) return;
    this.qualityTimer += dt;
    if (this.qualityTimer < 2.4) return;
    this.qualityTimer = 0;
    const average = this.loop.averageFrameMsValue;
    if (!Number.isFinite(average) || average <= 0) return;
    if (average > 24) {
      this.lowQualityChecks++;
      this.highQualityChecks = 0;
    } else if (average < 17.5) {
      this.highQualityChecks++;
      this.lowQualityChecks = 0;
    } else {
      this.lowQualityChecks = Math.max(0, this.lowQualityChecks - 1);
      this.highQualityChecks = 0;
    }

    const current = this.sceneManager.currentQuality;
    if (this.lowQualityChecks >= 2 && current > 0) {
      this.lowQualityChecks = 0;
      this.sceneManager.setQuality((current - 1) as QualityTier);
      this.resize();
      return;
    }
    if (this.highQualityChecks >= 5 && current < 2) {
      this.highQualityChecks = 0;
      this.sceneManager.setQuality((current + 1) as QualityTier);
      this.resize();
    }
  }

  private async startRun(): Promise<void> {
    if (!this.ready || this.starting) return;
    if (this.state.phase === 'playing') return;
    this.starting = true;
    let started = false;
    try {
      await this.audio.unlock();
      this.audio.uiTap();
      this.clearTimers();
      this.screens.hideAll();
      if (!this.state.transition('playing')) return;
      started = true;

      this.gameOverInfo = null;
      this.gameOverOverlayShown = false;
      this.lowQualityChecks = 0;
      this.highQualityChecks = 0;
      this.qualityTimer = 0;
      this.input.cancelAim();
      this.controller.beginRun();
      this.resize();
      this.audio.startGame();
      this.loop.stop();
      this.loop.start();
      this.scheduleHint();
      this.hud.setSound(this.save.settings.sound);
      this.animateChromeIn();
    } catch (error) {
      console.error('[Jelly Bloom] Could not start a run.', error);
      this.state.force('menu');
      this.screens.hideAll();
      this.screens.showStart(this.save.progress.bestScore, this.save.progress.bestLevel);
      this.screens.setStartReady(true);
      this.screens.resetStartButton();
    } finally {
      this.starting = false;
      if (!started) this.screens.resetStartButton();
    }
  }

  private animateChromeIn(): void {
    const hud = document.getElementById('hud');
    const dock = document.getElementById('dock');
    if (hud) {
      gsap.killTweensOf(hud);
      gsap.fromTo(
        hud,
        { y: -14, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.55, ease: 'power3.out', clearProps: 'transform,opacity' },
      );
    }
    if (dock) {
      gsap.killTweensOf(dock);
      gsap.fromTo(
        dock,
        { y: 16, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.55, delay: 0.05, ease: 'power3.out', clearProps: 'transform,opacity' },
      );
    }
  }

  private scheduleHint(): void {
    if (this.hintTimer) window.clearTimeout(this.hintTimer);
    this.hud.setHintVisible(true);
    this.hintTimer = window.setTimeout(() => {
      this.hud.setHintVisible(false);
    }, HINT_DURATION_MS);
  }

  private pauseGame(): void {
    if (this.state.phase !== 'playing') return;
    if (!this.state.transition('paused')) return;
    if (this.hintTimer) {
      window.clearTimeout(this.hintTimer);
      this.hintTimer = 0;
    }
    this.controller.setInteractive(false);
    this.input.cancelAim();
    this.hud.setHintVisible(false);
    this.loop.stop();
    this.audio.pause();
    this.score.persist(true);
    this.sceneManager.update(0, this.lastElapsed, this.controller.dangerLevel);
    this.sceneManager.render();
    this.screens.showPause(this.score.score, getLevel(this.score.highestLevel));
  }

  private resumeGame(): void {
    if (this.state.phase !== 'paused') return;
    if (!this.state.transition('playing')) return;
    this.screens.hidePause();
    this.controller.setInteractive(true);
    this.audio.resume();
    this.qualityTimer = 0;
    this.loop.start();
  }

  private async restartRun(): Promise<void> {
    if (this.state.phase !== 'paused' && this.state.phase !== 'gameover') return;
    this.clearTimers();
    this.screens.hideAll();
    await this.startRun();
  }

  private goHome(): void {
    if (this.state.phase !== 'paused' && this.state.phase !== 'gameover') return;
    if (!this.state.transition('menu')) return;
    this.clearTimers();
    this.loop.stop();
    this.input.cancelAim();
    this.controller.reset();
    this.score.persist(true);
    this.audio.pause();
    this.gameOverInfo = null;
    this.gameOverOverlayShown = false;
    this.hud.setInteractionEnabled(false);
    this.hud.setHintVisible(false);
    this.hud.setDanger(0);
    this.screens.hideAll();
    this.screens.showStart(this.save.progress.bestScore, this.save.progress.bestLevel);
    this.screens.syncSettings(this.save.settings);
    this.screens.setStartReady(true);
  }

  private handleGameOver(info: GameOverInfo): void {
    if (this.state.phase !== 'playing') return;
    if (!this.state.transition('gameover')) return;
    this.gameOverInfo = info;
    this.gameOverOverlayShown = false;
    this.score.persist(true);
    if (this.hintTimer) {
      window.clearTimeout(this.hintTimer);
      this.hintTimer = 0;
    }
    this.hud.setHintVisible(false);
    this.audio.gameOver();
    this.vibrate([26, 40, 60, 30]);
    if (info.isNewRecord) {
      this.recordTimer = window.setTimeout(() => {
        this.audio.newRecord();
      }, 900);
    }
    if (this.gameOverTimer) window.clearTimeout(this.gameOverTimer);
    this.gameOverTimer = window.setTimeout(() => {
      if (this.state.phase === 'gameover') this.presentGameOver();
    }, 720);
  }

  private presentGameOver(): void {
    if (!this.gameOverInfo || this.gameOverOverlayShown) return;
    this.gameOverOverlayShown = true;
    this.screens.showGameOver(this.gameOverInfo);
    this.loop.stop();
    this.audio.pause();
  }

  private clearTimers(): void {
    if (this.gameOverTimer) {
      window.clearTimeout(this.gameOverTimer);
      this.gameOverTimer = 0;
    }
    if (this.recordTimer) {
      window.clearTimeout(this.recordTimer);
      this.recordTimer = 0;
    }
    if (this.hintTimer) {
      window.clearTimeout(this.hintTimer);
      this.hintTimer = 0;
    }
  }

  private toggleSound(): void {
    const next = !this.save.settings.sound;
    if (!next && this.audio.isEnabled) {
      this.audio.uiTap();
    }
    this.save.update({ settings: { sound: next } });
    this.audio.setEnabled(next);
    this.hud.setSound(next);
    this.screens.syncSettings(this.save.settings);
    if (next) {
      void this.audio.unlock().then(() => this.audio.uiTap());
    }
  }

  private toggleHaptics(): void {
    const next = !this.save.settings.haptics;
    this.save.update({ settings: { haptics: next } });
    this.screens.syncSettings(this.save.settings);
    if (next) this.vibrate(14);
  }

  private vibrate(pattern: number | number[]): void {
    if (!this.save.settings.haptics) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Haptics are a garnish, not a requirement.
    }
  }

  private handleVisibilityChange(): void {
    if (!this.ready) return;
    if (document.hidden) {
      this.score.persist(true);
      if (this.state.phase === 'playing') {
        this.pauseGame();
      } else {
        this.audio.suspendForVisibility();
      }
      return;
    }
    if (this.state.phase === 'gameover' && !this.gameOverOverlayShown) {
      this.presentGameOver();
      return;
    }
    if (this.state.phase === 'playing') {
      this.audio.resumeFromVisibility();
    }
  }

  private showFallback(error: unknown): void {
    const message =
      error instanceof Error ? error.message : '未知的图形初始化错误';
    console.error('[Jelly Bloom]', message);
    const fallback = document.createElement('div');
    fallback.className = 'webgl-fallback';
    fallback.style.zIndex = '300';
    fallback.innerHTML = `
      <div>
        <strong>果冻花园暂时进不去</strong>
        这颗 3D 果冻需要支持 WebGL 2 的浏览器。<br />
        请用最新版 Safari / Chrome / Edge 打开，<br />并确认没有开启省电或屏蔽图形的模式。
      </div>
    `;
    this.app.appendChild(fallback);
    this.screens?.setStartReady(false);
    const label = document.getElementById('startBtnLabel');
    if (label) label.textContent = '设备暂不支持 WebGL';
  }

  private setupDebugApi(): void {
    if (!import.meta.env.DEV) return;
    const game = this;
    const debug = {
      state: () => this.state.phase,
      start: () => this.startRun(),
      pause: () => this.pauseGame(),
      resume: () => this.resumeGame(),
      spawnPair: (value = 16) => this.controller.debugSpawnPair(value),
      spawn: (value: number, x = 0) => this.controller.debugSpawn(value, x),
      snapshot: () => this.controller.debugSnapshot(),
      forceGameOver: () => this.controller.debugForceGameOver(),
      setNoDanger: (enabled: boolean) => this.controller.debugSetNoDanger(enabled),
      setNoMerge: (enabled: boolean) => this.controller.debugSetNoMerge(enabled),
      setQuality: (tier: 0 | 1 | 2) => {
        this.autoQuality = false;
        this.sceneManager.setQuality(tier);
        this.resize();
      },
      setAutoQuality: (enabled: boolean) => {
        this.autoQuality = enabled;
      },
      info: () => ({
        score: this.score.score,
        best: this.score.bestScore,
        bestLevel: this.score.bestLevel,
        phase: this.state.phase,
        balls: this.controller.count,
        quality: this.sceneManager.currentQuality,
        dpr: this.sceneManager.renderer.getPixelRatio(),
        drawCalls: this.sceneManager.renderer.info.render.calls,
        triangles: this.sceneManager.renderer.info.render.triangles,
      }),
      get controller(): GameController {
        return game.controller;
      },
      get sceneManager(): SceneManager {
        return game.sceneManager;
      },
      get audio(): AudioManager {
        return game.audio;
      },
    };
    (window as unknown as { __JELLY_DEBUG__: typeof debug }).__JELLY_DEBUG__ = debug;
  }

  get levelsCount(): number {
    return LEVELS.length;
  }
}
