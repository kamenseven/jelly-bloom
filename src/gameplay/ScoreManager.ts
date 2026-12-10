import type { SaveStore } from '../core/SaveStore';
import { getLevel, GAME_CONFIG } from '../config/levels';

export interface MergeScore {
  points: number;
  chainMultiplier: number;
  newRecord: boolean;
  newLevelRecord: boolean;
  levelValue: number;
  levelName: string;
}

/**
 * Score & records. Scoring is intentionally readable:
 *   merge reward = new jelly value × 10 × cascade multiplier
 */
export class ScoreManager {
  score = 0;
  bestScore = 0;
  highestLevel = 2;
  bestLevel = 2;
  newRecordThisRun = false;
  newLevelRecordThisRun = false;
  private store: SaveStore;
  private dirty = false;
  private practice = false;
  private persistCooldown = 0;
  private readonly bestAtStart: number;

  constructor(store: SaveStore) {
    this.store = store;
    this.bestScore = store.progress.bestScore;
    this.bestLevel = store.progress.bestLevel;
    this.bestAtStart = this.bestScore;
  }

  reset(): void {
    this.score = 0;
    this.bestScore = Math.max(this.bestAtStart, this.store.progress.bestScore);
    this.highestLevel = 2;
    this.bestLevel = this.store.progress.bestLevel;
    this.newRecordThisRun = false;
    this.newLevelRecordThisRun = false;
    this.practice = false;
    this.dirty = false;
    this.persistCooldown = 0;
  }

  markPractice(): void {
    this.persist();
    this.practice = true;
    this.newRecordThisRun = false;
    this.newLevelRecordThisRun = false;
  }

  addMerge(newLevelValue: number, chain: number): MergeScore {
    const level = getLevel(newLevelValue);
    const multiplier = 1 + GAME_CONFIG.scoring.chainStep * Math.max(0, chain - 1);
    const points = Math.round(level.value * 10 * multiplier);
    this.score += points;
    const newRecord = !this.practice && this.score > this.bestScore;
    if (newRecord) {
      this.bestScore = this.score;
      this.newRecordThisRun = true;
    }
    const newLevelRecord = !this.practice && level.value > this.bestLevel;
    if (newLevelRecord) {
      this.bestLevel = level.value;
      this.newLevelRecordThisRun = true;
    }
    if (level.value > this.highestLevel) this.highestLevel = level.value;
    this.dirty = true;
    return {
      points,
      chainMultiplier: multiplier,
      newRecord,
      newLevelRecord,
      levelValue: level.value,
      levelName: level.name,
    };
  }

  update(dt: number): void {
    this.persistCooldown -= dt;
    if (this.dirty && this.persistCooldown <= 0) {
      this.persist();
    }
  }

  persist(force = false): void {
    if (this.practice || (!this.dirty && !force)) return;
    this.store.update({
      bestScore: Math.max(this.store.progress.bestScore, this.bestScore),
      bestLevel: Math.max(this.store.progress.bestLevel, this.bestLevel),
    });
    this.dirty = false;
    this.persistCooldown = 2.2;
  }

  get isNewRecord(): boolean {
    return this.newRecordThisRun;
  }
}
