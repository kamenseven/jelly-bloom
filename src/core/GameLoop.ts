export interface GameLoopCallbacks {
  onFixedStep: (fixedDt: number, now: number) => void;
  onFrame: (dt: number, elapsed: number, alpha: number) => void;
}

/**
 * requestAnimationFrame driver with a deterministic fixed-step physics clock.
 * Rendering is decoupled and receives the leftover alpha for interpolation.
 */
export class GameLoop {
  private raf = 0;
  private last = 0;
  private accumulator = 0;
  private elapsed = 0;
  private running = false;
  private readonly fixedStep: number;
  private readonly maxSubSteps: number;
  private readonly callbacks: GameLoopCallbacks;
  private frameCount = 0;
  private frameTimeAccumulator = 0;
  private averageFrameMs = 16.7;

  constructor(
    fixedStep: number,
    maxSubSteps: number,
    callbacks: GameLoopCallbacks,
  ) {
    this.fixedStep = fixedStep;
    this.maxSubSteps = maxSubSteps;
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = 0;
    this.accumulator = 0;
    this.raf = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.last = 0;
    this.accumulator = 0;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get averageFrameMsValue(): number {
    return this.averageFrameMs;
  }

  get frames(): number {
    return this.frameCount;
  }

  private tick = (time: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.tick);

    if (!this.last) {
      this.last = time;
      return;
    }
    let rawDelta = (time - this.last) / 1000;
    this.last = time;
    rawDelta = Math.min(rawDelta, 0.08);
    this.elapsed += rawDelta;
    this.frameCount++;

    this.accumulator += rawDelta;
    let subSteps = 0;
    while (this.accumulator >= this.fixedStep && subSteps < this.maxSubSteps) {
      this.callbacks.onFixedStep(this.fixedStep, this.elapsed);
      this.accumulator -= this.fixedStep;
      subSteps++;
    }
    if (subSteps === this.maxSubSteps && this.accumulator > this.fixedStep) {
      this.accumulator = 0;
    }

    this.callbacks.onFrame(rawDelta, this.elapsed, this.accumulator / this.fixedStep);

    this.frameTimeAccumulator += rawDelta * 1000;
    if (this.frameTimeAccumulator > 1000) {
      this.averageFrameMs = this.frameTimeAccumulator / Math.max(1, this.frameCount);
      this.frameTimeAccumulator = 0;
      this.frameCount = 0;
    }
  };
}
