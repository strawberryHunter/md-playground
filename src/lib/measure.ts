/** What can be counted while a scene runs. Lengths in nm. */
import { Grid, findClumps, shareTouching } from "./neighbours";
import type { Vec3 } from "./pick";
import { backbones, familyOf, type Kind, type System } from "./topology";

export interface Reading {
  label: string;
  value: number;
  /** as shown, with its unit */
  text: string;
}

export type Measure = (positions: Float32Array, box: ArrayLike<number>) => Reading[];

/** Beads this close are in contact: a little more than the first shell around a Martini bead. */
const BEAD_CONTACT = 0.6;

const everyAtom = (system: System, kinds: Kind[], wanted: (kind: Kind, index: number) => boolean): Int32Array => {
  const found: number[] = [];
  for (const kind of kinds) {
    const own = kind.type.atoms.flatMap((_, i) => (wanted(kind, i) ? [i] : []));
    for (let m = 0; m < kind.count; m++) for (const i of own) found.push(kind.first + m * kind.size + i);
  }
  return Int32Array.from(found.sort((a, b) => a - b)).filter((atom) => atom < system.numAtoms);
};

const isOily = (kind: Kind, index: number) => ["C", "X"].includes(familyOf(kind.type.atoms[index][1]));
export const solutes = (system: System): Kind[] => system.kinds.filter((kind) => kind.role === "other");
export const waterMiddles = (system: System): Int32Array => everyAtom(system, system.kinds.filter((kind) => kind.role === "water"), (kind, i) => system.coarse || kind.type.atoms[i][4] > 10);

/** What the picture keeps in its middle: the oily beads, else everything that is neither water nor ion. */
export function anchorAtoms(system: System): Int32Array {
  const kinds = solutes(system);
  if (kinds.length === 0) return new Int32Array(0);
  const oily = system.coarse ? everyAtom(system, kinds, isOily) : new Int32Array(0);
  return oily.length > 0 ? oily : everyAtom(system, kinds, () => true);
}

const percent = (share: number) => `${Math.round(100 * share)} %`;

/** How many clumps the oily beads form. */
export function clumping(system: System, label: string): Measure {
  const atoms = anchorAtoms(system);
  return (positions, box) => {
    const { count } = findClumps(positions, box, system, atoms, BEAD_CONTACT);
    return [{ label, value: count, text: String(count) }];
  };
}

/** The largest eigenvalue of a symmetric matrix given as xx, yy, zz, xy, xz, yz. */
export function largestEigenvalue([xx, yy, zz, xy, xz, yz]: number[]): number {
  const mean = (xx + yy + zz) / 3;
  const spread = Math.sqrt(((xx - mean) ** 2 + (yy - mean) ** 2 + (zz - mean) ** 2 + 2 * (xy ** 2 + xz ** 2 + yz ** 2)) / 6);
  if (spread < 1e-12) return mean;
  const [a, b, c, d, e, f] = [(xx - mean) / spread, (yy - mean) / spread, (zz - mean) / spread, xy / spread, xz / spread, yz / spread];
  const half = (a * (b * c - f * f) - d * (d * c - f * e) + e * (d * f - b * e)) / 2;
  return mean + 2 * spread * Math.cos(Math.acos(Math.max(-1, Math.min(1, half))) / 3);
}

/**
 * How well molecules with a head and oily tails stand side by side: the nematic order parameter S of the lines from head to
 * tails. 0 when they point anywhere, 100 % when all are parallel, whether head up or head down.
 */
export function linedUp(system: System): Measure {
  const kinds = solutes(system)
    .map((kind) => ({ kind, tails: kind.type.atoms.flatMap((_, i) => (isOily(kind, i) ? [i] : [])) }))
    .filter(({ kind, tails }) => tails.length > 0 && tails.length < kind.size);
  if (kinds.length === 0) throw new Error("there are no molecules with a head and oily tails");
  return (positions) => {
    const tensor = [0, 0, 0, 0, 0, 0];
    let count = 0;
    for (const { kind, tails } of kinds) {
      for (let m = 0; m < kind.count; m++) {
        const first = kind.first + m * kind.size;
        const [x, y, z] = [0, 1, 2].map((d) => {
          let all = 0;
          let oily = 0;
          for (let i = 0; i < kind.size; i++) all += positions[3 * (first + i) + d];
          for (const i of tails) oily += positions[3 * (first + i) + d];
          return oily / tails.length - (all - oily) / (kind.size - tails.length);
        });
        const length2 = x * x + y * y + z * z || 1;
        [x * x, y * y, z * z, x * y, x * z, y * z].forEach((v, i) => (tensor[i] += (1.5 * v) / length2));
        count++;
      }
    }
    const order = largestEigenvalue(tensor.map((v, i) => v / count - (i < 3 ? 0.5 : 0)));
    return [{ label: "Lipids side by side", value: order, text: percent(order) }];
  };
}

/** Several measures as one. */
export const together =
  (...measures: Measure[]): Measure =>
  (positions, box) =>
    measures.flatMap((measure) => measure(positions, box));

/** The share of the oily beads that touch water. */
export function wetTails(system: System, label: string): Measure {
  const atoms = anchorAtoms(system);
  const water = waterMiddles(system);
  return (positions, box) => {
    const touching = shareTouching(positions, box, atoms, water, BEAD_CONTACT);
    return [{ label, value: touching, text: percent(touching) }];
  };
}

/** Molecules of the last kind that is no lipid, between the two planes of phosphates of a membrane that lies flat. */
export function entering(system: System, guest: string): Measure {
  const kind = system.kinds.find((k) => k.name === guest);
  const lipids = solutes(system).filter((k) => k !== kind);
  if (!kind || lipids.length === 0) throw new Error(`there is no ${guest} next to a membrane`);
  const tails = everyAtom(system, lipids, isOily);
  const phosphates = everyAtom(system, lipids, (k, i) => k.type.atoms[i][0] === "PO4");
  return (positions, box) => {
    const height = box[8];
    const from = (z: number, to: number) => {
      const d = z - to;
      return d - Math.round(d / height) * height;
    };
    let c = 0;
    let s = 0;
    for (const i of tails) {
      c += Math.cos((2 * Math.PI * positions[3 * i + 2]) / height);
      s += Math.sin((2 * Math.PI * positions[3 * i + 2]) / height);
    }
    const middle = (Math.atan2(s, c) / (2 * Math.PI)) * height;
    let half = 0;
    for (const i of phosphates) half += Math.abs(from(positions[3 * i + 2], middle)) / phosphates.length;
    let inside = 0;
    for (let m = 0; m < kind.count; m++) {
      let mean = 0;
      for (let i = 0; i < kind.size; i++) mean += from(positions[3 * (kind.first + m * kind.size + i) + 2], middle) / kind.size;
      if (Math.abs(mean) < half) inside++;
    }
    return [{ label: "Inside the membrane", value: inside, text: `${inside} of ${kind.count}` }];
  };
}

/**
 * The share of molecules that lie as in ice. Of every oxygen the four nearest are compared with a tetrahedron (order q of
 * J. R. Errington and P. G. Debenedetti, Nature 409, 318, 2001); the mean with the four neighbours tells ice from water. Molecules at the
 * free surfaces lack neighbours, so what counts as all of it is what was ice in the first picture.
 */
export function iceLeft(system: System): Measure {
  const oxygens = waterMiddles(system);
  let atStart = 0;
  return (positions, box) => {
    const grid = new Grid(positions, oxygens, box, 0.38);
    const n = oxygens.length;
    const order = new Float32Array(n);
    const nearest = new Int32Array(4 * n).fill(-1);
    const d: Vec3[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let k = 0; k < n; k++) {
      const found: [number, number][] = [];
      grid.near(positions, oxygens[k], (other, distance2) => {
        if (other !== k) found.push([distance2, other]);
      });
      if (found.length < 4) continue;
      found.sort((a, b) => a[0] - b[0]);
      let q = 1;
      for (let a = 0; a < 4; a++) {
        nearest[4 * k + a] = found[a][1];
        d[a] = direction(positions, box, oxygens[k], oxygens[found[a][1]]);
      }
      for (let a = 0; a < 3; a++) for (let b = a + 1; b < 4; b++) q -= (3 / 8) * (d[a][0] * d[b][0] + d[a][1] * d[b][1] + d[a][2] * d[b][2] + 1 / 3) ** 2;
      order[k] = q;
    }
    let ice = 0;
    for (let k = 0; k < n; k++) {
      let sum = order[k];
      for (let a = 0; a < 4; a++) if (nearest[4 * k + a] >= 0) sum += order[nearest[4 * k + a]];
      if (sum / 5 > 0.8) ice++;
    }
    atStart ||= Math.max(1, ice);
    const left = Math.min(1, ice / atStart);
    return [{ label: "Still ice", value: left, text: percent(left) }];
  };
}

/** The unit vector from one atom to the nearest image of another. */
export function direction(positions: Float32Array, box: ArrayLike<number>, from: number, to: number): Vec3 {
  const v: Vec3 = [0, 1, 2].map((k) => positions[3 * to + k] - positions[3 * from + k]) as Vec3;
  for (const row of [6, 3, 0]) {
    const turns = Math.round(v[row / 3] / box[row + row / 3]);
    for (let k = 0; k < 3; k++) v[k] -= turns * box[row + k];
  }
  const length = Math.hypot(...v) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** Water molecules inside a tube, however it lies. Its first and last twelfths of atoms are its two ends. */
export function insideTube(system: System): { atoms(positions: Float32Array, box: ArrayLike<number>): number[]; measure: Measure } {
  const [tube] = solutes(system);
  if (!tube) throw new Error("there is no tube");
  const oxygens = waterMiddles(system);
  const end = Math.max(1, Math.round(tube.size / 12));
  const atoms = (positions: Float32Array, box: ArrayLike<number>) => {
    const mean = (from: number, to: number): Vec3 => {
      const sum: Vec3 = [0, 0, 0];
      for (let i = from; i < to; i++) for (let d = 0; d < 3; d++) sum[d] += positions[3 * i + d] / (to - from);
      return sum;
    };
    const last = tube.first + tube.size;
    const [bottom, top, middle] = [mean(tube.first, tube.first + end), mean(last - end, last), mean(tube.first, last)];
    const length = Math.hypot(top[0] - bottom[0], top[1] - bottom[1], top[2] - bottom[2]);
    const axis = top.map((v, d) => (v - bottom[d]) / length);
    return Array.from(oxygens).filter((i) => {
      const from = [0, 1, 2].map((d) => {
        const v = positions[3 * i + d] - middle[d];
        return v - Math.round(v / box[4 * d]) * box[4 * d];
      });
      const along = from[0] * axis[0] + from[1] * axis[1] + from[2] * axis[2];
      return Math.abs(along) < length / 2 && from[0] ** 2 + from[1] ** 2 + from[2] ** 2 - along ** 2 < 0.3 ** 2;
    });
  };
  return {
    atoms,
    measure: (positions, box) => {
      const { length } = atoms(positions, box);
      return [{ label: "Water in the tube", value: length, text: String(length) }];
    },
  };
}

/** Hydrogen bonds between backbone atoms (N to O under 0.35 nm, at least three residues apart), and the length of the chain. */
export function folding(system: System): Measure {
  const kind = solutes(system).find((k) => backbones(k.type, system.coarse).length > 0);
  if (!kind) throw new Error("there is no protein");
  const { type } = kind;
  const donors = type.atoms.flatMap(([name, , residue], i) => (name === "N" && type.residues[residue][0] !== "PRO" ? [{ atom: kind.first + i, residue }] : []));
  const acceptors = type.atoms.flatMap(([name, , residue], i) => (name === "O" || name === "OC1" || name === "OC2" ? [{ atom: kind.first + i, residue }] : []));
  const chain = backbones(type, system.coarse)[0];
  const [first, last] = [kind.first + chain[0], kind.first + chain[chain.length - 1]];
  const distance = (x: Float32Array, a: number, b: number) => Math.hypot(x[3 * a] - x[3 * b], x[3 * a + 1] - x[3 * b + 1], x[3 * a + 2] - x[3 * b + 2]);
  // For whole molecules: a chain can be longer than the box
  return (positions) => {
    let bonds = 0;
    for (const n of donors) if (acceptors.some((o) => Math.abs(o.residue - n.residue) >= 3 && distance(positions, n.atom, o.atom) < 0.35)) bonds++;
    const length = distance(positions, first, last);
    return [
      { label: "Hydrogen bonds", value: bonds, text: String(bonds) },
      { label: "End to end", value: length, text: `${length.toFixed(1)} nm` },
    ];
  };
}
