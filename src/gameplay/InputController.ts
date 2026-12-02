import { Vector3 } from 'three';
import type { PerspectiveCamera } from 'three';

export interface InputHooks {
  canInteract: () => boolean;
  getAimLimit: () => number;
  onAim: (x: number, active: boolean) => void;
  onDrop: (x: number) => void;
  onPauseRequest: () => void;
  onFirstInteraction: () => void;
}

/**
 * Pointer-first controls. A single finger (or mouse) aims the candy ghost,
 * releasing on the jar drops it. Keyboard arrows + space mirror the same
 * interaction for desktop players.
 */
export class InputController {
  private stage: HTMLElement;
  private camera: PerspectiveCamera;
  private hooks: InputHooks;
  private pointerId: number | null = null;
  private aiming = false;
  private lastX = 0;
  private currentX = 0;
  private interacted = false;
  private keyboardAimUntil = 0;
  private readonly unprojected = new Vector3();
  private readonly rayDir = new Vector3();
  private disposed = false;
  private readonly onPointerDown: (event: PointerEvent) => void;
  private readonly onPointerMove: (event: PointerEvent) => void;
  private readonly onPointerUp: (event: PointerEvent) => void;
  private readonly onPointerCancel: (event: PointerEvent) => void;
  private readonly onKeyDown: (event: KeyboardEvent) => void;
  private readonly onMouseMove: (event: PointerEvent) => void;
  private readonly onContextMenu: (event: Event) => void;
  private readonly onGestureStart: (event: Event) => void;
  private readonly onBlur: () => void;

  constructor(stage: HTMLElement, camera: PerspectiveCamera, hooks: InputHooks) {
    this.stage = stage;
    this.camera = camera;
    this.hooks = hooks;

    this.onPointerDown = (event) => this.handlePointerDown(event);
    this.onPointerMove = (event) => this.handlePointerMove(event);
    this.onPointerUp = (event) => this.handlePointerUp(event, true);
    this.onPointerCancel = (event) => this.handlePointerUp(event, false);
    this.onKeyDown = (event) => this.handleKeyDown(event);
    this.onMouseMove = (event) => this.handleMouseMove(event);
    this.onContextMenu = (event) => event.preventDefault();
    this.onGestureStart = (event) => event.preventDefault();
    this.onBlur = () => this.cancelAim();

    stage.addEventListener('pointerdown', this.onPointerDown);
    stage.addEventListener('pointermove', this.onPointerMove);
    stage.addEventListener('pointerup', this.onPointerUp);
    stage.addEventListener('pointercancel', this.onPointerCancel);
    stage.addEventListener('pointerleave', this.handlePointerLeave);
    stage.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('pointermove', this.onMouseMove, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('gesturestart', this.onGestureStart, { passive: false });
  }

  private canInteract(): boolean {
    return !this.disposed && this.hooks.canInteract();
  }

  private screenXToWorld(clientX: number): number {
    const rect = this.stage.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.unprojected.set(ndcX, 0.2, 0.5).unproject(this.camera);
    this.rayDir.copy(this.unprojected).sub(this.camera.position).normalize();
    let x = 0;
    if (Math.abs(this.rayDir.z) > 0.0001) {
      const t = -this.camera.position.z / this.rayDir.z;
      x = this.camera.position.x + this.rayDir.x * t;
    }
    const limit = this.hooks.getAimLimit();
    return Math.max(-limit, Math.min(limit, x));
  }

  private emitAim(x: number, active: boolean): void {
    this.currentX = x;
    this.lastX = x;
    this.hooks.onAim(x, active);
  }

  private handlePointerDown(event: PointerEvent): void {
    if (!this.canInteract()) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (this.pointerId !== null) return;
    if (!this.interacted) {
      this.interacted = true;
      this.hooks.onFirstInteraction();
    }
    this.pointerId = event.pointerId;
    this.aiming = true;
    const x = this.screenXToWorld(event.clientX);
    this.emitAim(x, true);
    try {
      this.stage.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort (older WebKit).
    }
    event.preventDefault();
  }

  private handlePointerMove(event: PointerEvent): void {
    if (event.pointerId !== this.pointerId || !this.aiming) return;
    if (!this.canInteract()) {
      this.cancelAim();
      return;
    }
    const x = this.screenXToWorld(event.clientX);
    this.emitAim(x, true);
    event.preventDefault();
  }

  private handlePointerUp(event: PointerEvent, commit: boolean): void {
    if (event.pointerId !== this.pointerId) return;
    const wasAiming = this.aiming;
    this.pointerId = null;
    this.aiming = false;
    try {
      this.stage.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore.
    }
    if (wasAiming && commit && this.canInteract()) {
      const x = this.screenXToWorld(event.clientX);
      this.emitAim(x, false);
      this.hooks.onDrop(x);
    } else {
      this.hooks.onAim(this.currentX, false);
    }
    event.preventDefault();
  }

  private handlePointerLeave = (event: PointerEvent): void => {
    // Pointer capture keeps touch drags alive, but a mouse leaving the stage
    // should not drop without a click.
    if (event.pointerType === 'mouse' && !this.aiming) {
      // Keep the last aim visible; no action needed.
    }
  };

  private handleMouseMove(event: PointerEvent): void {
    if (event.pointerType !== 'mouse' || this.aiming || this.pointerId !== null) return;
    if (!this.canInteract()) return;
    const stageRect = this.stage.getBoundingClientRect();
    if (
      event.clientX < stageRect.left ||
      event.clientX > stageRect.right ||
      event.clientY < stageRect.top ||
      event.clientY > stageRect.bottom
    ) {
      return;
    }
    const now = performance.now();
    if (now < this.keyboardAimUntil) return;
    const x = this.screenXToWorld(event.clientX);
    this.emitAim(x, false);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    if (event.code === 'KeyP' || event.code === 'Escape') {
      if (this.canInteract()) {
        event.preventDefault();
        this.hooks.onPauseRequest();
      }
      return;
    }
    if (!this.canInteract()) return;
    if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
      event.preventDefault();
      const direction = event.code === 'ArrowLeft' ? -1 : 1;
      const limit = this.hooks.getAimLimit();
      const next = Math.max(-limit, Math.min(limit, this.lastX + direction * 0.22));
      this.keyboardAimUntil = performance.now() + 1800;
      this.emitAim(next, true);
      window.setTimeout(() => {
        if (performance.now() >= this.keyboardAimUntil - 5) {
          this.hooks.onAim(this.currentX, false);
        }
      }, 1800);
      return;
    }
    if (event.code === 'Space' || event.code === 'Enter') {
      if ((event.target as HTMLElement | null)?.closest('button')) return;
      event.preventDefault();
      this.keyboardAimUntil = performance.now() + 80;
      this.hooks.onDrop(this.lastX);
    }
  }

  setAim(x: number): void {
    this.lastX = x;
    this.currentX = x;
    this.hooks.onAim(x, this.aiming);
  }

  cancelAim(): void {
    if (this.pointerId !== null) {
      try {
        this.stage.releasePointerCapture(this.pointerId);
      } catch {
        // Ignore.
      }
    }
    this.pointerId = null;
    this.aiming = false;
    this.hooks.onAim(this.currentX, false);
  }

  get isAiming(): boolean {
    return this.aiming;
  }

  dispose(): void {
    this.disposed = true;
    this.stage.removeEventListener('pointerdown', this.onPointerDown);
    this.stage.removeEventListener('pointermove', this.onPointerMove);
    this.stage.removeEventListener('pointerup', this.onPointerUp);
    this.stage.removeEventListener('pointercancel', this.onPointerCancel);
    this.stage.removeEventListener('pointerleave', this.handlePointerLeave);
    this.stage.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('pointermove', this.onMouseMove);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('gesturestart', this.onGestureStart);
  }
}
