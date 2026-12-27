import { describe, expect, it } from "vitest";
import type { Found, Molecule } from "./sim/inputs";
import { isCode, usualCopies, whyItStopped } from "./yours";

const molecule = (beads: number): Molecule => ({ name: "A", residue: "A", beads, charge: 0 });

describe("usualCopies", () => {
  it("puts about a dozen small molecules next to a membrane, and one large one", () => {
    expect([1, 6, 13, 400].map((beads) => usualCopies(molecule(beads), "membrane"))).toEqual([16, 12, 6, 1]);
  });
  it("puts enough of them in water to make a clump", () => {
    expect([1, 6, 400].map((beads) => usualCopies(molecule(beads), "water"))).toEqual([140, 70, 4]);
  });
});

describe("isCode", () => {
  it("knows a PDB code from the name of a scene", () => expect(["1UBQ", "1ubq", "membrane", "ice", "UBQ1", ""].map(isCode)).toEqual([true, true, false, false, false, false]));
});

describe("whyItStopped", () => {
  const beads = (itp: string): { found: Found } => ({ found: { is: "beads", name: "ibuprofen", gro: "", itp, molecule: molecule(6) } });
  const lincs = "Step 23, time 0.46 (ps)  LINCS WARNING";
  it("blames six constraints between four beads", () => {
    const why = whyItStopped(beads("[ constraints ]\n2 3 1 0.3\n2 5 1 0.3\n3 4 1 0.3\n4 5 1 0.3\n2 4 1 0.6\n5 3 1 0.3"), "moved", lincs);
    expect(why.title).toBe("The model of ibuprofen is not stable");
    expect(why.message).toContain("the beads 2, 3, 4, 5 are constraints");
  });
  it("does not blame them when there are none", () => expect(whyItStopped(beads("[ bonds ]\n1 2 1 0.3 90000"), "moved", lincs).message).toContain("stiffest bonds"));
  it("passes on what GROMACS says about anything else", () => {
    expect(whyItStopped(beads(""), "Out of memory", "")).toEqual({ title: "The run stopped", message: "Out of memory" });
    expect(whyItStopped({}, "One or more atoms moved too far", lincs).title).toBe("The run stopped");
  });
});
