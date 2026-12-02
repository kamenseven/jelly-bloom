import { BufferGeometry, SphereGeometry, Vector3 } from 'three';
import { seededRandom } from '../utils/math';

/**
 * A small set of hand-shaped (procedurally sculpted) jelly volumes.
 * They are unit-radius, so each level can be rendered by scaling.
 */
export function createJellyGeometry(seed: number): BufferGeometry {
  const geometry = new SphereGeometry(1, 48, 34);
  const position = geometry.getAttribute('position');
  const vertex = new Vector3();
  const rand = seededRandom(seed * 1187 + 79);
  const phaseA = rand() * Math.PI * 2;
  const phaseB = rand() * Math.PI * 2;
  const phaseC = rand() * Math.PI * 2;
  const squash = 0.965 + rand() * 0.05;
  const shoulders = 0.014 + rand() * 0.024;

  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i).normalize();
    const lumps =
      Math.sin(vertex.x * 3.1 + phaseA) * Math.cos(vertex.y * 2.4 + phaseB) * 0.023 +
      Math.sin(vertex.z * 4.2 + phaseC) * Math.sin(vertex.y * 3.8 + phaseA) * 0.013 +
      Math.cos(vertex.x * 5.2 + vertex.z * 2.7 + phaseB) * 0.008;
    // A gentle organic asymmetry: the jelly sags a little toward the bottom.
    const sag = Math.pow(Math.max(0, 1 - vertex.y), 2.2) * 0.026;
    const r = 1 + lumps + (vertex.y > 0 ? shoulders * (1 - vertex.y) : 0) - sag;
    vertex.multiplyScalar(r);
    vertex.y *= squash;
    position.setXYZ(i, vertex.x, vertex.y, vertex.z);
  }

  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.name = `jelly-geometry-${seed}`;
  return geometry;
}

export class JellyGeometryLibrary {
  readonly geometries: BufferGeometry[];

  constructor() {
    this.geometries = [createJellyGeometry(2), createJellyGeometry(5), createJellyGeometry(8), createJellyGeometry(13)];
  }

  pick(index: number): BufferGeometry {
    return this.geometries[Math.abs(index) % this.geometries.length];
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    this.geometries.length = 0;
  }
}
