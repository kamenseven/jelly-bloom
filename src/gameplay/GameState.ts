export type GamePhase = 'boot' | 'menu' | 'playing' | 'paused' | 'gameover';

export type StateListener = (phase: GamePhase, previous: GamePhase) => void;

const ALLOWED: Record<GamePhase, GamePhase[]> = {
  boot: ['menu'],
  menu: ['playing'],
  playing: ['paused', 'gameover'],
  paused: ['playing', 'menu', 'gameover'],
  gameover: ['playing', 'menu'],
};

/**
 * A deliberately small state machine. Anything that affects progression
 * (input, scoring, merge loops, overlays) consults this single source of truth.
 */
export class GameState {
  private current: GamePhase = 'boot';
  private listeners = new Set<StateListener>();

  get phase(): GamePhase {
    return this.current;
  }

  get isPlaying(): boolean {
    return this.current === 'playing';
  }

  on(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  transition(next: GamePhase): boolean {
    if (next === this.current) return true;
    const allowed = ALLOWED[this.current];
    if (!allowed.includes(next)) {
      console.warn(`[JellyBloom] Illegal state transition: ${this.current} → ${next}`);
      return false;
    }
    const previous = this.current;
    this.current = next;
    for (const listener of this.listeners) listener(next, previous);
    return true;
  }

  /** Used when restarting a run from any screen. */
  force(next: GamePhase): void {
    const previous = this.current;
    this.current = next;
    for (const listener of this.listeners) listener(next, previous);
  }
}
