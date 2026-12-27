/** Puts molecules together that the periodic box has cut, and moves what matters to the middle of the picture. */
import type { Vec3 } from "./pick";
import type { System } from "./topology";

/** The box vector sums that lead to neighbouring images, nearest first in no particular order. */
function images(box: ArrayLike<number>): Vec3[] {
  const all: Vec3[] = [];
  for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) all.push([a * box[0] + b * box[3] + c * box[6], b * box[4] + c * box[7], c * box[8]]);
  return all;
}

const isStraight = (box: ArrayLike<number>): boolean => box[3] === 0 && box[6] === 0 && box[7] === 0;

export const boxMiddle = (box: ArrayLike<number>): Vec3 => [(box[0] + box[3] + box[6]) / 2, (box[4] + box[7]) / 2, box[8] / 2];

/**
 * nm; writes into `out`. Every molecule becomes whole and is moved by `offset`; of all its images the one nearest to the
 * middle of the box is taken. A straight box stays a box; a skewed one takes the round shape it stands for.
 */
export function makeWhole(positions: Float32Array, box: ArrayLike<number>, system: System, offset: Vec3, out: Float32Array): void {
  const [ax, , , bx, by, , cx, cy, cz] = Array.from(box);
  const middle = boxMiddle(box);
  const neighbours = isStraight(box) ? null : images(box);
  const { treeOrder, parent, moleculeStart, numMolecules } = system;
  for (let m = 0; m < numMolecules; m++) {
    const start = moleculeStart[m];
    const end = moleculeStart[m + 1];
    let mx = 0;
    let my = 0;
    let mz = 0;
    for (let k = start; k < end; k++) {
      const i = treeOrder[k];
      let x = positions[3 * i];
      let y = positions[3 * i + 1];
      let z = positions[3 * i + 2];
      const p = parent[i];
      if (p >= 0) {
        // The image that is nearest to the atom it hangs on
        const sz = Math.round((z - out[3 * p + 2]) / cz);
        x -= sz * cx;
        y -= sz * cy;
        z -= sz * cz;
        const sy = Math.round((y - out[3 * p + 1]) / by);
        x -= sy * bx;
        y -= sy * by;
        x -= Math.round((x - out[3 * p]) / ax) * ax;
      }
      out[3 * i] = x;
      out[3 * i + 1] = y;
      out[3 * i + 2] = z;
      mx += x;
      my += y;
      mz += z;
    }
    const size = end - start;
    // From the middle of the box to the middle of the molecule, folded back to the nearest image
    let dx = mx / size + offset[0] - middle[0];
    let dy = my / size + offset[1] - middle[1];
    let dz = mz / size + offset[2] - middle[2];
    const [x0, y0, z0] = [dx, dy, dz];
    const sz = Math.round(dz / cz);
    dx -= sz * cx;
    dy -= sz * cy;
    dz -= sz * cz;
    const sy = Math.round(dy / by);
    dx -= sy * bx;
    dy -= sy * by;
    dx -= Math.round(dx / ax) * ax;
    if (neighbours) {
      let best: Vec3 = [dx, dy, dz];
      let shortest = dx * dx + dy * dy + dz * dz;
      for (const [ix, iy, iz] of neighbours) {
        const length = (dx + ix) ** 2 + (dy + iy) ** 2 + (dz + iz) ** 2;
        if (length < shortest - 1e-6) {
          shortest = length;
          best = [dx + ix, dy + iy, dz + iz];
        }
      }
      [dx, dy, dz] = best;
    }
    const tx = offset[0] + dx - x0;
    const ty = offset[1] + dy - y0;
    const tz = offset[2] + dz - z0;
    for (let i = start; i < end; i++) {
      out[3 * i] += tx;
      out[3 * i + 1] += ty;
      out[3 * i + 2] += tz;
    }
  }
}

/** Follows new positions softly; a molecule that has gone through a wall of the box jumps instead of flying across. */
export function follow(shown: Float32Array, target: Float32Array, box: ArrayLike<number>, share: number): void {
  const limit = 0.4 * Math.min(box[0], box[4], box[8]);
  for (let i = 0; i < target.length; i += 3) {
    const dx = target[i] - shown[i];
    const dy = target[i + 1] - shown[i + 1];
    const dz = target[i + 2] - shown[i + 2];
    const part = Math.abs(dx) > limit || Math.abs(dy) > limit || Math.abs(dz) > limit ? 1 : share;
    shown[i] += part * dx;
    shown[i + 1] += part * dy;
    shown[i + 2] += part * dz;
  }
}

/**
 * Moves `offset` a little so that `atoms` drift to the middle of the box. Along an axis on which they are spread evenly,
 * as a membrane is in its own plane, there is no middle, and nothing moves.
 */
export function recentre(positions: Float32Array, atoms: ArrayLike<number>, box: ArrayLike<number>, offset: Vec3, share: number): Vec3 {
  if (atoms.length === 0) return offset;
  const sums = [0, 0, 0, 0, 0, 0];
  for (let k = 0; k < atoms.length; k++) {
    const i = 3 * atoms[k];
    const fz = positions[i + 2] / box[8];
    const fy = (positions[i + 1] - fz * box[7]) / box[4];
    const fx = (positions[i] - fy * box[3] - fz * box[6]) / box[0];
    [fx, fy, fz].forEach((f, d) => {
      sums[2 * d] += Math.cos(2 * Math.PI * f);
      sums[2 * d + 1] += Math.sin(2 * Math.PI * f);
    });
  }
  const gz = offset[2] / box[8];
  const gy = (offset[1] - gz * box[7]) / box[4];
  const gx = (offset[0] - gy * box[3] - gz * box[6]) / box[0];
  const moved = [gx, gy, gz].map((g, d) => {
    const [c, s] = [sums[2 * d] / atoms.length, sums[2 * d + 1] / atoms.length];
    const strength = Math.hypot(c, s);
    if (strength < 0.12) return g;
    let away = 0.5 - Math.atan2(s, c) / (2 * Math.PI) - g;
    away -= Math.round(away);
    return g + away * share * Math.min(1, 2 * strength);
  });
  return [moved[0] * box[0] + moved[1] * box[3] + moved[2] * box[6], moved[1] * box[4] + moved[2] * box[7], moved[2] * box[8]];
}
