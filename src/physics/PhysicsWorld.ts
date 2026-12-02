import RAPIER from '@dimforge/rapier3d-compat';
import { GAME_CONFIG } from '../config/levels';

export interface JellyBody {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
}

export interface PhysicsBounds {
  halfWidth: number;
  halfDepth: number;
  bottomY: number;
  /** Invisible safety walls extend above the rim to keep every jelly inside. */
  topY: number;
}

/**
 * Thin, deterministic wrapper around Rapier.
 * Visuals never live here: the physics world knows only colliders and bodies.
 */
export class PhysicsWorld {
  world: RAPIER.World | null = null;
  private containerBodies: RAPIER.RigidBody[] = [];
  private initialized = false;
  bounds: PhysicsBounds;

  constructor() {
    const { container } = GAME_CONFIG;
    this.bounds = {
      halfWidth: container.innerWidth / 2,
      halfDepth: container.innerDepth / 2,
      bottomY: container.bottomY,
      topY: 12,
    };
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: GAME_CONFIG.physics.gravity, z: 0 });
    this.world.timestep = GAME_CONFIG.physics.fixedStep;
    this.world.numSolverIterations = GAME_CONFIG.physics.solverIterations;
    this.initialized = true;
    this.buildContainer();
  }

  private buildContainer(): void {
    if (!this.world) return;
    const { bottomY, topY, halfWidth, halfDepth } = this.bounds;
    const wallThickness = 0.22;
    const wallHeight = topY - bottomY + 0.8;
    const wallCenterY = bottomY + wallHeight / 2;

    const addFixedBox = (x: number, y: number, z: number, hx: number, hy: number, hz: number) => {
      const body = this.world!.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
      this.world!.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setFriction(0.42)
          .setRestitution(0.08),
        body,
      );
      this.containerBodies.push(body);
    };

    // Floor. Its top surface sits exactly at the visual inner floor.
    addFixedBox(
      0,
      bottomY - wallThickness / 2,
      0,
      halfWidth + wallThickness * 2,
      wallThickness / 2,
      halfDepth + wallThickness * 2,
    );
    // Side walls (extended above the rim so an over-energetic jelly can never escape).
    addFixedBox(
      -halfWidth - wallThickness / 2,
      wallCenterY,
      0,
      wallThickness / 2,
      wallHeight / 2,
      halfDepth + wallThickness,
    );
    addFixedBox(
      halfWidth + wallThickness / 2,
      wallCenterY,
      0,
      wallThickness / 2,
      wallHeight / 2,
      halfDepth + wallThickness,
    );
    // Front / back glass.
    addFixedBox(
      0,
      wallCenterY,
      -halfDepth - wallThickness / 2,
      halfWidth + wallThickness,
      wallHeight / 2,
      wallThickness / 2,
    );
    addFixedBox(
      0,
      wallCenterY,
      halfDepth + wallThickness / 2,
      halfWidth + wallThickness,
      wallHeight / 2,
      wallThickness / 2,
    );
  }

  createJelly(radius: number, mass: number, x: number, y: number, z: number, vy = 0): JellyBody {
    if (!this.world) throw new Error('PhysicsWorld used before init');

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setLinvel(0, vy, 0)
      .setLinearDamping(0.24)
      .setAngularDamping(0.58)
      .setCcdEnabled(true)
      // Keep the candy neatly in a presentation plane. The scene is fully 3D,
      // but a nearly-2.5D sandbox reads better under a thumb and makes the
      // danger line an honest, legible promise.
      .enabledTranslations(true, true, false)
      .setCanSleep(true);
    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.ball(radius)
      .setMass(mass)
      .setFriction(0.62)
      .setRestitution(0.13)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
    const collider = this.world.createCollider(colliderDesc, body);

    return { body, collider };
  }

  step(): void {
    this.world?.step();
  }

  removeJelly(jelly: JellyBody): void {
    if (!this.world) return;
    try {
      this.world.removeRigidBody(jelly.body);
    } catch {
      // Already removed by a previous merge / reset.
    }
  }

  applyShakeImpulse(bodies: Array<{ body: RAPIER.RigidBody; radius: number }>): void {
    if (!this.world) return;
    for (let i = 0; i < bodies.length; i++) {
      const { body, radius } = bodies[i];
      const position = body.translation();
      const side = position.x >= 0 ? -1 : 1;
      const jitter = (Math.sin(i * 2.37 + position.y) * 0.5 + 0.5) * 0.8;
      body.wakeUp();
      body.applyImpulse(
        {
          x: side * (0.45 + radius) * (0.7 + jitter * 0.5),
          y: 1.1 + radius * 1.7,
          z: (jitter - 0.4) * 0.22,
        },
        true,
      );
      body.applyTorqueImpulse(
        {
          x: (jitter - 0.5) * 0.08,
          y: (jitter - 0.3) * 0.05,
          z: (jitter - 0.5) * 0.08,
        },
        true,
      );
    }
  }

  clearDynamics(bodies: JellyBody[]): void {
    for (const jelly of bodies) {
      this.removeJelly(jelly);
    }
    bodies.length = 0;
  }

  dispose(): void {
    if (!this.world) return;
    this.containerBodies.length = 0;
    this.world.free();
    this.world = null;
    this.initialized = false;
  }
}
