/** Finds atoms near each other in a periodic box, and what clings together. */
import type { System } from "./topology";

/** A box cut into cells at least as wide as the cutoff, so that neighbours are in the next cell at most. */
export class Grid {
  private readonly cells: [number, number, number];
  private readonly heads: Int32Array;
  private readonly next: Int32Array;
  /** positions inside the box */
  private readonly inside: Float32Array;

  constructor(
    positions: Float32Array,
    atoms: ArrayLike<number>,
    private readonly box: ArrayLike<number>,
    private readonly cutoff: number,
  ) {
    const [ax, , , bx, by, , cx, cy, cz] = Array.from(box);
    // Distances between opposite walls
    const wideX = (ax * by * cz) / Math.hypot(by * cz, bx * cz, bx * cy - by * cx);
    const wideY = (by * cz) / Math.hypot(cz, cy);
    this.cells = [wideX, wideY, cz].map((wide) => Math.max(1, Math.floor(wide / cutoff))) as [number, number, number];
    this.heads = new Int32Array(this.cells[0] * this.cells[1] * this.cells[2]).fill(-1);
    this.next = new Int32Array(atoms.length);
    this.inside = new Float32Array(3 * atoms.length);
    for (let k = 0; k < atoms.length; k++) {
      const place = this.place(positions, atoms[k]);
      this.inside.set(place.xyz, 3 * k);
      const cell = this.index(place.cell[0], place.cell[1], place.cell[2]);
      this.next[k] = this.heads[cell];
      this.heads[cell] = k;
    }
  }

  private index(x: number, y: number, z: number): number {
    return x + this.cells[0] * (y + this.cells[1] * z);
  }

  private place(positions: Float32Array, atom: number): { xyz: [number, number, number]; cell: [number, number, number] } {
    const b = this.box;
    let x = positions[3 * atom];
    let y = positions[3 * atom + 1];
    let z = positions[3 * atom + 2];
    const sz = Math.floor(z / b[8]);
    x -= sz * b[6];
    y -= sz * b[7];
    z -= sz * b[8];
    const sy = Math.floor(y / b[4]);
    x -= sy * b[3];
    y -= sy * b[4];
    x -= Math.floor(x / b[0]) * b[0];
    const fz = z / b[8];
    const fy = (y - fz * b[7]) / b[4];
    const fx = (x - fy * b[3] - fz * b[6]) / b[0];
    const cell = [fx, fy, fz].map((f, d) => {
      const n = this.cells[d];
      return (((Math.floor(f * n) % n) + n) % n) as number;
    }) as [number, number, number];
    // The cell belongs to the image with fractions in [0, 1)
    const sx = Math.floor(fx);
    const ty = Math.floor(fy);
    return { xyz: [x - sx * b[0] - ty * b[3], y - ty * b[4], z], cell };
  }

  /** Calls `found` with the place in the list of every atom within the cutoff of an atom, until it returns true. */
  near(positions: Float32Array, atom: number, found: (k: number, distance2: number) => boolean | void): void {
    const { xyz, cell } = this.place(positions, atom);
    const b = this.box;
    const limit = this.cutoff * this.cutoff;
    for (let oz = -1; oz <= 1; oz++) {
      const wz = cell[2] + oz;
      const iz = Math.floor(wz / this.cells[2]);
      for (let oy = -1; oy <= 1; oy++) {
        const wy = cell[1] + oy;
        const iy = Math.floor(wy / this.cells[1]);
        for (let ox = -1; ox <= 1; ox++) {
          const wx = cell[0] + ox;
          const ix = Math.floor(wx / this.cells[0]);
          // Images are told apart by their own shift, so a box of one or two cells works as well
          const dx = ix * b[0] + iy * b[3] + iz * b[6] - xyz[0];
          const dy = iy * b[4] + iz * b[7] - xyz[1];
          const dz = iz * b[8] - xyz[2];
          for (let k = this.heads[this.index(wx - ix * this.cells[0], wy - iy * this.cells[1], wz - iz * this.cells[2])]; k >= 0; k = this.next[k]) {
            const x = this.inside[3 * k] + dx;
            const y = this.inside[3 * k + 1] + dy;
            const z = this.inside[3 * k + 2] + dz;
            const distance2 = x * x + y * y + z * z;
            if (distance2 <= limit && found(k, distance2)) return;
          }
        }
      }
    }
  }
}

export interface Clumps {
  /** number of clumps; a molecule on its own is one */
  count: number;
  /** molecules in the largest one */
  largest: number;
  /** molecules that were looked at */
  molecules: number;
}

/** Molecules of which any two of the given atoms are within the cutoff (nm) belong to one clump. */
export function findClumps(positions: Float32Array, box: ArrayLike<number>, system: System, atoms: ArrayLike<number>, cutoff: number): Clumps {
  const leader = new Int32Array(system.numMolecules).fill(-1);
  for (let k = 0; k < atoms.length; k++) leader[system.moleculeOf[atoms[k]]] = system.moleculeOf[atoms[k]];
  const find = (m: number): number => {
    while (leader[m] !== m) {
      leader[m] = leader[leader[m]];
      m = leader[m];
    }
    return m;
  };
  const grid = new Grid(positions, atoms, box, cutoff);
  for (let k = 0; k < atoms.length; k++) {
    const own = system.moleculeOf[atoms[k]];
    grid.near(positions, atoms[k], (other) => {
      const a = find(own);
      const b = find(system.moleculeOf[atoms[other]]);
      if (a !== b) leader[b] = a;
    });
  }
  const sizes = new Map<number, number>();
  for (let m = 0; m < leader.length; m++) if (leader[m] >= 0) sizes.set(find(m), (sizes.get(find(m)) ?? 0) + 1);
  let molecules = 0;
  for (const size of sizes.values()) molecules += size;
  return { count: sizes.size, largest: Math.max(0, ...sizes.values()), molecules };
}

/** The share of `atoms` with at least one of `others` within the cutoff (nm). */
export function shareTouching(positions: Float32Array, box: ArrayLike<number>, atoms: ArrayLike<number>, others: ArrayLike<number>, cutoff: number): number {
  if (atoms.length === 0) return 0;
  const grid = new Grid(positions, others, box, cutoff);
  let touching = 0;
  for (let k = 0; k < atoms.length; k++)
    grid.near(positions, atoms[k], () => {
      touching++;
      return true;
    });
  return touching / atoms.length;
}
