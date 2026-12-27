/** Makes a PDB file fit for pdb2gmx: the first model, complete amino acids only, no gaps hidden inside a chain. */

const SIDE_CHAINS: Record<string, string> = {
  ALA: "CB", ARG: "CB CG CD NE CZ NH1 NH2", ASN: "CB CG OD1 ND2", ASP: "CB CG OD1 OD2", CYS: "CB SG", GLN: "CB CG CD OE1 NE2", GLU: "CB CG CD OE1 OE2",
  GLY: "", HIS: "CB CG ND1 CD2 CE1 NE2", ILE: "CB CG1 CG2 CD1", LEU: "CB CG CD1 CD2", LYS: "CB CG CD CE NZ", MET: "CB CG SD CE",
  PHE: "CB CG CD1 CD2 CE1 CE2 CZ", PRO: "CB CG CD", SER: "CB OG", THR: "CB OG1 CG2", TRP: "CB CG CD1 CD2 NE1 CE2 CE3 CZ2 CZ3 CH2",
  TYR: "CB CG CD1 CD2 CE1 CE2 CZ OH", VAL: "CB CG1 CG2",
};
/** Other names for the same amino acid. CYX becomes CYS because pdb2gmx finds the disulfide bonds itself. */
const ALIASES: Record<string, string> = { MSE: "MET", HSD: "HID", HSE: "HIE", HSP: "HIP", CYX: "CYS" };
/** States that Amber has as amino acids of their own, with the heavy atoms of the usual one. */
const STATES: Record<string, string> = { HID: "HIS", HIE: "HIS", HIP: "HIS", ASH: "ASP", GLH: "GLU", LYN: "LYS", CYM: "CYS" };
const WATER = new Set(["HOH", "WAT", "SOL", "TIP3", "TIP", "DOD"]);

export interface Cleaned {
  pdb: string;
  residues: number;
  /** pieces of chain, after the gaps were cut */
  chains: number;
  /** what the person should know, each a full sentence */
  remarks: string[];
}

interface Residue {
  name: string;
  chain: string;
  /** number and insertion code */
  number: string;
  /** atom name to position, Å */
  places: Map<string, [number, number, number]>;
  /** whether the file ends the chain before it */
  startsChain: boolean;
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const list = (names: string[], most = 4) => (names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.join(", "));
const heavyAtoms = (name: string) => SIDE_CHAINS[STATES[name] ?? name]?.split(" ").filter(Boolean);
const BACKBONE = ["N", "CA", "C", "O"];

function line(serial: number, atom: string, residue: string, from: Residue): string {
  // One-letter elements begin in the second of the four columns of the name
  const name = atom.length > 3 ? atom : ` ${atom}`;
  const place = from.places.get(atom)!.map((v) => v.toFixed(3).padStart(8)).join("");
  return `ATOM  ${String(serial % 100000).padStart(5)} ${name.padEnd(4)} ${residue.padEnd(3)} ${from.chain}${from.number}   ${place}  1.00  0.00          ${atom[0].padStart(2)}`;
}

export function cleanPdb(text: string): Cleaned {
  const residues: Residue[] = [];
  const others = new Map<string, Set<string>>();
  let water = 0;
  let current: Residue | null = null;
  let endedBefore = true;
  for (const record of text.split(/\r?\n/)) {
    if (record.startsWith("ENDMDL")) break;
    if (record.startsWith("TER")) endedBefore = true;
    if (!record.startsWith("ATOM  ") && !record.startsWith("HETATM")) continue;
    const written = record.slice(17, 21).trim();
    const name = ALIASES[written] ?? written;
    const chain = record[21] ?? " ";
    const number = record.slice(22, 27);
    let atom = record.slice(12, 16).trim();
    if (WATER.has(written)) {
      if (atom.startsWith("O")) water++;
      continue;
    }
    if (!heavyAtoms(name)) {
      others.set(written, (others.get(written) ?? new Set()).add(chain + number));
      continue;
    }
    const element = record.slice(76, 78).trim().toUpperCase();
    if (element === "H" || element === "D" || (element === "" && /^\d*[HD]/.test(atom))) continue;
    if (written === "MSE" && atom === "SE") atom = "SD";
    if (name === "ILE" && atom === "CD") atom = "CD1";
    if (!current || current.chain !== chain || current.number !== number) {
      current = { name, chain, number, places: new Map(), startsChain: endedBefore };
      endedBefore = false;
      residues.push(current);
    }
    // Of several places for one atom the first is taken, and of several amino acids in one place too
    if (current.name !== name || current.places.has(atom)) continue;
    const place = [record.slice(30, 38), record.slice(38, 46), record.slice(46, 54)].map((v) => (v.trim() === "" ? NaN : Number(v))) as [number, number, number];
    if (!place.every(Number.isFinite)) throw new Error(`This line of the PDB file has no position: "${record.trim()}"`);
    current.places.set(atom, place);
  }

  const lines: string[] = [];
  const dropped: string[] = [];
  const shortened: string[] = [];
  let before: Residue | null = null;
  let [serial, chains, gaps, kept] = [0, 0, 0, 0];
  let ended = false;
  for (const residue of residues) {
    ended ||= residue.startsChain;
    const label = `${residue.name} ${residue.number.trim()}`;
    if (!BACKBONE.every((atom) => residue.places.has(atom))) {
      dropped.push(label);
      continue;
    }
    const isNew: boolean = before === null || ended || before.chain !== residue.chain;
    const [c, n]: [number, number, number][] = [before?.places.get("C") ?? [0, 0, 0], residue.places.get("N")!];
    const isGap = !isNew && Math.hypot(c[0] - n[0], c[1] - n[1], c[2] - n[2]) > 2.5;
    if (isNew || isGap) {
      if (before) lines.push("TER");
      chains++;
    }
    if (isGap) gaps++;
    const side = heavyAtoms(residue.name)!;
    const isWhole = side.every((atom) => residue.places.has(atom));
    const hasBeta = residue.places.has("CB");
    if (!isWhole) shortened.push(label);
    const name = isWhole ? residue.name : hasBeta ? "ALA" : "GLY";
    const atoms = [...BACKBONE, ...(isWhole ? side : hasBeta ? ["CB"] : []), ...(residue.places.has("OXT") ? ["OXT"] : [])];
    for (const atom of atoms) lines.push(line(++serial, atom, name, residue));
    before = residue;
    ended = false;
    kept++;
  }
  if (kept === 0) throw new Error(residues.length > 0 ? "No amino acid in this file has all of its backbone atoms (N, CA, C, O)." : "There is no protein in this file. pdb2gmx with Amber14SB only knows the usual amino acids.");
  lines.push("TER", "END", "");

  const remarks: string[] = [];
  const rest = [...others].map(([name, all]) => (all.size > 1 ? `${all.size} ${name}` : name));
  if (water > 0) rest.push(plural(water, "water molecule"));
  if (rest.length > 0) remarks.push(`Left out: ${list(rest)}.`);
  if (gaps > 0) remarks.push(`The chain has ${plural(gaps, "gap")}; the pieces end there.`);
  if (shortened.length > 0) remarks.push(`Side chains with missing atoms became alanine or glycine: ${list(shortened)}.`);
  if (dropped.length > 0) remarks.push(`Left out for want of backbone atoms: ${list(dropped)}.`);
  return { pdb: lines.join("\n"), residues: kept, chains, remarks };
}
