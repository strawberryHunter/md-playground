import { describe, expect, it } from "vitest";
import type { MoleculeType, RunDescription } from "../sim/protocol";
import { palette } from "../theme";
import { between, draw, hasSolute, smooth, WaterInFocus } from "./look";
import { expand } from "./topology";

const water: MoleculeType = { name: "SOL", residues: [["SOL", 1]], atoms: [["OW", "OW", 0, -0.834, 16, 8], ["HW1", "HW", 0, 0.417, 1.008, 1], ["HW2", "HW", 0, 0.417, 1.008, 1]], bonds: [0, 1, 0, 2] };
const peptide: MoleculeType = {
  name: "Protein",
  residues: [["ALA", 1], ["ALA", 2], ["ALA", 3]],
  atoms: [0, 1, 2].flatMap((r): MoleculeType["atoms"] => [["N", "N", r, 0, 14, 7], ["CA", "CT", r, 0, 12, 6], ["C", "C", r, 0, 12, 6]]),
  bonds: [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8],
};
const run = (types: MoleculeType[], blocks: [number, number][]): RunDescription => ({ timeStep: 0.002, dynamics: true, constantPressure: false, numAtoms: blocks.reduce((sum, [t, n]) => sum + n * types[t].atoms.length, 0), temperatures: [300], types, blocks });

describe("draw", () => {
  const system = expand(run([peptide, water], [[0, 1], [1, 4]]));
  it("draws water as one soft disc per molecule and adds a tube along the backbone", () => {
    const { look, numPoints } = draw(system, palette(false), "mist");
    expect(look.mist).toHaveLength(4);
    expect(numPoints).toBe(21 + 13);
    expect(look.solid).toHaveLength(9 + 13);
    expect(look.bonds).toHaveLength(2 * (8 + 12));
    expect(look.bondRadii).toHaveLength(20);
    expect(look.radii).toHaveLength(numPoints);
  });
  it("hides water, or draws its atoms", () => {
    expect(draw(system, palette(false), "hidden").look.mist).toHaveLength(0);
    const solid = draw(system, palette(true), "solid").look;
    expect(solid.solid).toHaveLength(9 + 13 + 12);
    expect(solid.bonds).toHaveLength(2 * (8 + 12 + 8));
  });
  it("turns everything pale but the guest and the water", () => {
    const [plain, guest] = [undefined, "SOL"].map((name) => draw(system, palette(false), "solid", name).look.colors);
    const away = (atom: number) => Math.hypot(...[0, 1, 2].map((d) => plain[3 * atom + d] - guest[3 * atom + d]));
    expect(away(0)).toBeGreaterThan(0.1);
    expect(away(9)).toBe(0);
    const kept = draw(system, palette(false), "solid", "Protein").look.colors;
    expect([...kept.slice(0, 27)]).toEqual([...plain.slice(0, 27)]);
  });
  it("knows a box with nothing but water", () => {
    expect(hasSolute(system)).toBe(true);
    expect(hasSolute(expand(run([water], [[0, 3]])))).toBe(false);
  });
});

describe("smooth", () => {
  it("goes through every atom", () => {
    const points = new Float32Array(3 * (3 + 13));
    points.set([0, 0, 0, 1, 1, 0, 2, 0, 0]);
    smooth(points, [0, 1, 2], 3);
    const at = (i: number) => [...points.slice(3 * (3 + i), 3 * (3 + i) + 3)];
    expect([at(0), at(6), at(12)]).toEqual([[0, 0, 0], [1, 1, 0], [2, 0, 0]]);
  });
});

describe("between", () => {
  it("mixes the neighbours on a scale", () => expect(between([[0, 0, 0], [1, 0, 0], [1, 1, 0]], 0.75)).toEqual([1, 0.5, 0]));
});

describe("WaterInFocus", () => {
  it("draws the chosen molecules whole, and gives them back their soft look afterwards", () => {
    const system = expand(run([peptide, water], [[0, 1], [1, 4]]));
    const figure = draw(system, palette(false), "mist");
    const before = figure.look.radii.slice();
    const focus = new WaterInFocus(system, figure, palette(false));
    const extra = focus.set([12]);
    expect([...extra!.atoms]).toEqual([12, 13, 14]);
    expect([...extra!.bonds]).toEqual([12, 13, 12, 14]);
    expect(figure.look.radii[12]).toBeGreaterThan(before[12]);
    expect(focus.set([12])).toBeNull();
    expect(focus.set([])!.atoms).toHaveLength(0);
    expect(figure.look.radii[12]).toBeCloseTo(before[12], 6);
  });
});
