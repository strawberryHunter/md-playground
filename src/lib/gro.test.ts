import { describe, expect, it } from "vitest";
import type { MoleculeType } from "../sim/protocol";
import { readGro, writeGro } from "./gro";
import { expand } from "./topology";

const water: MoleculeType = { name: "SOL", residues: [["SOL", 1]], atoms: [["OW", "OW", 0, -0.834, 16, 8], ["HW1", "HW", 0, 0.417, 1.008, 1], ["HW2", "HW", 0, 0.417, 1.008, 1]], bonds: [0, 1, 0, 2] };
const chain: MoleculeType = { name: "Protein", residues: [["GLY", 7], ["ALA", 8]], atoms: [["CA", "CT", 0, 0, 12, 6], ["CA", "CT", 1, 0, 12, 6]], bonds: [0, 1] };
const system = expand({ timeStep: 0.002, dynamics: true, constantPressure: false, numAtoms: 8, temperatures: [300], types: [chain, water], blocks: [[0, 1], [1, 2]] });
const positions = Float32Array.from({ length: 24 }, (_, i) => i / 8 - 0.5);

describe(".gro files", () => {
  it("come back as they were written", () => {
    const text = writeGro("Chain in\nwater", system, positions, [3, 0, 0, 0, 3.5, 0, 0, 0, 4]);
    expect(text.split("\n")[2]).toBe("    7GLY     CA    1  -0.500  -0.375  -0.250");
    const back = readGro(text);
    expect(back.title).toBe("Chain in water");
    expect(back.atoms.map(([number, residue, name]) => `${number}${residue}-${name}`)).toEqual(["7GLY-CA", "8ALA-CA", "3SOL-OW", "3SOL-HW1", "3SOL-HW2", "4SOL-OW", "4SOL-HW1", "4SOL-HW2"]);
    back.positions.forEach((v, i) => expect(v).toBeCloseTo(positions[i], 3));
    expect(back.box).toEqual([3, 3.5, 4]);
  });
  it("write a skewed box in the order of GROMACS", () => {
    const text = writeGro("x", system, positions, [3, 0, 0, 0, 3, 0, 1.5, 1.25, 2.121]);
    expect(readGro(text).box).toEqual([3, 3, 2.121, 0, 0, 0, 0, 1.5, 1.25]);
  });
  it("may have more decimals", () => {
    expect([...readGro("a\n1\n    1W        W    1   1.23456  -2.50000   0.00001\n 5 5 5\n").positions]).toEqual([1.23456, -2.5, 0.00001].map(Math.fround));
  });
  it("say what is wrong with them", () => {
    expect(() => readGro("a\nb\n")).toThrow("number of atoms");
    expect(() => readGro("a\n5\n    1W        W    1   1.000   1.000   1.000\n 5 5 5\n")).toThrow("says 5 atoms");
  });
});
