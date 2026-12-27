import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atomsIn } from "./tpr";

describe("atomsIn", () => {
  it("reads the number of atoms of the scenes", () => {
    // The numbers that gmx dump gives
    expect(atomsIn(new Uint8Array(readFileSync("public/scenes/membrane.tpr")))).toBe(2816);
    expect(atomsIn(new Uint8Array(readFileSync("public/scenes/protein.tpr")))).toBe(5917);
    expect(atomsIn(new Uint8Array(readFileSync("public/scenes/ice.tpr")))).toBe(2304);
  });
  it("refuses other files", () => {
    expect(() => atomsIn(new TextEncoder().encode("ATOM      1  N   MET A   1"))).toThrow("not a .tpr");
    expect(() => atomsIn(new Uint8Array(500))).toThrow("not a .tpr");
  });
});
