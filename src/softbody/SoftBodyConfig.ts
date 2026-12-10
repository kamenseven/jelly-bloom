/**
 * Tunable constants shared by the SoftBody Lab and the game.
 * World units are deliberately abstract; the renderer fits them to the stage.
 */
export interface SoftBodyTuning {
  /** Nodes per closed membrane (24-48 supported). */
  nodes: number;
  fixedStep: number;
  /** 1-2 sub steps. Two is noticeably more stable during fast collisions. */
  substeps: number;
  iterations: number;
  gravity: number;
  stretchCompliance: number;
  bendingCompliance: number;
  areaCompliance: number;
  /** Air drag per reference 120 Hz substep. */
  airDamping: number;
  wallDamping: number;
  contactDamping: number;
  /** Coulomb coefficient for sliding between loaded membranes. */
  bodyFriction: number;
  floorFriction: number;
  /** Fraction of tangent speed removed per reference substep at side walls. */
  sideFriction: number;
  maxNodeSpeed: number;
  wallMargin: number;
  contactMargin: number;
  selfCollisionDistance: number;
  /** Virtual liquid spring, damper and the impulse coupling from acceleration. */
  liquidStiffness: number;
  liquidDamping: number;
  liquidInertiaGain: number;
  liquidShapeGain: number;
  liquidMaxOffset: number;
  /** The small permanent downward pool inside a resting balloon. */
  liquidSag: number;
  /** Uniform outward pressure per unit membrane length. */
  pressureAccel: number;
}

export const DEFAULT_TUNING: SoftBodyTuning = {
  nodes: 28,
  fixedStep: 1 / 60,
  substeps: 2,
  iterations: 8,
  gravity: 11.5,
  stretchCompliance: 5.5e-5,
  bendingCompliance: 7.5e-4,
  areaCompliance: 2.2e-6,
  airDamping: 0.009,
  wallDamping: 0.16,
  contactDamping: 0.6,
  bodyFriction: 0.25,
  floorFriction: 0,
  sideFriction: 0.12,
  maxNodeSpeed: 30,
  wallMargin: 0.012,
  contactMargin: 0.032,
  selfCollisionDistance: 0.03,
  liquidStiffness: 48,
  liquidDamping: 4.4,
  liquidInertiaGain: 0.4,
  liquidShapeGain: 0.45,
  liquidMaxOffset: 0.18,
  liquidSag: 0.028,
  pressureAccel: 2.6,
};

/** Game world layout (2D coordinates: x centred, y grows downward). */
export const WATER_GAME = {
  container: {
    innerWidth: 6.3,
    innerHeight: 7.15,
    topY: 0,
    floorY: 7.15,
    outerWidth: 6.66,
    outerBottom: 7.5,
    cornerRadius: 0.52,
    cornerChamfer: 0.58,
    dangerY: 4.55,
    warningY: 5.25,
    spawnY: -0.95,
  },
  worldBounds: {
    left: -3.2,
    right: 3.2,
    top: -1.9,
    bottom: 7.95,
  },
  supply: {
    slots: 4,
    y: -0.82,
    xs: [-1.95, -0.65, 0.65, 1.95],
    refillSeconds: 0.55,
  },
  bumpers: {
    y: 2.7,
    radius: 0.58,
    impactSpeed: 1.2,
    retractPerImpact: 0.045,
    maxImpactsPerSide: 7,
  },
  gameplay: {
    maxBodies: 28,
    dropCooldown: 0.24,
    dangerGrace: 1.2,
    dangerBuild: 2.1,
    mergeTolerance: 0.04,
  },
} as const;
