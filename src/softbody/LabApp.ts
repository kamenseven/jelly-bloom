import { LEVELS } from '../config/levels';
import { clamp } from '../utils/colors';
import { SoftBody } from './SoftBody';
import { DEFAULT_TUNING, type SoftBodyTuning } from './SoftBodyConfig';
import { SoftBodyWorld } from './SoftBodyWorld';
import { drawWaterBalloon } from './WaterVisuals';

type ScenarioName = 'fall' | 'squeeze' | 'stop' | 'collide' | 'stack' | 'knead' | 'stress';

interface ScenarioCopy {
  index: string;
  title: string;
  description: string;
  badge: string;
}

const SCENARIOS: Record<Exclude<ScenarioName, 'stress'>, ScenarioCopy> = {
  fall: {
    index: 'TEST 1',
    title: '自由落体',
    description: '观察落地瞬间的底部压扁、面积回弹与内部液体的二次晃动。',
    badge: 'FREE FALL',
  },
  squeeze: {
    index: 'TEST 2',
    title: '局部挤压',
    description: '按住画面中的水球向下压。局部出现凹陷时，其他区域应向外鼓起。',
    badge: 'LOCAL SQUEEZE',
  },
  stop: {
    index: 'TEST 3',
    title: '快速移动 / 急停',
    description: '水球向右冲刺并撞击玻璃壁。看液体代理继续向前，外轮廓滞后回弹。',
    badge: 'RAPID STOP',
  },
  collide: {
    index: 'TEST 4',
    title: '双球碰撞',
    description: '两个不同大小的水球相撞，观察接触面凹陷、薄膜回弹和液体惯性。',
    badge: 'TWO BODY IMPACT',
  },
  stack: {
    index: 'TEST 5',
    title: '多球堆叠',
    description: '8 个水球在容器内自由落下。观察堆叠稳定性、面积误差和穿透。',
    badge: 'STACKING',
  },
  knead: {
    index: 'TEST 6',
    title: '连续挤压',
    description: '交替从不同方向挤压同一颗水球，检验长期面积守恒和轮廓自交情况。',
    badge: 'KNEAD CYCLE',
  },
};

interface PressMarker {
  x: number;
  y: number;
  age: number;
}

export class SoftBodyLab {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private host: HTMLElement;
  private tuning: SoftBodyTuning = { ...DEFAULT_TUNING };
  private world: SoftBodyWorld;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private worldLeft = -3.7;
  private worldRight = 3.7;
  private worldTop = -2.4;
  private worldBottom = 5.35;
  private scenario: ScenarioName = 'fall';
  private paused = false;
  private debug = false;
  private pointerDown = false;
  private pointerX = 0;
  private pointerY = 0;
  private pressMarkers: PressMarker[] = [];
  private kneadTimer = 2.0;
  private frameCount = 0;
  private fpsElapsed = 0;
  private fps = 0;
  private renderMs = 0;
  private statsTimer = 0;
  private lastTime = 0;
  private accumulator = 0;
  private rafId = 0;
  private bodySequence = 0;
  private resizeObserver: ResizeObserver;
  private benchStart = 0;
  private benchSamples = 0;
  private stressQueue: Array<{ level: number; x: number }> = [];
  private stressSpawnTimer = 0;
  private stressSpawned = 0;
  private benchFpsSum = 0;
  private benchRunning = false;
  private benchCount = 0;
  private benchResult: {
    count: number;
    fps: number;
    stepMs: number;
    detectMs: number;
    solveMs: number;
    renderMs: number;
    areaPercent: number;
    penetration: number;
  } | null = null;
  private stageCopy!: HTMLElement;
  private stageCopyIndex!: HTMLElement;
  private stageCopyTitle!: HTMLElement;
  private stageCopyText!: HTMLElement;
  private scenarioLabel!: HTMLElement;
  private pauseBadge!: HTMLElement;
  private pauseButton!: HTMLButtonElement;
  private debugButton!: HTMLButtonElement;
  private fpsEl!: HTMLElement;
  private mStep!: HTMLElement;
  private mDetect!: HTMLElement;
  private mSolve!: HTMLElement;
  private mRender!: HTMLElement;
  private mBodies!: HTMLElement;
  private mContacts!: HTMLElement;
  private mArea!: HTMLElement;
  private mPenetration!: HTMLElement;
  private areaBar!: HTMLElement;
  private labNote!: HTMLElement;
  private benchEl!: HTMLElement;
  private benchCountEl!: HTMLElement;
  private benchValueEl!: HTMLElement;
  private benchDetailEl!: HTMLElement;

  constructor(canvas: HTMLCanvasElement, host: HTMLElement) {
    this.canvas = canvas;
    this.host = host;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;

    this.world = new SoftBodyWorld(
      { left: -3.25, right: 3.25, floor: 4.85 },
      this.tuning,
    );
    // The lab sliders mutate this object, so the world must observe it live.
    this.world.tuning = this.tuning;
    this.cacheElements();
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.setScenario('fall');
    this.lastTime = 0;
    this.rafId = requestAnimationFrame(this.loop);
    this.exposeApi();
  }

  private cacheElements(): void {
    const byId = <T extends HTMLElement>(id: string): T => {
      const el = document.getElementById(id);
      if (!el) throw new Error(`Missing lab element #${id}`);
      return el as T;
    };
    this.stageCopy = byId('labStageCopy');
    this.stageCopyIndex = this.stageCopy.querySelector('span') as HTMLElement;
    this.stageCopyTitle = this.stageCopy.querySelector('strong') as HTMLElement;
    this.stageCopyText = this.stageCopy.querySelector('p') as HTMLElement;
    this.scenarioLabel = byId('labScenarioLabel');
    this.pauseBadge = byId('labPauseBadge');
    this.pauseButton = byId<HTMLButtonElement>('labPause');
    this.debugButton = byId<HTMLButtonElement>('labDebug');
    this.fpsEl = byId('labFps');
    this.mStep = byId('mStep');
    this.mDetect = byId('mDetect');
    this.mSolve = byId('mSolve');
    this.mRender = byId('mRender');
    this.mBodies = byId('mBodies');
    this.mContacts = byId('mContacts');
    this.mArea = byId('mArea');
    this.mPenetration = byId('mPenetration');
    this.areaBar = byId('labAreaBar');
    this.labNote = byId('labNote');
    this.benchEl = byId('labBench');
    this.benchCountEl = byId('benchCount');
    this.benchValueEl = byId('benchValue');
    this.benchDetailEl = byId('benchDetail');
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.resize());
    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      this.pointerDown = true;
      this.setPointer(event);
      this.canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    this.canvas.addEventListener('pointermove', (event) => {
      this.setPointer(event);
      if (this.pointerDown) event.preventDefault();
    });
    const up = (event: PointerEvent) => {
      this.pointerDown = false;
      try {
        this.canvas.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    };
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);
    this.canvas.addEventListener('pointerleave', () => {
      this.pointerDown = false;
    });

    document.querySelectorAll<HTMLButtonElement>('[data-scenario]').forEach((button) => {
      button.addEventListener('click', () => {
        const name = button.dataset.scenario as Exclude<ScenarioName, 'stress'>;
        if (name) this.setScenario(name);
      });
    });
    document.querySelectorAll<HTMLButtonElement>('[data-stress]').forEach((button) => {
      button.addEventListener('click', () => {
        const count = Number(button.dataset.stress);
        if (count) this.startStress(count);
      });
    });
    this.pauseButton.addEventListener('click', () => this.togglePause());
    document.getElementById('labReset')?.addEventListener('click', () => {
      if (this.scenario === 'stress') this.startStress(this.benchCount || 10);
      else this.setScenario(this.scenario);
    });
    this.debugButton.addEventListener('click', () => {
      this.debug = !this.debug;
      this.debugButton.setAttribute('aria-pressed', String(this.debug));
      this.debugButton.textContent = this.debug ? '隐藏节点' : '显示节点';
    });

    const area = document.getElementById('areaStiffness') as HTMLInputElement;
    const stretch = document.getElementById('stretchStiffness') as HTMLInputElement;
    const liquid = document.getElementById('liquidGain') as HTMLInputElement;
    const iterations = document.getElementById('iterations') as HTMLInputElement;
    const spring = document.getElementById('liquidSpring') as HTMLInputElement;
    const bindRange = (input: HTMLInputElement, handler: (value: number) => void) => {
      const update = () => {
        const value = Number(input.value);
        input.style.setProperty('--value', `${value}%`);
        handler(value);
      };
      input.addEventListener('input', update);
      update();
    };
    bindRange(area, (v) => {
      this.tuning.areaCompliance = 10 ** (-4 - (v / 100) * 3);
      const label = document.getElementById('vArea');
      if (label) label.textContent = v > 66 ? '高' : v > 33 ? '中' : '低';
    });
    bindRange(stretch, (v) => {
      this.tuning.stretchCompliance = 10 ** (-3 - (v / 100) * 2.5);
      const label = document.getElementById('vStretch');
      if (label) label.textContent = v > 66 ? '较硬' : v > 33 ? '中' : '柔软';
    });
    bindRange(liquid, (v) => {
      const gain = v / 100;
      this.tuning.liquidInertiaGain = gain;
      const label = document.getElementById('vLiquid');
      if (label) label.textContent = gain.toFixed(2);
    });
    bindRange(iterations, (v) => {
      this.tuning.iterations = Math.round(v);
      const label = document.getElementById('vIterations');
      if (label) label.textContent = String(Math.round(v));
    });
    bindRange(spring, (v) => {
      this.tuning.liquidStiffness = v;
      const label = document.getElementById('vSpring');
      if (label) label.textContent = String(v);
    });
  }

  private setPointer(event: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerX = (event.clientX - rect.left - this.offsetX) / this.scale;
    this.pointerY = (event.clientY - rect.top - this.offsetY) / this.scale;
  }

  private resize(): void {
    const rect = this.host.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    const w = this.worldRight - this.worldLeft;
    const h = this.worldBottom - this.worldTop;
    this.scale = Math.min(this.width / w, this.height / h) * 0.945;
    this.offsetX = this.width / 2 - ((this.worldLeft + this.worldRight) / 2) * this.scale;
    this.offsetY = this.height / 2 - ((this.worldTop + this.worldBottom) / 2) * this.scale;
  }

  private setScenario(scenario: Exclude<ScenarioName, 'stress'>): void {
    this.scenario = scenario;
    this.benchRunning = false;
    this.benchResult = null;
    this.benchEl.hidden = true;
    this.world.clear();
    this.bodySequence = 0;
    this.kneadTimer = 1.4;
    this.pointerDown = false;
    this.pressMarkers.length = 0;
    this.world.resetStats();
    this.paused = false;
    this.updatePauseUi();
    document.querySelectorAll<HTMLButtonElement>('[data-scenario]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.scenario === scenario);
    });
    const copy = SCENARIOS[scenario];
    this.stageCopyIndex.textContent = copy.index;
    this.stageCopyTitle.textContent = copy.title;
    this.stageCopyText.textContent = copy.description;
    this.scenarioLabel.textContent = copy.badge;
    this.labNote.textContent = '面积误差应长期保持在较低水平；顶部数字单位为世界单位。';

    switch (scenario) {
      case 'fall':
        this.addBall(LEVELS[5].value, 0, -1.1, 0.78, 0, 0);
        break;
      case 'squeeze':
        this.addBall(LEVELS[4].value, 0, 3.9, 0.8, 0, 0);
        break;
      case 'stop':
        this.addBall(LEVELS[5].value, -2.05, 1.8, 0.68, 7.8, -0.5);
        break;
      case 'collide':
        this.addBall(LEVELS[4].value, -2.75, 1.65, 0.58, 5.2, 0);
        this.addBall(LEVELS[7].value, 2.1, 2.35, 0.72, -1.4, 0);
        break;
      case 'stack':
        this.spawnStack(8);
        break;
      case 'knead':
        this.addBall(LEVELS[6].value, 0, 3.85, 0.82, 0, 0);
        break;
    }
  }

  private startStress(count: number): void {
    this.scenario = 'stress';
    this.world.clear();
    this.bodySequence = 0;
    this.pressMarkers.length = 0;
    this.world.resetStats();
    this.paused = false;
    this.benchRunning = true;
    this.benchResult = null;
    this.benchCount = count;
    this.benchStart = 0;
    this.benchSamples = 0;
    this.benchFpsSum = 0;
    this.benchEl.hidden = false;
    this.benchCountEl.textContent = String(count);
    this.benchValueEl.textContent = '— FPS';
    this.benchDetailEl.textContent = 'filling the tank…';
    this.updatePauseUi();
    document.querySelectorAll<HTMLButtonElement>('[data-scenario]').forEach((button) => {
      button.classList.remove('is-active');
    });
    this.stageCopyIndex.textContent = 'STRESS TEST';
    this.stageCopyTitle.textContent = `${count} 球性能压力`;
    this.stageCopyText.textContent = '水球依次落入容器，堆积稳定后记录帧率、耗时、面积误差和穿透。';
    this.scenarioLabel.textContent = `STRESS ${count}`;
    this.stressQueue = [];
    this.stressSpawned = 0;
    this.stressSpawnTimer = 0.2;
    for (let i = 0; i < count; i++) {
      const columns = count <= 5 ? Math.max(1, count) : 5;
      const col = i % columns;
      const x = columns === 1 ? 0 : -2.45 + (4.9 * col) / (columns - 1);
      this.stressQueue.push({ level: LEVELS[(i * 3 + 2) % 7].value, x });
    }
  }

  private updateStressQueue(dt: number): void {
    if (this.stressQueue.length === 0) return;
    this.stressSpawnTimer -= dt;
    if (this.stressSpawnTimer > 0) return;
    this.stressSpawnTimer = 0.16;
    const next = this.stressQueue.shift();
    if (!next) return;
    const radius = 0.36 + (this.stressSpawned % 4) * 0.035;
    this.addBall(next.level, next.x, -1.25, radius, 0, 0);
    this.stressSpawned++;
    if (this.stressQueue.length === 0) {
      this.benchStart = performance.now() + 1600;
      this.benchDetailEl.textContent = 'settling…';
    }
  }

  private spawnStack(count: number): void {
    for (let i = 0; i < count; i++) {
      const level = LEVELS[(i * 2 + 1) % 7];
      const x = -2.55 + (i % 4) * 1.27;
      const y = -1.0 - Math.floor(i / 4) * 0.85;
      this.addBall(level.value, x, y, 0.44 + (i % 3) * 0.045, 0, 0);
    }
  }

  private addBall(levelValue: number, x: number, y: number, radius: number, vx: number, vy: number): SoftBody {
    const level = LEVELS.find((item) => item.value === levelValue) ?? LEVELS[0];
    const body = new SoftBody(
      {
        id: ++this.bodySequence,
        level,
        x,
        y,
        radius,
        nodeCount: this.tuning.nodes,
        vx,
        vy,
        seed: this.bodySequence * 7.77 + level.value * 0.11,
      },
      this.tuning,
    );
    body.popPhase = 1;
    body.spawnScale = 1;
    this.world.addBody(body);
    return body;
  }

  private togglePause(): void {
    this.paused = !this.paused;
    this.updatePauseUi();
  }

  private updatePauseUi(): void {
    this.pauseButton.textContent = this.paused ? '继续' : '暂停';
    this.pauseBadge.hidden = !this.paused;
    this.pauseButton.setAttribute('aria-pressed', String(this.paused));
  }

  private loop = (time: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (!this.lastTime) {
      this.lastTime = time;
      return;
    }
    const rawDt = Math.min(0.05, (time - this.lastTime) / 1000);
    this.lastTime = time;
    this.accumulator += rawDt;
    if (!this.paused && this.stressQueue.length > 0) this.updateStressQueue(rawDt);
    const step = this.tuning.fixedStep;
    let steps = 0;
    if (!this.paused) {
      while (this.accumulator >= step && steps < 4) {
        if (this.pointerDown) this.applyPointerSqueeze();
        this.applyAutoKnead(step);
        this.world.step(step);
        this.accumulator -= step;
        steps++;
      }
      if (steps === 0) this.accumulator = Math.min(this.accumulator, step * 0.9);
    } else {
      this.accumulator = 0;
    }

    this.frameCount++;
    this.fpsElapsed += rawDt;
    if (this.fpsElapsed >= 0.5) {
      this.fps = this.frameCount / this.fpsElapsed;
      this.frameCount = 0;
      this.fpsElapsed = 0;
      this.fpsEl.textContent = this.fps.toFixed(0);
    }

    const renderStart = performance.now();
    this.draw(time / 1000);
    this.renderMs = performance.now() - renderStart;

    this.statsTimer += rawDt;
    if (this.statsTimer > 0.18) {
      this.statsTimer = 0;
      this.updateStats();
    }

    if (this.benchRunning && this.benchStart > 0 && this.stressQueue.length === 0) {
      const elapsed = (performance.now() - this.benchStart) / 1000;
      if (elapsed > 0.2 && elapsed < 4.2) {
        this.benchSamples++;
        this.benchFpsSum += rawDt;
      }
      if (elapsed >= 4.2) {
        const measuredFps = this.benchFpsSum > 0 ? this.benchSamples / this.benchFpsSum : this.fps;
        const stats = this.world.stats;
        this.benchResult = {
          count: this.benchCount,
          fps: measuredFps,
          stepMs: stats.stepMs,
          detectMs: stats.detectMs,
          solveMs: stats.solveMs,
          renderMs: this.renderMs,
          areaPercent: Math.abs(stats.areaErrorAvg) * 100,
          penetration: stats.maxPenetration,
        };
        this.benchRunning = false;
        this.benchValueEl.textContent = `${measuredFps.toFixed(1)} FPS`;
        this.benchDetailEl.textContent = `${stats.stepMs.toFixed(2)} ms physics · ${(Math.abs(stats.areaErrorAvg) * 100).toFixed(2)}% area error · ${stats.maxPenetration.toFixed(3)} max penetration`;
      }
    }
  };

  private applyPointerSqueeze(): void {
    this.pressMarkers.push({ x: this.pointerX, y: this.pointerY, age: 0 });
    if (this.pressMarkers.length > 18) this.pressMarkers.shift();
    for (const body of this.world.bodies) {
      const dx = body.centerX - this.pointerX;
      const dy = body.centerY - this.pointerY;
      if (dx * dx + dy * dy > (body.radius + 0.95) ** 2) continue;
      body.applyLocalPress(this.pointerX, this.pointerY, 1.0, 2.8, true);
      body.wake();
    }
    for (let i = this.pressMarkers.length - 1; i >= 0; i--) {
      this.pressMarkers[i].age += 1 / 60;
      if (this.pressMarkers[i].age > 0.45) this.pressMarkers.splice(i, 1);
    }
  }

  private applyAutoKnead(dt: number): void {
    if (this.scenario !== 'knead' || this.world.bodies.length === 0) return;
    this.kneadTimer -= dt;
    if (this.kneadTimer > 0) return;
    this.kneadTimer = 1.35;
    const body = this.world.bodies[0];
    const angle = performance.now() * 0.0021;
    const px = body.centerX + Math.cos(angle) * body.radius * 0.7;
    const py = body.centerY + Math.sin(angle) * body.radius * 0.7;
    for (let k = 0; k < 6; k++) {
      body.applyLocalPress(px, py, 1.05, 6.5, true);
    }
    this.pressMarkers.push({ x: px, y: py, age: 0 });
    if (this.pressMarkers.length > 24) this.pressMarkers.shift();
  }

  private updateStats(): void {
    const stats = this.world.stats;
    const count = this.world.bodies.length;
    this.mStep.innerHTML = `${stats.stepMs.toFixed(2)} <small>ms</small>`;
    this.mDetect.innerHTML = `${stats.detectMs.toFixed(2)} <small>ms</small>`;
    this.mSolve.innerHTML = `${stats.solveMs.toFixed(2)} <small>ms</small>`;
    this.mRender.innerHTML = `${this.renderMs.toFixed(2)} <small>ms</small>`;
    this.mBodies.textContent = `${count} / ${count * this.tuning.nodes}`;
    this.mContacts.textContent = String(stats.contacts);
    const areaPercent = count ? Math.abs(stats.areaErrorAvg) * 100 : 0;
    this.mArea.innerHTML = `${areaPercent.toFixed(2)} <small>%</small>`;
    this.mPenetration.innerHTML = `${stats.maxPenetration.toFixed(3)} <small>u</small>`;
    this.areaBar.style.width = `${clamp(areaPercent * 35, 2, 100)}%`;
    if (areaPercent > 3.5) {
      this.labNote.textContent = '面积误差偏高：面积约束可能过弱或碰撞穿透过深。';
    } else if (stats.maxPenetration > 0.05) {
      this.labNote.textContent = '接触穿透偏高：增加子步或检查碰撞约束刚度。';
    } else {
      this.labNote.textContent = '面积误差应长期保持在较低水平；顶部数字单位为世界单位。';
    }
  }

  private draw(time: number): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Dark lab environment.
    const bg = ctx.createLinearGradient(0, 0, this.width, this.height);
    bg.addColorStop(0, '#211829');
    bg.addColorStop(0.52, '#19121f');
    bg.addColorStop(1, '#231a26');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);
    const glow = ctx.createRadialGradient(
      this.width * 0.48,
      this.height * 0.4,
      0,
      this.width * 0.48,
      this.height * 0.4,
      Math.max(this.width, this.height) * 0.7,
    );
    glow.addColorStop(0, 'rgba(127, 207, 255, 0.08)');
    glow.addColorStop(0.5, 'rgba(255, 132, 194, 0.04)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.setTransform(
      this.dpr * this.scale,
      0,
      0,
      this.dpr * this.scale,
      this.dpr * this.offsetX,
      this.dpr * this.offsetY,
    );
    this.drawLabEnvironment(ctx);
    const lite = this.world.bodies.length > 12;
    for (const body of this.world.bodies) {
      drawWaterBalloon(ctx, body, time, {
        showDebug: this.debug,
        showLabel: true,
        lite,
      });
    }
    this.drawPressMarkers(ctx);
  }

  private drawLabEnvironment(ctx: CanvasRenderingContext2D): void {
    const left = -3.25;
    const right = 3.25;
    const floor = 4.85;
    const top = -1.9;
    // Graph paper helps judge local deformation.
    ctx.strokeStyle = 'rgba(190, 214, 255, 0.05)';
    ctx.lineWidth = 0.008;
    for (let x = left; x <= right + 0.001; x += 0.35) {
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, floor);
      ctx.stroke();
    }
    for (let y = top; y <= floor + 0.001; y += 0.35) {
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
    }
    // Frosted glass inner tray.
    const tray = ctx.createLinearGradient(0, top, 0, floor);
    tray.addColorStop(0, 'rgba(228, 250, 255, 0.028)');
    tray.addColorStop(0.7, 'rgba(166, 218, 255, 0.055)');
    tray.addColorStop(1, 'rgba(255, 194, 225, 0.06)');
    ctx.fillStyle = tray;
    ctx.fillRect(left, top, right - left, floor - top);
    // Walls and floor: thin luminous rails.
    const rail = ctx.createLinearGradient(left, 0, right, 0);
    rail.addColorStop(0, 'rgba(160,240,255,0.12)');
    rail.addColorStop(0.5, 'rgba(255,247,255,0.5)');
    rail.addColorStop(1, 'rgba(255,166,217,0.13)');
    ctx.strokeStyle = rail;
    ctx.lineWidth = 0.025;
    ctx.beginPath();
    ctx.moveTo(left, floor);
    ctx.lineTo(left, top);
    ctx.moveTo(left, floor);
    ctx.lineTo(right, floor);
    ctx.lineTo(right, top);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 0.005;
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.moveTo(left + 0.12, floor - 0.2 - i * 0.03);
      ctx.lineTo(left + 0.3, floor - 0.2 - i * 0.03);
      ctx.stroke();
    }
    // Floating specks.
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    for (let i = 0; i < 16; i++) {
      const x = left + ((i * 1.618) % 1) * (right - left);
      const y = top + ((i * 2.41) % 1) * (floor - top);
      const r = 0.008 + (i % 3) * 0.003;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawPressMarkers(ctx: CanvasRenderingContext2D): void {
    if (this.pressMarkers.length === 0) return;
    for (const marker of this.pressMarkers) {
      const life = 1 - marker.age / 0.45;
      if (life <= 0) continue;
      ctx.strokeStyle = `rgba(255, 213, 151, ${life * 0.5})`;
      ctx.lineWidth = 0.012;
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 0.15 + marker.age * 0.6, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (this.pointerDown) {
      ctx.strokeStyle = 'rgba(255, 213, 151, 0.85)';
      ctx.lineWidth = 0.018;
      ctx.beginPath();
      ctx.arc(this.pointerX, this.pointerY, 0.24, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private exposeApi(): void {
    const lab = this;
    const api = {
      get stats() {
        return lab.world.stats;
      },
      get bodies() {
        return lab.world.bodies;
      },
      get scenario(): ScenarioName {
        return lab.scenario;
      },
      get benchmark(): typeof lab.benchResult {
        return lab.benchResult;
      },
      setScenario: (name: Exclude<ScenarioName, 'stress'>) => lab.setScenario(name),
      stress: (n: number) => lab.startStress(n),
      pause: () => lab.togglePause(),
      setDebug: (value: boolean) => {
        lab.debug = value;
        lab.debugButton.setAttribute('aria-pressed', String(value));
        lab.debugButton.textContent = value ? '隐藏节点' : '显示节点';
      },
      setTuning: (patch: Partial<SoftBodyTuning>) => {
        Object.assign(lab.tuning, patch);
        Object.assign(lab.world.tuning, patch);
      },
      get fps(): number {
        return lab.fps;
      },
      get renderMs(): number {
        return lab.renderMs;
      },
      get nodeCount(): number {
        return lab.tuning.nodes;
      },
      world: lab.world,
    };
    (window as unknown as { __SOFTLAB__: typeof api }).__SOFTLAB__ = api;
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
  }
}
