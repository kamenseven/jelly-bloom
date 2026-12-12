/**
 * JELLY BLOOM — game & visual configuration.
 * All artwork is generated procedurally at runtime; no third-party game assets are used.
 */

export interface JellyLevel {
  value: number;
  /** Human readable flavour name, used in toasts and records. */
  name: string;
  /** Main candy colour. */
  color: string;
  /** Deeper shade used for the 3D number outline and UI shadows. */
  deep: string;
  /** Pale shade used for highlights, foam and particles. */
  pale: string;
  /** Emission accent for rim light and effects. */
  glow: string;
  radius: number;
  mass: number;
  /** 0-1 iridescent rim boost. */
  rainbow: number;
  special?: 'rainbow' | 'pearl' | 'cosmic';
}

const BASE_LEVELS: Omit<JellyLevel, 'value'>[] = [
  {
    name: '樱花露',
    color: '#f6a8c9',
    deep: '#a53f72',
    pale: '#ffe1ee',
    glow: '#ff8fbe',
    radius: 0.32,
    mass: 0.92,
    rainbow: 0.06,
  },
  {
    name: '海盐汽水',
    color: '#91d4ff',
    deep: '#2f6e98',
    pale: '#d9f4ff',
    glow: '#65c8ff',
    radius: 0.355,
    mass: 1.06,
    rainbow: 0.08,
  },
  {
    name: '薄荷微风',
    color: '#9aefca',
    deep: '#2a7d62',
    pale: '#ddfff2',
    glow: '#6dffd2',
    radius: 0.39,
    mass: 1.24,
    rainbow: 0.1,
  },
  {
    name: '柠檬雪酪',
    color: '#ffe386',
    deep: '#906e13',
    pale: '#fff7d1',
    glow: '#ffdd55',
    radius: 0.43,
    mass: 1.44,
    rainbow: 0.08,
  },
  {
    name: '蜜橘晚霞',
    color: '#ffb26f',
    deep: '#954616',
    pale: '#ffe2c6',
    glow: '#ff9a45',
    radius: 0.475,
    mass: 1.68,
    rainbow: 0.1,
  },
  {
    name: '樱桃气泡',
    color: '#ff7a91',
    deep: '#99243c',
    pale: '#ffd0da',
    glow: '#ff5f80',
    radius: 0.52,
    mass: 1.96,
    rainbow: 0.12,
  },
  {
    name: '紫罗兰星尘',
    color: '#9d4dff',
    deep: '#4a168f',
    pale: '#ecd9ff',
    glow: '#c28cff',
    radius: 0.58,
    mass: 2.32,
    rainbow: 0.22,
  },
  {
    name: '冰川蓝莓',
    color: '#72dfea',
    deep: '#166b78',
    pale: '#d5fbff',
    glow: '#48f3ff',
    radius: 0.64,
    mass: 2.78,
    rainbow: 0.26,
  },
  {
    name: '彩虹糖心',
    color: '#ff5fc8',
    deep: '#8e2368',
    pale: '#ffd8ef',
    glow: '#ff9de7',
    radius: 0.71,
    mass: 3.32,
    rainbow: 0.9,
    special: 'rainbow',
  },
  {
    name: '人鱼珍珠',
    color: '#4f6bff',
    deep: '#1f319e',
    pale: '#dbe3ff',
    glow: '#8ba0ff',
    radius: 0.79,
    mass: 4.02,
    rainbow: 1,
    special: 'pearl',
  },
  {
    name: '极光星核',
    color: '#b7ff33',
    deep: '#497a0d',
    pale: '#eaffba',
    glow: '#d3ff6a',
    radius: 0.88,
    mass: 4.8,
    rainbow: 1,
    special: 'cosmic',
  },
];

const LEVEL_AREA_GROWTH = 1.4;
const LEVEL_RADIUS_GROWTH = Math.sqrt(LEVEL_AREA_GROWTH);
export function radiusForLevelIndex(index: number): number {
  return 0.30 * Math.sqrt(0.8) * LEVEL_RADIUS_GROWTH ** index;
}

function vivid(hex: string, factor: number): string {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  const gray = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const mix = (channel: number) =>
    Math.max(0, Math.min(255, Math.round(gray + (channel - gray) * factor)));
  return `#${[mix(r), mix(g), mix(b)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}
export const LEVELS: JellyLevel[] = BASE_LEVELS.map((level, index) => ({
  ...level,
  color: vivid(level.color, 1.65),
  deep: vivid(level.deep, 1.2),
  pale: vivid(level.pale, 1.04),
  glow: vivid(level.glow, 1.4),
  // 2D area grows by exactly 1.4× per tier; radius grows by √1.4.
  // Levels above this table are generated lazily, so the chain has no cap.
  radius: radiusForLevelIndex(index),
  value: 2 ** (index + 1),
}));

export const LEVEL_MAP = new Map<number, JellyLevel>(LEVELS.map((l) => [l.value, l]));

export function getLevel(value: number): JellyLevel {
  const cached = LEVEL_MAP.get(value);
  if (cached) return cached;
  const normalized = Math.max(2, Math.round(value));
  const index = Math.round(Math.log2(normalized)) - 1;
  if (2 ** (index + 1) !== normalized) {
    // Only powers of two exist in the chain. Snap malformed values to the
    // nearest lower tier rather than silently returning the old 2048 cap.
    const safeIndex = Math.max(0, Math.floor(Math.log2(normalized)) - 1);
    return getLevel(2 ** (safeIndex + 1));
  }
  const palette = LEVELS[index % LEVELS.length];
  const level: JellyLevel = {
    ...palette,
    value: normalized,
    name: index < BASE_LEVELS.length ? palette.name : `${palette.name} ${normalized}`,
    radius: radiusForLevelIndex(index),
  };
  LEVEL_MAP.set(normalized, level);
  return level;
}

/** Scoring values shared by the 2D game. World tuning lives in softbody/. */
export const GAME_CONFIG = {
  scoring: {
    chainWindowMs: 1100,
    chainStep: 0.25,
  },
} as const;

export const JELLY_NAME_BY_VALUE = new Map(LEVELS.map((l) => [l.value, l.name]));
