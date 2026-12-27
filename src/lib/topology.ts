/** Works out, from what the engine tells about a run, what every atom is and how it belongs together. */
import type { MoleculeType, RunDescription } from "../sim/protocol";

export type Role = "water" | "ion" | "other";

/** All molecules of one block of the topology. */
export interface Kind {
  name: string;
  role: Role;
  count: number;
  /** first atom, and atoms per molecule */
  first: number;
  size: number;
  type: MoleculeType;
}

export interface System {
  run: RunDescription;
  /** beads instead of atoms */
  coarse: boolean;
  numAtoms: number;
  numMolecules: number;
  kinds: Kind[];
  /** per molecule: index in `kinds` */
  kindOf: Uint16Array;
  /** per molecule, and one more: its first atom */
  moleculeStart: Int32Array;
  /** per atom */
  moleculeOf: Int32Array;
  mass: Float32Array;
  charge: Float32Array;
  /** per atom: atomic number, 0 for a bead or a virtual site */
  element: Uint8Array;
  /** pairs of atoms */
  bonds: Int32Array;
  /** per atom: the atom it hangs on in the tree of bonds, always one earlier in `treeOrder`; -1 for the first of a molecule */
  parent: Int32Array;
  treeOrder: Int32Array;
}

const WATER = /^(W|WN|SW|TW|WF|PW|SOL|HOH|WAT|H2O|TIP[345]P?(EW)?|SPCE?|OPC3?|T3P|T4P)$/i;

const ELEMENTS: [string, number, number][] = [
  ["H", 1, 1.008], ["He", 2, 4.003], ["Li", 3, 6.94], ["B", 5, 10.81], ["C", 6, 12.011], ["N", 7, 14.007], ["O", 8, 15.999], ["F", 9, 18.998],
  ["Ne", 10, 20.18], ["Na", 11, 22.99], ["Mg", 12, 24.305], ["Al", 13, 26.98], ["Si", 14, 28.085], ["P", 15, 30.974], ["S", 16, 32.06], ["Cl", 17, 35.45],
  ["Ar", 18, 39.95], ["K", 19, 39.098], ["Ca", 20, 40.078], ["Mn", 25, 54.938], ["Fe", 26, 55.845], ["Co", 27, 58.933], ["Ni", 28, 58.693], ["Cu", 29, 63.546],
  ["Zn", 30, 65.38], ["Se", 34, 78.971], ["Br", 35, 79.904], ["Rb", 37, 85.468], ["Ag", 47, 107.87], ["I", 53, 126.904], ["Cs", 55, 132.905], ["Au", 79, 196.967],
];

/** The atomic number, from the mass and the name when the force field does not give it. */
export function elementOf(name: string, mass: number, atomicNumber: number): number {
  if (atomicNumber > 0) return atomicNumber;
  if (mass <= 0) return 0;
  const letters = name.replace(/^\d+/, "");
  const nearest = ELEMENTS.reduce((best, entry) => (Math.abs(entry[2] - mass) < Math.abs(best[2] - mass) ? entry : best));
  if (Math.abs(nearest[2] - mass) < 0.12) return nearest[1];
  // Hydrogens can be made heavier at the cost of their neighbours; then only the name tells
  const byName = ELEMENTS.find(([symbol]) => symbol.length === 1 && letters.toUpperCase().startsWith(symbol));
  return byName ? byName[1] : nearest[1];
}

/** Beads weigh as much as a few heavy atoms, and no force field gives them an atomic number. */
export function isCoarse(run: RunDescription): boolean {
  let atoms = 0;
  for (const type of run.types)
    for (const [, , , , mass, number] of type.atoms) {
      if (mass > 0 && mass < 23) return false;
      if (number > 0) atoms++;
    }
  return atoms === 0;
}

export function roleOf(type: MoleculeType): Role {
  if (type.residues.length === 1 && type.atoms.length <= 5 && (WATER.test(type.name) || WATER.test(type.residues[0][0]))) return "water";
  if (type.atoms.length === 1 && Math.abs(type.atoms[0][3]) > 0.3) return "ion";
  return "other";
}

/** The tree of bonds of one molecule: an order in which every atom comes after the one it hangs on. */
export function bondTree(numAtoms: number, bonds: number[]): { order: number[]; parent: number[] } {
  const neighbours: number[][] = Array.from({ length: numAtoms }, () => []);
  for (let i = 0; i < bonds.length; i += 2) {
    neighbours[bonds[i]].push(bonds[i + 1]);
    neighbours[bonds[i + 1]].push(bonds[i]);
  }
  const parent = new Array<number>(numAtoms).fill(-2);
  const order: number[] = [];
  for (let root = 0; root < numAtoms; root++) {
    if (parent[root] !== -2) continue;
    // What no bond holds, such as a virtual site, is kept next to the atom before it
    parent[root] = root === 0 ? -1 : root - 1;
    const queue = [root];
    for (let k = 0; k < queue.length; k++) {
      order.push(queue[k]);
      for (const next of neighbours[queue[k]])
        if (parent[next] === -2) {
          parent[next] = queue[k];
          queue.push(next);
        }
    }
  }
  return { order, parent };
}

export function expand(run: RunDescription): System {
  const n = run.numAtoms;
  const coarse = isCoarse(run);
  const kinds: Kind[] = [];
  let first = 0;
  let numMolecules = 0;
  let numBonds = 0;
  for (const [index, count] of run.blocks) {
    const type = run.types[index];
    kinds.push({ name: type.name, role: roleOf(type), count, first, size: type.atoms.length, type });
    first += count * type.atoms.length;
    numMolecules += count;
    numBonds += count * type.bonds.length;
  }
  if (first !== n) throw new Error(`the molecules have ${first} atoms, but the system has ${n}`);

  const system: System = {
    run, coarse, numAtoms: n, numMolecules, kinds,
    kindOf: new Uint16Array(numMolecules),
    moleculeStart: new Int32Array(numMolecules + 1),
    moleculeOf: new Int32Array(n),
    mass: new Float32Array(n),
    charge: new Float32Array(n),
    element: new Uint8Array(n),
    bonds: new Int32Array(numBonds),
    parent: new Int32Array(n),
    treeOrder: new Int32Array(n),
  };
  let molecule = 0;
  let bond = 0;
  kinds.forEach((kind, k) => {
    const { order, parent } = bondTree(kind.size, kind.type.bonds);
    const elements = kind.type.atoms.map(([name, , , , mass, number]) => (coarse ? 0 : elementOf(name, mass, number)));
    for (let m = 0; m < kind.count; m++, molecule++) {
      const start = kind.first + m * kind.size;
      system.kindOf[molecule] = k;
      system.moleculeStart[molecule] = start;
      for (let i = 0; i < kind.size; i++) {
        const [, , , charge, mass] = kind.type.atoms[i];
        system.moleculeOf[start + i] = molecule;
        system.mass[start + i] = mass;
        system.charge[start + i] = charge;
        system.element[start + i] = elements[i];
        system.parent[start + i] = parent[i] < 0 ? -1 : start + parent[i];
        system.treeOrder[start + i] = start + order[i];
      }
      for (const atom of kind.type.bonds) system.bonds[bond++] = start + atom;
    }
  });
  system.moleculeStart[numMolecules] = n;
  return system;
}

/** The kind of an atom, and which one it is in its molecule. */
export function locate(system: System, atom: number): { kind: Kind; index: number; molecule: number } {
  const molecule = system.moleculeOf[atom];
  return { kind: system.kinds[system.kindOf[molecule]], index: atom - system.moleculeStart[molecule], molecule };
}

/** Martini's chemical families: P polar, N in between, C oily, X halogen, D divalent, Q charged; W water. */
export type Family = "P" | "N" | "C" | "X" | "D" | "Q" | "W" | "other";

export function familyOf(beadType: string): Family {
  if (/^[ST]?W/.test(beadType)) return "W";
  const match = /^[ST]?([PNCXDQ])(\d|$)/.exec(beadType);
  return match ? (match[1] as Family) : "other";
}

/** nm: half the contact distance of a bead with its like; the prefixes S and T are the small and the tiny beads. */
export function beadRadius(beadType: string): number {
  if (/^S[PNCXDQW]/.test(beadType)) return 0.205;
  if (/^T[PNCXDQW]/.test(beadType)) return 0.17;
  return 0.235;
}

const VDW: Record<number, number> = { 1: 0.11, 6: 0.17, 7: 0.155, 8: 0.152, 9: 0.147, 11: 0.227, 12: 0.173, 14: 0.21, 15: 0.18, 16: 0.18, 17: 0.175, 19: 0.275, 20: 0.231, 26: 0.2, 30: 0.139, 35: 0.185, 53: 0.198 };

/** nm: the van der Waals radius of an element. */
export const vdwRadius = (element: number): number => (element === 0 ? 0 : (VDW[element] ?? 0.2));

/** The atoms along the backbones, one list per unbroken chain: CA atoms, or BB beads. */
export function backbones(type: MoleculeType, coarse: boolean): number[][] {
  const chains: number[][] = [];
  const bonded = new Set<number>();
  for (let i = 0; i < type.bonds.length; i += 2) {
    bonded.add(type.bonds[i] * type.atoms.length + type.bonds[i + 1]);
    bonded.add(type.bonds[i + 1] * type.atoms.length + type.bonds[i]);
  }
  const areBonded = (a: number, b: number) => bonded.has(a * type.atoms.length + b);
  let last: { residue: number; end: number } | null = null;
  const byResidue = new Map<number, Map<string, number>>();
  type.atoms.forEach(([name, , residue], i) => {
    if (!byResidue.has(residue)) byResidue.set(residue, new Map());
    byResidue.get(residue)!.set(name, i);
  });
  for (const [residue, atoms] of byResidue) {
    const n = atoms.get(coarse ? "BB" : "N");
    const middle = atoms.get(coarse ? "BB" : "CA");
    const c = atoms.get(coarse ? "BB" : "C");
    if (n === undefined || middle === undefined || c === undefined) {
      last = null;
      continue;
    }
    if (last && last.residue === residue - 1 && areBonded(last.end, n)) chains[chains.length - 1].push(middle);
    else chains.push([middle]);
    last = { residue, end: c };
  }
  return chains.filter((chain) => chain.length > 2);
}
