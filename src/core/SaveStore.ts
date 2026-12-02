export interface PlayerSettings {
  sound: boolean;
  haptics: boolean;
}

export interface SavedProgress {
  bestScore: number;
  bestLevel: number;
  settings: PlayerSettings;
}

const KEY = 'jelly-bloom-progress-v1';

const DEFAULTS: SavedProgress = {
  bestScore: 0,
  bestLevel: 2,
  settings: {
    sound: true,
    haptics: true,
  },
};

export class SaveStore {
  private data: SavedProgress;

  constructor() {
    this.data = this.load();
  }

  get progress(): SavedProgress {
    return this.data;
  }

  get settings(): PlayerSettings {
    return this.data.settings;
  }

  update(patch: Partial<Omit<SavedProgress, 'settings'>> & { settings?: Partial<PlayerSettings> }): void {
    this.data = {
      ...this.data,
      ...patch,
      settings: {
        ...this.data.settings,
        ...(patch.settings ?? {}),
      },
    };
    this.persist();
  }

  private load(): SavedProgress {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return structuredClone(DEFAULTS);
      const parsed = JSON.parse(raw) as Partial<SavedProgress>;
      return {
        bestScore: Number.isFinite(parsed.bestScore) ? Math.max(0, Number(parsed.bestScore)) : 0,
        bestLevel: Number.isFinite(parsed.bestLevel) ? Math.max(2, Number(parsed.bestLevel)) : 2,
        settings: {
          sound: parsed.settings?.sound !== false,
          haptics: parsed.settings?.haptics !== false,
        },
      };
    } catch {
      return structuredClone(DEFAULTS);
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // Private mode / quota — progress simply remains for this session.
    }
  }
}
