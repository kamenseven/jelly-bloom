/**
 * Reusable uniform grid for membrane edges. Insertion expands each edge's AABB
 * by the contact margin, so a node only needs to query its own cell.
 * Packed edge references avoid per-query object allocation.
 */
export class EdgeSpatialHash {
  private invCell: number;
  private cellSize: number;
  private cells = new Map<number, number[]>();
  private activeKeys: number[] = [];
  private activeSet = new Set<number>();
  readonly packedBodies: number[] = [];

  constructor(cellSize: number) {
    this.cellSize = Math.max(0.08, cellSize);
    this.invCell = 1 / this.cellSize;
  }

  clear(): void {
    for (let i = 0; i < this.activeKeys.length; i++) {
      const arr = this.cells.get(this.activeKeys[i]);
      if (arr) arr.length = 0;
    }
    this.activeKeys.length = 0;
    this.activeSet.clear();
    this.packedBodies.length = 0;
  }

  private key(ix: number, iy: number): number {
    return ((ix + 4096) << 14) | (iy + 4096);
  }

  insert(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    packed: number,
    expansion: number,
  ): void {
    const minX = Math.min(x1, x2) - expansion;
    const maxX = Math.max(x1, x2) + expansion;
    const minY = Math.min(y1, y2) - expansion;
    const maxY = Math.max(y1, y2) + expansion;
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(maxY)
    ) {
      return;
    }
    let ix0 = Math.floor(minX * this.invCell);
    let ix1 = Math.floor(maxX * this.invCell);
    let iy0 = Math.floor(minY * this.invCell);
    let iy1 = Math.floor(maxY * this.invCell);
    // Never let a corrupted vertex allocate millions of grid cells.
    if (ix1 - ix0 > 24) ix1 = ix0 + 24;
    if (iy1 - iy0 > 24) iy1 = iy0 + 24;
    if (Math.abs(ix0) > 4090 || Math.abs(iy0) > 4090) return;
    this.packedBodies.push(packed);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) {
        const key = this.key(ix, iy);
        let arr = this.cells.get(key);
        if (!arr) {
          arr = [];
          this.cells.set(key, arr);
        }
        // A cell stays in the Map after clear(), so active membership must be
        // tracked explicitly; otherwise reused cells silently grow forever.
        if (!this.activeSet.has(key)) {
          this.activeSet.add(key);
          this.activeKeys.push(key);
        }
        arr.push(packed);
      }
    }
  }

  query(x: number, y: number): number[] | undefined {
    const ix = Math.floor(x * this.invCell);
    const iy = Math.floor(y * this.invCell);
    return this.cells.get(this.key(ix, iy));
  }

  get cellCount(): number {
    return this.activeKeys.length;
  }
}

export function closestOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  out: { x: number; y: number; t: number; dist: number },
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  let t = 0;
  if (lenSq > 1e-12) {
    t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  out.x = cx;
  out.y = cy;
  out.t = t;
  out.dist = Math.hypot(px - cx, py - cy);
}
