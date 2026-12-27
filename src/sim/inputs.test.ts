import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { indexOf } from "./build";
import { fourInSix, readMolecule, sortOut } from "./inputs";
import { option, withOptions } from "./mdp";
import { cleanPdb } from "./pdb";

const itp = `;;;;;; CAFF
[ moleculetype ]
; molname    nrexcl
  CAFF       1

[ atoms ]
; nr type resnr residue atom cgnr charge mass
   1  TN1    1   CAFF  R1      1    0.5    63.0
   2  SQ5n   1   CAFF  R2      2   -1.0     0.0 ; charged
#ifdef FLEXIBLE
[ bonds ]
#endif
`;

describe("what was opened", () => {
  const u = strToU8;
  it("reads a molecule of beads", () => {
    expect(readMolecule(itp)).toEqual({ name: "CAFF", residue: "CAFF", beads: 2, charge: -0.5 });
    expect(() => readMolecule(itp + itp)).toThrow("more than one molecule");
    expect(() => readMolecule("[ atomtypes ]\n")).toThrow("no [ moleculetype ]");
  });
  it("finds Barback's molecule in its zip file", () => {
    const zip = zipSync({ "caffeine_cg.itp": u(itp), "caffeine_cg.gro": u("x\n"), "caffeine_mapping.map": u("") });
    expect(sortOut({ "caffeine.zip": zip })).toMatchObject({ is: "beads", name: "caffeine", gro: "x\n", molecule: { name: "CAFF" } });
  });
  it("goes on with a run that was saved here", () => {
    const zip = zipSync({ "README.txt": u("x"), "run.tpr": u("t"), "run.cpt": u("c"), "topol.top": u("p"), "run.gro": u("g") });
    const found = sortOut({ "melt-the-ice.zip": zip });
    expect(found).toMatchObject({ is: "run", name: "melt-the-ice" });
    expect(found.is === "run" && found.checkpoint).toEqual(u("c"));
  });
  it("tells proteins from complete systems and says what is missing", () => {
    expect(sortOut({ "1ubq.pdb": u("ATOM") })).toMatchObject({ is: "protein", name: "1ubq" });
    expect(sortOut({ "conf.gro": u("g"), "topol.top": u("t"), "md.mdp": u("m") })).toMatchObject({ is: "system", name: "conf", gro: "conf.gro" });
    expect(() => sortOut({ "a.gro": u("g") })).toThrow("a .gro file needs its .itp or .top");
    expect(() => sortOut({ "a.itp": u(itp) })).toThrow("needs a .gro");
    expect(() => sortOut({ "notes.docx": u("") })).toThrow("notes.docx cannot be run here. Open a protein (.pdb)");
  });
});

describe(".mdp files", () => {
  const mdp = "; run\nintegrator = md ; leap-frog\nTau_T = 0.5\ntau-t = 0.6\nnsteps=-1\n";
  it("change where the option stands, however it is spelled, and keep comments", () => {
    expect(withOptions(mdp, { integrator: "steep", "tau-t": 2, nsteps: null, pcoupl: "C-rescale" })).toBe("; run\nintegrator = steep ; leap-frog\nTau_T = 2\npcoupl          = C-rescale\n");
    expect(option(mdp, "tau_t")).toBe("0.5");
    expect(option(mdp, "dt")).toBeNull();
  });
});

describe("index files", () => {
  it("list the atoms of a residue in one group", () => {
    const gro = `x\n17\n    1ALA     CA    1   0.000   0.000   0.000\n${Array.from({ length: 16 }, (_, i) => `    2SOL     OW${String(i + 2).padStart(5)}   0.000   0.000   0.000`).join("\n")}\n 1 1 1`;
    expect(indexOf(gro + "\n", "SOL")).toBe("[ SOL ]\n2 3 4 5 6 7 8 9 10 11 12 13 14 15 16\n17\n");
    expect(() => indexOf(gro, "NA")).toThrow("no NA");
  });
});

describe("cleaning a PDB file", () => {
  const atom = (name: string, residue: string, number: number | string, x: number, { chain = "A", record = "ATOM  ", alt = " ", element = name[0] } = {}) =>
    `${record}${"1".padStart(5)} ${(name.length > 3 ? name : ` ${name}`).padEnd(4)}${alt}${residue.padEnd(3)} ${chain}${String(number).padStart(4)}    ${x.toFixed(3).padStart(8)}${"0.000".padStart(8)}${"0.000".padStart(8)}  1.00 10.00          ${element.padStart(2)}`;
  // Residues along x; C of one is 1.3 Å from N of the next
  const residue = (name: string, number: number, extra: string[] = [], options = {}) => ["N", "CA", "C", "O", ...extra].map((a, i) => atom(a, name, number, number * 3.8 + [0, 1.2, 2.5, 2.6][Math.min(i, 3)], options));

  it("keeps a good chain as it is, without hydrogens and water", () => {
    const { pdb, residues, chains, remarks } = cleanPdb([...residue("GLY", 1), atom("HA2", "GLY", 1, 4, { element: "H" }), ...residue("ALA", 2, ["CB"]), "TER", atom("O", "HOH", 101, 0, { record: "HETATM" })].join("\n"));
    expect([residues, chains]).toEqual([2, 1]);
    expect(pdb.split("\n").filter((l) => l.startsWith("ATOM"))).toHaveLength(9);
    expect(pdb.split("\n")[1]).toBe("ATOM      2  CA  GLY A   1       5.000   0.000   0.000  1.00  0.00           C");
    expect(remarks).toEqual(["Left out: 1 water molecule."]);
  });
  it("cuts the chain at a gap and starts another after TER", () => {
    const { pdb, chains, remarks } = cleanPdb([...residue("GLY", 1), ...residue("GLY", 2), ...residue("GLY", 7), "TER", ...residue("GLY", 8)].join("\n"));
    expect(chains).toBe(3);
    expect(pdb.match(/^TER$/gm)).toHaveLength(3);
    expect(remarks).toEqual(["The chain has 1 gap; the pieces end there."]);
  });
  it("shortens incomplete side chains and drops amino acids without a backbone", () => {
    const { pdb, residues, remarks } = cleanPdb([...residue("LYS", 1, ["CB", "CG"]), ...residue("SER", 2), atom("CA", "VAL", 3, 12)].join("\n"));
    expect(residues).toBe(2);
    expect(pdb).toContain(" CB  ALA A   1");
    expect(pdb).not.toContain(" CG ");
    expect(pdb).toContain(" CA  GLY A   2");
    expect(remarks).toEqual(["Side chains with missing atoms became alanine or glycine: LYS 1, SER 2.", "Left out for want of backbone atoms: VAL 3."]);
  });
  it("takes the first model, the first of several places, and methionine for selenomethionine", () => {
    const { pdb } = cleanPdb(["MODEL        1", ...residue("MSE", 1, ["CB", "CG", "SE", "CE"], { record: "HETATM" }), atom("CB", "MSE", 1, 99, { alt: "B", record: "HETATM" }), "ENDMDL", "MODEL        2", ...residue("GLY", 5), "ENDMDL"].join("\n"));
    expect(pdb).toContain(" SD  MET A   1");
    expect(pdb).not.toContain("99.000");
    expect(pdb).not.toContain("GLY");
  });
  it("takes the first of two amino acids that share one place", () => {
    const { pdb, residues, chains } = cleanPdb([...residue("GLY", 21), ...residue("PRO", 22, ["CB", "CG", "CD"], { alt: "A" }), ...residue("SER", 22, ["CB", "OG"], { alt: "B" }), ...residue("GLY", 23)].join("\n"));
    expect([residues, chains]).toEqual([3, 1]);
    expect(pdb).not.toContain("SER");
  });
  it("says so when there is no protein", () => {
    expect(() => cleanPdb(atom("P", "DA", 1, 0))).toThrow("no protein in this file");
    expect(() => cleanPdb(atom("CA", "ALA", 1, 0))).toThrow("backbone atoms");
  });
});

describe("fourInSix", () => {
  const itp = (pairs: string) => `[ moleculetype ]\nRING 1\n[ bonds ]\n1 2 1 0.25 17000\n[ constraints ]\n; i j funct length\n${pairs.split(" ").map((pair) => `  ${pair.replace("-", " ")} 1 0.300 ; mapped`).join("\n")}\n[ exclusions ]\n2 3 4 5`;
  it("finds four beads with all their distances fixed", () => expect(fourInSix(itp("2-3 2-5 3-4 4-5 2-4 5-3"))).toEqual([2, 3, 4, 5]));
  it("leaves a hinge with five alone", () => expect(fourInSix(itp("2-3 2-5 3-4 4-5 2-4"))).toBeNull());
  it("does not mind a molecule without constraints", () => expect(fourInSix("[ moleculetype ]\nA 1\n[ bonds ]\n1 2 1 0.3 5000")).toBeNull());
});
