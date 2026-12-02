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
    color: '#bca4ff',
    deep: '#583d99',
    pale: '#eae2ff',
    glow: '#a888ff',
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
    color: '#ffffff',
    deep: '#6a477b',
    pale: '#ffffff',
    glow: '#ffb7e9',
    radius: 0.71,
    mass: 3.32,
    rainbow: 0.9,
    special: 'rainbow',
  },
  {
    name: '人鱼珍珠',
    color: '#fff4e9',
    deep: '#8c6d60',
    pale: '#ffffff',
    glow: '#b7f5ff',
    radius: 0.79,
    mass: 4.02,
    rainbow: 1,
    special: 'pearl',
  },
  {
    name: '极光星核',
    color: '#fff0ff',
    deep: '#75516f',
    pale: '#ffffff',
    glow: '#ffd7a1',
    radius: 0.88,
    mass: 4.8,
    rainbow: 1,
    special: 'cosmic',
  },
];

export const LEVELS: JellyLevel[] = BASE_LEVELS.map((level, index) => ({
  ...level,
  value: 2 ** (index + 1),
}));

export const LEVEL_MAP = new Map<number, JellyLevel>(LEVELS.map((l) => [l.value, l]));

export const MAX_LEVEL = LEVELS[LEVELS.length - 1].value;

export function getLevel(value: number): JellyLevel {
  const level = LEVEL_MAP.get(value);
  if (!level) {
    return LEVELS[LEVELS.length - 1];
  }
  return level;
}

// A slightly downward "peek into a glass terrarium" angle.
const CAMERA_PITCH = 0.43;

export const GAME_CONFIG = {
  container: {
    innerWidth: 4.9,
    innerHeight: 5.2,
    innerDepth: 2.15,
    bottomY: 0.25,
    rimY: 5.45,
    dangerY: 2.6,
    outerPadding: 0.16,
    cornerRadius: 0.62,
  },
  physics: {
    gravity: -19.5,
    fixedStep: 1 / 60,
    maxSubSteps: 4,
    solverIterations: 8,
    maxBalls: 36,
  },
  camera: {
    fov: 36,
    pitch: CAMERA_PITCH,
    targetY: 2.9,
    contentHalfWidth: 2.95,
    contentTop: 7.0,
    contentBottom: -0.55,
    minDistance: 10.5,
    maxDistance: 24,
  },
  spawn: {
    y: 6.2,
    initialVy: -1.2,
    cooldownMs: 430,
    dropCoyoteMs: 90,
    maxAimTilt: 0.1,
  },
  danger: {
    graceSeconds: 0.9,
    buildSeconds: 1.8,
    recoverSeconds: 1.6,
    warningTop: 2.15,
  },
  scoring: {
    chainWindowMs: 1100,
    chainStep: 0.25,
  },
  tools: {
    shakeCharges: 3,
    swapCharges: 3,
  },
} as const;

export const JELLY_NAME_BY_VALUE = new Map(LEVELS.map((l) => [l.value, l.name]));
