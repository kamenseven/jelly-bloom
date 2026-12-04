import type { JellyLevel } from '../config/levels';
import { LEVELS } from '../config/levels';
import { rgba } from '../utils/colors';

export interface HudCallbacks {
  onPause: () => void;
  onToggleSound: () => void;
  onShake: () => void;
  onSwap: () => void;
}

const numberFormatter = new Intl.NumberFormat('en-US');

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing HUD element #${id}`);
  return el as T;
}

export function applyJellyStyle(
  chip: HTMLElement,
  numberEl: HTMLElement,
  level: JellyLevel,
): void {
  chip.style.setProperty('--j-main', level.color);
  chip.style.setProperty('--j-pale', level.pale);
  chip.style.setProperty('--j-deep', level.deep);
  chip.style.setProperty('--j-glow', level.glow);
  chip.classList.toggle('is-rainbow', level.special === 'rainbow');
  chip.classList.toggle('is-pearl', level.special === 'pearl');
  chip.classList.toggle('is-cosmic', level.special === 'cosmic');
  const text = String(level.value);
  numberEl.textContent = text;
  chip.dataset.digits = String(text.length);
  chip.title = `${text} · ${level.name}`;
}

export class HUD {
  private callbacks: HudCallbacks;
  private scoreEl = byId('score');
  private bestEl = byId('best');
  private bestLevelEl = byId('bestLevel');
  private traditionalEl = byId('traditionalScore');
  private bestJellyDot = byId('bestJellyDot');
  private currentChip = byId('currentJelly');
  private currentValue = byId('currentValue');
  private nextChip = byId('nextJelly');
  private nextValue = byId('nextValue');
  private currentQueue = this.currentChip.parentElement as HTMLElement;
  private nextQueue = this.nextChip.parentElement as HTMLElement;
  private shakeBtn = byId<HTMLButtonElement>('toolShake');
  private swapBtn = byId<HTMLButtonElement>('toolSwap');
  private shakeCount = byId('shakeCount');
  private swapCount = byId('swapCount');
  private soundBtn = byId<HTMLButtonElement>('btn-sound');
  private pauseBtn = byId<HTMLButtonElement>('btn-pause');
  private scorebar = document.querySelector('.scorebar') as HTMLElement;
  private stageHint = byId('stageHint');
  private combo = byId('comboBanner');
  private comboValue = byId('comboValue');
  private toast = byId('stageToast');
  private bumperPanel = byId('bumperPanel');
  private bumperFillLeft = byId('bumperFillLeft');
  private bumperFillRight = byId('bumperFillRight');
  private floating = byId('floatingScores');
  private levelUpRibbon = byId('levelUpRibbon');
  private newJellyLevel = byId('newJellyLevel');
  private dockCaption = byId('dockCaption');
  private scoreTarget = 0;
  private scoreDisplayed = 0;
  private bestDisplayed = 0;
  private bestTarget = 0;
  private comboTimer = 0;
  private toastTimer = 0;
  private levelUpTimer = 0;
  private bumpTimer = 0;
  private lastSoundState = true;
  private currentMaxLevel = LEVELS[0];
  private interactionEnabled = false;
  private shakeRemaining = 3;
  private swapRemaining = 3;

  constructor(callbacks: HudCallbacks) {
    this.callbacks = callbacks;

    this.pauseBtn.addEventListener('click', () => {
      if (this.pauseBtn.disabled) return;
      this.callbacks.onPause();
    });
    this.soundBtn.addEventListener('click', () => this.callbacks.onToggleSound());
    this.shakeBtn.addEventListener('click', () => {
      if (this.shakeBtn.disabled) return;
      this.callbacks.onShake();
    });
    this.swapBtn.addEventListener('click', () => {
      if (this.swapBtn.disabled) return;
      this.callbacks.onSwap();
    });

    this.setMaxLevel(LEVELS[0]);
    this.setInteractionEnabled(false);
    this.setQueue(LEVELS[0], LEVELS[1], false);
    this.setToolCharges(3, 3);
    this.renderScore(true);
    this.renderBestScore(true);
  }

  resetTransient(): void {
    if (this.comboTimer) window.clearTimeout(this.comboTimer);
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    if (this.levelUpTimer) window.clearTimeout(this.levelUpTimer);
    this.comboTimer = 0;
    this.toastTimer = 0;
    this.levelUpTimer = 0;
    this.combo.classList.remove('is-visible', 'is-hot');
    this.toast.classList.remove('is-visible');
    this.levelUpRibbon.classList.remove('is-visible');
    this.floating.replaceChildren();
    this.bumpTimer = 0;
    this.scorebar.classList.remove('is-bumping');
  }

  update(dt: number): void {
    if (this.scoreDisplayed !== this.scoreTarget) {
      const delta = this.scoreTarget - this.scoreDisplayed;
      const speed = Math.max(1, Math.abs(delta) * Math.min(1, dt * 12));
      this.scoreDisplayed += Math.sign(delta) * Math.min(Math.abs(delta), speed);
      if (Math.abs(this.scoreTarget - this.scoreDisplayed) < 0.5) this.scoreDisplayed = this.scoreTarget;
      this.renderScore();
    }
    this.bumpTimer -= dt;
    if (this.bumpTimer <= 0) this.scorebar.classList.remove('is-bumping');
  }

  private format(value: number): string {
    return numberFormatter.format(Math.round(value));
  }

  private renderScore(force = false): void {
    if (force) this.scoreDisplayed = this.scoreTarget;
    const text = this.format(this.scoreDisplayed);
    this.scoreEl.textContent = text;
    this.scoreEl.classList.toggle('is-wide', text.length > 6);
  }

  private renderBestScore(force = false): void {
    if (force) this.bestDisplayed = this.bestTarget;
    const text = this.format(this.bestDisplayed);
    this.bestEl.textContent = text;
    this.bestEl.classList.toggle('is-wide', text.length > 6);
  }

  setScore(score: number, best: number, animate = true): void {
    const previousTarget = this.scoreTarget;
    this.scoreTarget = score;
    this.bestTarget = Math.max(this.bestTarget, best);
    if (!animate) {
      this.scoreDisplayed = score;
      this.bestDisplayed = this.bestTarget;
    }
    this.bestDisplayed = Math.max(this.bestDisplayed, this.bestTarget);
    this.renderScore();
    this.renderBestScore();
    if (animate && score > previousTarget) {
      this.scorebar.classList.remove('is-bumping');
      void this.scorebar.offsetWidth;
      this.scorebar.classList.add('is-bumping');
      this.bumpTimer = 0.36;
    }
  }

  setBest(best: number): void {
    this.bestTarget = Math.max(this.bestTarget, best);
    this.bestDisplayed = Math.max(this.bestDisplayed, this.bestTarget);
    this.renderBestScore();
  }

  resetScore(): void {
    this.scoreTarget = 0;
    this.scoreDisplayed = 0;
    this.renderScore(true);
    this.setTraditional(0);
  }
  setTraditional(value: number): void {
    const text = this.format(value);
    this.traditionalEl.textContent = text;
    this.traditionalEl.classList.toggle('is-wide', text.length > 5);
  }

  setBestBaseline(best: number): void {
    this.bestTarget = best;
    this.bestDisplayed = best;
    this.renderBestScore(true);
  }

  setMaxLevel(level: JellyLevel): void {
    this.currentMaxLevel = level;
    this.bestLevelEl.textContent = numberFormatter.format(level.value);
    this.bestLevelEl.title = level.name;
    this.bestJellyDot.style.background = [
      'radial-gradient(circle at 33% 26%, rgba(255,255,255,.98) 0 7%, transparent 8%)',
      `radial-gradient(circle at 34% 28%, ${level.pale} 9%, ${level.color} 54%, ${level.deep} 100%)`,
    ].join(',');
    this.bestJellyDot.style.boxShadow = [
      `inset -2px -2px 4px ${rgba(level.deep, 0.38)}`,
      'inset 2px 2px 3px rgba(255,255,255,.65)',
      `0 2px 5px ${rgba(level.deep, 0.22)}`,
    ].join(',');
  }

  setQueue(current: JellyLevel, next: JellyLevel, animate = true): void {
    applyJellyStyle(this.currentChip, this.currentValue, current);
    applyJellyStyle(this.nextChip, this.nextValue, next);
    if (animate) {
      this.currentQueue.classList.remove('is-swapping');
      this.nextQueue.classList.remove('is-swapping');
      void this.currentQueue.offsetWidth;
      this.currentQueue.classList.add('is-swapping');
      this.nextQueue.classList.add('is-swapping');
      window.setTimeout(() => {
        this.currentQueue.classList.remove('is-swapping');
        this.nextQueue.classList.remove('is-swapping');
      }, 480);
    }
  }

  setToolCharges(shake: number, swap: number): void {
    this.shakeRemaining = shake;
    this.swapRemaining = swap;
    this.shakeCount.textContent = String(shake);
    this.swapCount.textContent = String(swap);
    this.shakeBtn.classList.toggle('is-depleted', shake <= 0);
    this.swapBtn.classList.toggle('is-depleted', swap <= 0);
    this.shakeBtn.setAttribute('aria-label', `轻摇果冻，剩余 ${shake} 次`);
    this.swapBtn.setAttribute('aria-label', `交换当前与下一个果冻，剩余 ${swap} 次`);
    this.refreshToolDisabled();
  }

  private refreshToolDisabled(): void {
    this.shakeBtn.disabled = !this.interactionEnabled || this.shakeRemaining <= 0;
    this.swapBtn.disabled = !this.interactionEnabled || this.swapRemaining <= 0;
  }

  setInteractionEnabled(enabled: boolean): void {
    this.interactionEnabled = enabled;
    this.pauseBtn.disabled = !enabled;
    this.refreshToolDisabled();
    this.currentQueue.classList.toggle('is-idle', !enabled);
    this.nextQueue.classList.toggle('is-idle', !enabled);
  }

  setSound(enabled: boolean): void {
    this.lastSoundState = enabled;
    this.soundBtn.classList.toggle('is-off', !enabled);
    this.soundBtn.setAttribute('aria-pressed', String(enabled));
    this.soundBtn.setAttribute('aria-label', enabled ? '关闭音效' : '开启音效');
  }

  get soundOn(): boolean {
    return this.lastSoundState;
  }

  setHintVisible(visible: boolean): void {
    this.stageHint.classList.toggle('is-visible', visible);
  }

  setCaption(text: string): void {
    if (this.dockCaption.textContent === text) return;
    this.dockCaption.textContent = text;
  }

  showCombo(chain: number): void {
    if (chain < 2) return;
    this.comboValue.textContent = `×${chain}`;
    this.combo.classList.toggle('is-hot', chain >= 4);
    this.combo.classList.remove('is-visible');
    void this.combo.offsetWidth;
    this.combo.classList.add('is-visible');
    if (this.comboTimer) window.clearTimeout(this.comboTimer);
    this.comboTimer = window.setTimeout(() => {
      this.combo.classList.remove('is-visible');
    }, 1180);
  }

  showToast(text: string, duration = 2300): void {
    this.toast.textContent = text;
    this.toast.classList.add('is-visible');
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toast.classList.remove('is-visible');
    }, duration);
  }

  showLevelUp(level: JellyLevel): void {
    this.newJellyLevel.textContent = numberFormatter.format(level.value);
    this.levelUpRibbon.classList.remove('is-visible');
    void this.levelUpRibbon.offsetWidth;
    this.levelUpRibbon.classList.add('is-visible');
    if (this.levelUpTimer) window.clearTimeout(this.levelUpTimer);
    this.levelUpTimer = window.setTimeout(() => {
      this.levelUpRibbon.classList.remove('is-visible');
    }, 1750);
  }

  showFloatingScore(
    x: number,
    y: number,
    points: number,
    level: JellyLevel,
    chain: number,
  ): void {
    // The external feed is a single readout; replacing avoids unreadable
    // overlap when a quick chain produces several merge rewards at once.
    this.floating.replaceChildren();
    const el = document.createElement('div');
    el.className = 'float-score';
    el.style.left = '50%';
    el.style.top = '54%';
    void x;
    void y;
    el.style.setProperty('--fs-deep', level.deep);
    el.textContent = `+${this.format(points)}`;
    if (chain >= 2) {
      const chainEl = document.createElement('span');
      chainEl.className = 'fs-chain';
      chainEl.textContent = `×${chain}`;
      el.appendChild(chainEl);
    }
    this.floating.appendChild(el);
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }

  setDanger(left: number, right = 0): void {
    const l = Math.max(0, Math.min(1, left));
    const r = Math.max(0, Math.min(1, right));
    const clamped = Math.max(l, r);
    this.bumperFillLeft.style.width = `${l * 100}%`;
    this.bumperFillRight.style.width = `${r * 100}%`;
    this.bumperPanel.classList.toggle('is-critical', clamped > 0.72);
    if (clamped > 0.55) {
      this.dockCaption.textContent = '两侧挡板快被挤进去了，别再撞它们！';
    } else if (clamped > 0.22) {
      this.dockCaption.textContent = '半圆挡板正在被挤入侧壁';
    } else if (clamped <= 0.03 && this.interactionEnabled) {
      this.dockCaption.textContent = '选一颗水球，拖动瞄准，松手发射';
    }
  }

  pulseDanger(): void {
    this.bumperPanel.classList.remove('is-pulsing');
    void this.bumperPanel.offsetWidth;
    this.bumperPanel.classList.add('is-pulsing');
  }

  get maxLevel(): JellyLevel {
    return this.currentMaxLevel;
  }

  get charges(): { shake: number; swap: number } {
    return { shake: this.shakeRemaining, swap: this.swapRemaining };
  }
}
