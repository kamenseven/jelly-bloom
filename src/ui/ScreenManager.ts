import { LEVELS } from '../config/levels';
import type { JellyLevel } from '../config/levels';
import type { PlayerSettings } from '../core/SaveStore';
import { applyJellyStyle } from './HUD';

const numberFormatter = new Intl.NumberFormat('en-US');

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing screen element #${id}`);
  return el as T;
}

export interface ScreenCallbacks {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onHome: () => void;
  onToggleSound: () => void;
  onToggleHaptics: () => void;
}

export interface GameOverStats {
  score: number;
  best: number;
  bestLevel: number;
  merges: number;
  isNewRecord: boolean;
  cause: 'bumpers' | 'overflow';
}

/**
 * Owns the full-screen flows (start / pause / game over) and keeps the
 * audio + haptics switches in sync with the save file.
 */
export class ScreenManager {
  private callbacks: ScreenCallbacks;
  private startScreen = byId('screenStart');
  private pauseScreen = byId('screenPause');
  private gameoverScreen = byId('screenGameOver');
  private bootCover = byId('bootCover');
  private startButton = byId<HTMLButtonElement>('btnStart');
  private startButtonLabel = byId('startBtnLabel');
  private startBest = byId('startBest');
  private startBestLevel = byId('startBestLevel');
  private startLineup = byId('startLineup');
  private startSound = byId<HTMLButtonElement>('startSound');
  private startHaptics = byId<HTMLButtonElement>('startHaptics');
  private pauseScore = byId('pauseScore');
  private pauseBestLevel = byId('pauseBestLevel');
  private switchSound = byId<HTMLButtonElement>('switchSound');
  private switchHaptics = byId<HTMLButtonElement>('switchHaptics');
  private finalScore = byId('finalScore');
  private finalBest = byId('finalBest');
  private finalBestLevel = byId('finalBestLevel');
  private finalMerges = byId('finalMerges');
  private newRecordBadge = byId('newRecordBadge');
  private gameoverSub = byId('gameoverSub');
  private gameoverTitle = byId('gameoverTitle');
  private gameoverKicker = byId('gameoverKicker');
  private settings: PlayerSettings = { sound: true, haptics: true };
  private ready = false;
  private startBusy = false;

  constructor(callbacks: ScreenCallbacks) {
    this.callbacks = callbacks;
    this.populateLineup();

    this.startButton.addEventListener('click', () => {
      if (!this.ready || this.startBusy) return;
      this.setStartBusy(true);
      this.callbacks.onStart();
    });
    byId('btnResume').addEventListener('click', () => this.callbacks.onResume());
    byId('btnRestartPause').addEventListener('click', () => this.callbacks.onRestart());
    byId('btnHomePause').addEventListener('click', () => this.callbacks.onHome());
    byId('btnRestart').addEventListener('click', () => this.callbacks.onRestart());
    byId('btnHomeGameOver').addEventListener('click', () => this.callbacks.onHome());

    this.startSound.addEventListener('click', () => this.callbacks.onToggleSound());
    this.startHaptics.addEventListener('click', () => this.callbacks.onToggleHaptics());
    this.switchSound.addEventListener('click', () => this.callbacks.onToggleSound());
    this.switchHaptics.addEventListener('click', () => this.callbacks.onToggleHaptics());

    this.setStartReady(false);
  }

  private populateLineup(): void {
    const values = [2, 4, 8, 16, 32, 64, 128];
    for (const value of values) {
      const level = LEVELS.find((l) => l.value === value);
      if (!level) continue;
      const chip = document.createElement('span');
      chip.className = 'jelly-chip';
      const number = document.createElement('span');
      number.className = 'chip-number';
      applyJellyStyle(chip, number, level);
      chip.appendChild(number);
      this.startLineup.appendChild(chip);
    }
  }

  setStartReady(ready: boolean): void {
    this.ready = ready;
    this.startButton.disabled = !ready;
    if (ready && !this.startBusy) this.startButtonLabel.textContent = '开始游戏';
    else if (!ready) this.startButtonLabel.textContent = '正在给水球装满水…';
  }

  private setStartBusy(busy: boolean): void {
    this.startBusy = busy;
    this.startButton.disabled = busy || !this.ready;
    this.startButtonLabel.textContent = busy ? '正在灌满水球…' : '开始游戏';
  }

  resetStartButton(): void {
    this.setStartBusy(false);
  }

  syncSettings(settings: PlayerSettings): void {
    this.settings = { ...settings };
    this.renderSettings();
  }

  private renderSettings(): void {
    const { sound, haptics } = this.settings;
    this.startSound.classList.toggle('is-off', !sound);
    this.startSound.setAttribute('aria-pressed', String(sound));
    this.startHaptics.classList.toggle('is-off', !haptics);
    this.startHaptics.setAttribute('aria-pressed', String(haptics));
    const soundState = this.startSound.querySelector('.pill-state');
    const hapticsState = this.startHaptics.querySelector('.pill-state');
    if (soundState) soundState.textContent = sound ? '开' : '关';
    if (hapticsState) hapticsState.textContent = haptics ? '开' : '关';
    this.switchSound.setAttribute('aria-checked', String(sound));
    this.switchHaptics.setAttribute('aria-checked', String(haptics));
  }

  showStart(best: number, bestLevel: number): void {
    this.hideAll();
    this.setStartBusy(false);
    this.startBest.textContent = numberFormatter.format(best);
    this.startBestLevel.textContent = numberFormatter.format(bestLevel);
    this.open(this.startScreen);
    this.bootCover.hidden = true;
  }

  hideStart(): void {
    this.close(this.startScreen);
  }

  showPause(score: number, bestLevel: JellyLevel): void {
    this.pauseScore.textContent = numberFormatter.format(score);
    this.pauseBestLevel.textContent = numberFormatter.format(bestLevel.value);
    this.open(this.pauseScreen);
  }

  hidePause(): void {
    this.close(this.pauseScreen);
  }

  showGameOver(stats: GameOverStats): void {
    this.hidePause();
    this.finalScore.textContent = numberFormatter.format(stats.score);
    this.finalBest.textContent = numberFormatter.format(stats.best);
    this.finalBestLevel.textContent = numberFormatter.format(stats.bestLevel);
    this.finalMerges.textContent = numberFormatter.format(stats.merges);
    this.newRecordBadge.hidden = !stats.isNewRecord;
    const overflow = stats.cause === 'overflow';
    this.gameoverTitle.textContent = overflow ? '水球挤爆啦' : '侧壁失守啦';
    this.gameoverKicker.textContent = overflow ? 'THE JAR IS PACKED' : 'BOTH SIDES GAVE WAY';
    this.gameoverSub.textContent = stats.isNewRecord
      ? '漂亮！这是你新的最高分，水球们为你骄傲。'
      : overflow
        ? '水球把整个场地都占满了，这次真的装不下啦。'
        : '两侧半圆都被挤进壁里了，这次守得有点辛苦。';
    this.open(this.gameoverScreen);
  }

  hideGameOver(): void {
    this.close(this.gameoverScreen);
  }

  hideAll(): void {
    this.close(this.startScreen);
    this.close(this.pauseScreen);
    this.close(this.gameoverScreen);
  }

  private open(screen: HTMLElement): void {
    screen.classList.add('is-open');
    screen.setAttribute('aria-hidden', 'false');
  }

  private close(screen: HTMLElement): void {
    screen.classList.remove('is-open');
    screen.setAttribute('aria-hidden', 'true');
  }

  get startVisible(): boolean {
    return this.startScreen.classList.contains('is-open');
  }

  get pauseVisible(): boolean {
    return this.pauseScreen.classList.contains('is-open');
  }

  get gameOverVisible(): boolean {
    return this.gameoverScreen.classList.contains('is-open');
  }
}
