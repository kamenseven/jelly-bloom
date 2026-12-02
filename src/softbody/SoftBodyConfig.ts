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
  /** Light global drag; the liquid slosh must remain visible. */
  airDamping: number;
  wallDamping: number;
  contactDamping: number;
  floorFriction: number;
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
  /** Uniform outward film tension. The area constraint turns this into pressure. */
  pressureAccel: number;
}

export const DEFAULT_TUNING: SoftBodyTuning = {
  nodes: 28,
  fixedStep: 1 / 60,
  substeps: 2,
  iterations: 6,
  gravity: 13.5,
  stretchCompliance: 2.4e-5,
  bendingCompliance: 5e-5,
  areaCompliance: 6e-7,
  airDamping: 0.0035,
  wallDamping: 0.16,
  // Normal contact losses only. Damping tangential velocity asymmetrically
  // makes a free balloon "walk" sideways across the floor.
  contactDamping: 0.1,
  floorFriction: 0,
  maxNodeSpeed: 30,
  wallMargin: 0.012,
  contactMargin: 0.022,
  selfCollisionDistance: 0.024,
  liquidStiffness: 48,
  liquidDamping: 4.4,
  liquidInertiaGain: 0.62,
  liquidShapeGain: 0.84,
  liquidMaxOffset: 0.18,
  liquidSag: 0.028,
  pressureAccel: 3.1,
};

/** Game world layout (2D coordinates: x centred, y grows downward). */
export const WATER_GAME = {
  container: {
    innerWidth: 5.0,
    innerHeight: 7.15,
    topY: 0,
    floorY: 7.15,
    outerWidth: 5.42,
    outerBottom: 7.5,
    cornerRadius: 0.52,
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
    y: 3.05,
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
