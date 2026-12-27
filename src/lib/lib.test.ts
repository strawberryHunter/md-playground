import { describe, expect, it } from "vitest";
import type { MoleculeType, RunDescription } from "../sim/protocol";
import { Grid, findClumps, shareTouching } from "./neighbours";
import { pick } from "./pick";
import { backbones, beadRadius, bondTree, elementOf, expand, familyOf, isCoarse, locate, roleOf, vdwRadius } from "./topology";
import { anchorAtoms, clumping, direction, entering, folding, iceLeft, insideTube, largestEigenvalue, linedUp, together, wetTails } from "./measure";
import { boxMiddle, follow, makeWhole, recentre } from "./whole";

const water: MoleculeType = { name: "SOL", residues: [["SOL", 1]], atoms: [["OW", "OW", 0, -0.834, 16, 8], ["HW1", "HW", 0, 0.417, 1.008, 1], ["HW2", "HW", 0, 0.417, 1.008, 1]], bonds: [0, 1, 0, 2] };
const bead: MoleculeType = { name: "W", residues: [["W", 1]], atoms: [["W", "W", 0, 0, 72, 0]], bonds: [] };
const sodium: MoleculeType = { name: "NA", residues: [["ION", 1]], atoms: [["NA", "TQ5", 0, 1, 36, 0]], bonds: [] };
const oil: MoleculeType = { name: "HEX", residues: [["HEX", 1]], atoms: [["C1", "SC2", 0, 0, 54, 0], ["C2", "SC2", 0, 0, 54, 0]], bonds: [0, 1] };
const run = (types: MoleculeType[], blocks: [number, number][]): RunDescription => ({ timeStep: 0.02, dynamics: true, constantPressure: false, numAtoms: blocks.reduce((sum, [t, n]) => sum + n * types[t].atoms.length, 0), temperatures: [300], types, blocks });
const cube = (a: number) => [a, 0, 0, 0, a, 0, 0, 0, a];

describe("what the atoms are", () => {
  it("tells beads from atoms", () => {
    expect(isCoarse(run([oil, bead], [[0, 1], [1, 5]]))).toBe(true);
    expect(isCoarse(run([water], [[0, 5]]))).toBe(false);
  });
  it("knows water and ions", () => {
    expect([water, bead, sodium, oil].map(roleOf)).toEqual(["water", "water", "ion", "other"]);
  });
  it("finds the element from the number, the mass or the name", () => {
    expect(elementOf("CA", 12.01, 6)).toBe(6);
    expect(elementOf("CA", 12.01, 0)).toBe(6);
    expect(elementOf("CA", 40.08, 0)).toBe(20);
    expect(elementOf("HB1", 3.024, 0)).toBe(1); // repartitioned mass
    expect(elementOf("CB", 5.96, 0)).toBe(6); // its carbon
    expect(elementOf("MW", 0, 0)).toBe(0); // virtual site
  });
  it("reads the family and the size of a Martini bead", () => {
    expect(["C1", "SC4h", "TN6d", "Q5", "W", "SQ5n", "X2", "D", "P6", "VS"].map(familyOf)).toEqual(["C", "C", "N", "Q", "W", "Q", "X", "D", "P", "other"]);
    expect(["C1", "SC4", "TC5"].map(beadRadius)).toEqual([0.235, 0.205, 0.17]);
    expect(vdwRadius(6)).toBe(0.17);
  });
  it("spreads the molecules out over all atoms", () => {
    const system = expand(run([oil, bead], [[0, 2], [1, 3]]));
    expect(system.numAtoms).toBe(7);
    expect([...system.moleculeOf]).toEqual([0, 0, 1, 1, 2, 3, 4]);
    expect([...system.bonds]).toEqual([0, 1, 2, 3]);
    expect([...system.parent]).toEqual([-1, 0, -1, 2, -1, -1, -1]);
    expect(locate(system, 3)).toMatchObject({ index: 1, molecule: 1, kind: { name: "HEX" } });
    expect(() => expand({ ...run([oil], [[0, 2]]), numAtoms: 5 })).toThrow("4 atoms");
  });
  it("orders a molecule along its bonds, and keeps what has none", () => {
    const { order, parent } = bondTree(5, [0, 3, 3, 1]);
    expect(order).toEqual([0, 3, 1, 2, 4]);
    expect(parent).toEqual([-1, 3, 1, 0, 3]);
  });
  it("follows a backbone and breaks it where the chain is broken", () => {
    const residue = (r: number): MoleculeType["atoms"] => [["N", "N", r, 0, 14, 7], ["CA", "CT", r, 0, 12, 6], ["C", "C", r, 0, 12, 6]];
    const chain: MoleculeType = { name: "P", residues: [0, 1, 2, 3, 4, 5].map((r) => ["ALA", r]), atoms: [0, 1, 2, 3, 4, 5].flatMap(residue), bonds: [2, 3, 5, 6, 11, 12, 14, 15] };
    expect(backbones(chain, false)).toEqual([[1, 4, 7], [10, 13, 16]]);
  });
});

describe("the periodic box", () => {
  it("puts a cut molecule together with its middle in the box", () => {
    const system = expand(run([oil], [[0, 2]]));
    const out = new Float32Array(12);
    makeWhole(new Float32Array([2.9, 1, 1, 0.2, 1, 1, 1, 1, 1, 1.3, 1, 1]), cube(3), system, [0, 0, 0], out);
    expect(out[3] - out[0]).toBeCloseTo(0.3, 5);
    expect((out[0] + out[3]) / 2).toBeCloseTo(0.05, 5);
    expect([...out.slice(6)]).toEqual([1, 1, 1, expect.closeTo(1.3, 5), 1, 1]);
  });
  it("does so in a skewed box too", () => {
    const box = [3, 0, 0, 0, 3, 0, 1.5, 1.5, 2.121];
    const system = expand(run([oil], [[0, 1]]));
    const out = new Float32Array(6);
    // The second bead is one third box vector away from its real place
    makeWhole(new Float32Array([1, 1, 0.1, 1 + 1.5, 1 + 1.5, 2.021]), box, system, [0, 0, 0], out);
    expect(Math.hypot(out[3] - out[0], out[4] - out[1], out[5] - out[2])).toBeCloseTo(0.2, 3);
  });
  it("moves everything by the offset and takes the image nearest to the middle", () => {
    const box = [3, 0, 0, 0, 3, 0, 1.5, 1.5, 2.121];
    const system = expand(run([bead], [[0, 200]]));
    const x = new Float32Array(600).map((_, i) => ((i * 7919) % 1000) / 200 - 1);
    const out = new Float32Array(600);
    makeWhole(x, box, system, [0.7, -0.4, 1.1], out);
    const middle = boxMiddle(box);
    for (let i = 0; i < 200; i++) {
      const d = [0, 1, 2].map((k) => out[3 * i + k] - middle[k]);
      const own = Math.hypot(...d);
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let c = -2; c <= 2; c++) expect(Math.hypot(...d.map((v, k) => v + a * box[k] + b * box[3 + k] + c * box[6 + k]))).toBeGreaterThan(own - 1e-3);
      // It is still an image of the same place
      const back = [0, 1, 2].map((k) => out[3 * i + k] - x[3 * i + k] - [0.7, -0.4, 1.1][k]);
      const nz = back[2] / box[8];
      const ny = (back[1] - nz * box[7]) / box[4];
      const nx = (back[0] - ny * box[3] - nz * box[6]) / box[0];
      for (const turns of [nx, ny, nz]) expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-3);
    }
  });
  it("brings a slab at the wall to the middle, but leaves its own plane alone", () => {
    // Evenly spread in x and y, between z = 2.8 and 0.2
    const x = new Float32Array(Array.from({ length: 900 }, (_, i) => [(i % 30) / 10, Math.floor(i / 30) / 10, (2.8 + ((i * 37) % 40) / 100) % 3]).flat());
    let offset: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < 200; i++) offset = recentre(x, Int32Array.from({ length: 900 }, (_, k) => k), cube(3), offset, 0.1);
    expect(offset[0]).toBe(0);
    expect(offset[1]).toBe(0);
    expect(Math.abs(offset[2])).toBeCloseTo(1.5, 1);
  });
  it("follows softly, but jumps through a wall", () => {
    const shown = new Float32Array([1, 1, 1, 0.1, 1, 1]);
    follow(shown, new Float32Array([1.2, 1, 1, 2.9, 1, 1]), cube(3), 0.5);
    expect(shown[0]).toBeCloseTo(1.1, 5);
    expect(shown[3]).toBeCloseTo(2.9, 5);
  });
});

describe("neighbours", () => {
  it("finds the same pairs as looking at every pair, in straight and skewed boxes, small and large", () => {
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const box of [cube(2.6), cube(1.3), [3, 0, 0, 0, 3, 0, 1.5, 1.5, 2.121], [2, 0, 0, 0.6, 1.9, 0, -0.7, 0.5, 1.7]]) {
      const n = 60;
      const x = new Float32Array(3 * n).map(() => random() * 6 - 2);
      const atoms = Array.from({ length: n }, (_, i) => i);
      const cutoff = 0.6;
      const grid = new Grid(x, atoms, box, cutoff);
      for (const i of atoms) {
        const found = new Set<number>();
        grid.near(x, i, (k) => void found.add(k));
        const expected = new Set<number>();
        for (const j of atoms)
          for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) for (let c = -4; c <= 4; c++) {
            const d = [0, 1, 2].map((k) => x[3 * j + k] - x[3 * i + k] + a * box[k] + b * box[3 + k] + c * box[6 + k]);
            if (Math.hypot(...d) <= cutoff) expected.add(j);
          }
        expect([...found].sort((p, q) => p - q)).toEqual([...expected].sort((p, q) => p - q));
      }
    }
  });
  it("counts clumps through the walls of the box", () => {
    const system = expand(run([bead], [[0, 5]]));
    const x = new Float32Array([0.1, 1, 1, 2.8, 1, 1, 1.5, 1, 1, 1.5, 1.4, 1, 1.5, 2.6, 2]);
    expect(findClumps(x, cube(3), system, [0, 1, 2, 3, 4], 0.5)).toEqual({ count: 3, largest: 2, molecules: 5 });
  });
  it("gives the share of oil that touches water", () => {
    const x = new Float32Array([0, 0, 0, 1, 0, 0, 0.3, 0, 0]);
    expect(shareTouching(x, cube(3), [0, 1], [2], 0.5)).toBe(0.5);
    expect(shareTouching(x, cube(3), [], [2], 0.5)).toBe(0);
  });
});

describe("pick", () => {
  const positions = new Float32Array([0, 0, 5, 0, 0, 3, 0.4, 0, 3]);
  const radii = new Float32Array([0.2, 0.2, 0.2]);
  it("takes the nearest sphere on the ray", () => expect(pick([0, 0, 0], [0, 0, 1], positions, radii, 0)).toEqual({ atom: 1, distance: expect.closeTo(2.8, 5) }));
  it("ignores hidden ones", () => expect(pick([0, 0, 0], [0, 0, 1], positions, new Float32Array([0.2, 0, 0]), 0)?.atom).toBe(0));
  it("forgives a near miss only within the slack", () => {
    const direction: [number, number, number] = [-0.09, 0, Math.sqrt(1 - 0.09 ** 2)];
    expect(pick([0, 0, 0], direction, positions, radii, 0)).toBeNull();
    expect(pick([0, 0, 0], direction, positions, radii, 0.05)?.atom).toBe(1);
  });
});

describe("what is counted", () => {
  const lipid: MoleculeType = { name: "LIP", residues: [["LIP", 1]], atoms: [["PO4", "Q5", 0, -1, 72, 0], ["C1A", "C1", 0, 0, 72, 0], ["C2A", "C1", 0, 0, 72, 0]], bonds: [0, 1, 1, 2] };
  it("counts clumps by their oily beads and how many of those touch water", () => {
    const system = expand(run([lipid, bead], [[0, 2], [1, 1]]));
    expect([...anchorAtoms(system)]).toEqual([1, 2, 4, 5]);
    const x = new Float32Array([1, 1, 1, 1, 1, 1.4, 1, 1, 1.8, 1, 1, 3.2, 1, 1, 2.7, 1, 1, 2.3, 1, 1.4, 1.4]);
    const [clumps, touching] = together(clumping(system, "a"), wetTails(system, "b"))(x, cube(5));
    expect(clumps.value).toBe(1);
    expect(touching).toMatchObject({ value: 0.5, text: "50 %" });
  });
  it("counts the guests between the phosphates, also when the membrane lies across the wall", () => {
    const system = expand(run([lipid, oil], [[0, 2], [1, 2]]));
    for (const shift of [0, 2.4]) {
      const x = new Float32Array([1, 1, 1, 1, 1, 1.5, 1, 1, 2, 1, 1, 4, 1, 1, 3.5, 1, 1, 3, 2, 2, 2.4, 2, 2, 2.6, 3, 3, 4.6, 3, 3, 4.8].map((v, i) => (i % 3 === 2 ? (v + shift) % 5 : v)));
      expect(entering(system, "HEX")(x, cube(5))[0]).toMatchObject({ value: 1, text: "1 of 2" });
    }
    expect(() => entering(system, "XYZ")).toThrow("no XYZ");
  });
  it("tells the direction through the wall of a skewed box", () => {
    const box = [3, 0, 0, 0, 3, 0, 1.5, 1.5, 2.121];
    const x = new Float32Array([1, 1, 0.1, 2.5, 2.5, 2.021]);
    direction(x, box, 0, 1).forEach((v, i) => expect(v).toBeCloseTo([0, 0, -1][i], 5));
  });
  it("knows a diamond-like lattice for ice and a random box for water", () => {
    const system = expand(run([{ ...water, atoms: [water.atoms[0]], bonds: [] }], [[0, 216]]));
    const a = 0.636;
    const lattice: number[] = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) for (const [p, q, r] of [[0, 0, 0], [0, 2, 2], [2, 0, 2], [2, 2, 0], [1, 1, 1], [1, 3, 3], [3, 1, 3], [3, 3, 1]]) lattice.push((i + p / 4) * a, (j + q / 4) * a, (k + r / 4) * a);
    expect(iceLeft(system)(new Float32Array(lattice), cube(3 * a))[0].value).toBe(1);
    let seed = 5;
    const random = new Float32Array(648).map(() => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 3 * a);
    expect(iceLeft(system)(random, cube(3 * a))[0].value).toBe(0);
    // Half of it molten: what counts is the share of what was ice in the first picture
    const measure = iceLeft(system);
    measure(new Float32Array(lattice), cube(3 * a));
    const left = measure(new Float32Array(lattice.map((v, i) => (i < 324 ? random[i] : v))), cube(3 * a))[0].value;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(0.5);
  });
  it("finds the largest eigenvalue of a symmetric matrix", () => {
    // Seven digits: where two eigenvalues meet, the arc cosine has no more
    expect(largestEigenvalue([1, 5, -2, 0, 0, 0])).toBeCloseTo(5, 7);
    expect(largestEigenvalue([2, 2, 3, 1, 0, 0])).toBeCloseTo(3, 7);
    expect(largestEigenvalue([1, 1, 1, 1, 1, 1])).toBeCloseTo(3, 7); // all ones
    expect(largestEigenvalue([4, 4, 4, 0, 0, 0])).toBe(4);
  });
  it("sees lipids stand side by side, head up or head down, and lie at random", () => {
    const system = expand(run([lipid, bead], [[0, 400], [1, 1]]));
    const x = new Float32Array(3 * system.numAtoms);
    const place = (direction: (m: number) => number[]) => {
      for (let m = 0; m < 400; m++) for (let i = 0; i < 3; i++) for (let d = 0; d < 3; d++) x[9 * m + 3 * i + d] = m * 0.1 + 0.4 * i * direction(m)[d];
      return linedUp(system)(x, cube(5))[0].value;
    };
    expect(place((m) => [0.6, 0, 0.8].map((v) => (m % 2 ? v : -v)))).toBeCloseTo(1, 5);
    // Evenly over the sphere
    expect(place((m) => { const z = 1 - (2 * m + 1) / 400; const r = Math.sqrt(1 - z * z); return [r * Math.cos(2.399963 * m), r * Math.sin(2.399963 * m), z]; })).toBeLessThan(0.02);
    expect(() => linedUp(expand(run([oil], [[0, 2]])))).toThrow("no molecules with a head");
  });
  it("finds the water in a tube, whichever way the tube lies", () => {
    const tube: MoleculeType = { name: "CNT", residues: [["CNT", 1]], atoms: Array.from({ length: 48 }, () => ["C", "CA", 0, 0, 12.01, 6]), bonds: [] };
    const system = expand(run([tube, water], [[0, 1], [1, 4]]));
    // Twelve rings of four atoms, 1.1 nm long in all, along the first direction
    const ring = Array.from({ length: 48 }, (_, i) => [0.1 * Math.floor(i / 4) - 0.55, 0.4 * Math.cos((i * Math.PI) / 2), 0.4 * Math.sin((i * Math.PI) / 2)]);
    const waters = [[0, 0.05, 0], [0.5, 0, -0.1], [0.7, 0, 0], [0, 1, 0]].flatMap((v) => [v, v, v]);
    for (const turn of [(v: number[]) => v, ([a, b, c]: number[]) => [b, c, a], ([a, b, c]: number[]) => [0.6 * a - 0.8 * b, 0.8 * a + 0.6 * b, c]]) {
      const x = new Float32Array([...ring, ...waters].flatMap((v) => turn(v).map((w) => w + 1.5)));
      const inside = insideTube(system);
      expect(inside.atoms(x, cube(3))).toEqual([48, 51]);
      expect(inside.measure(x, cube(3))[0].value).toBe(2);
    }
  });
  it("counts the hydrogen bonds of a chain and its length", () => {
    const residue = (r: number): MoleculeType["atoms"] => [["N", "N", r, 0, 14, 7], ["CA", "CT", r, 0, 12, 6], ["C", "C", r, 0, 12, 6], ["O", "O", r, 0, 16, 8]];
    const chain: MoleculeType = { name: "P", residues: [0, 1, 2, 3, 4].map((r) => ["ALA", r]), atoms: [0, 1, 2, 3, 4].flatMap(residue), bonds: [0, 1, 1, 2, 2, 3, 2, 4, 4, 5, 5, 6, 6, 7, 6, 8, 8, 9, 9, 10, 10, 11, 10, 12, 12, 13, 13, 14, 14, 15, 14, 16, 16, 17, 17, 18, 18, 19] };
    const system = expand(run([chain], [[0, 1]]));
    const x = new Float32Array(60).map((_, i) => (i % 3 === 0 ? 0.3 * Math.floor(i / 3) : 0));
    // The N of the last residue next to the O of the first
    x.set([x[9], 0.29, 0], 48);
    const [bonds, length] = folding(system)(x, cube(9));
    expect(bonds.value).toBe(1);
    expect(length.value).toBeCloseTo(0.3 * 16, 4);
  });
});
