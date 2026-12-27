/** Makes a run input file from what a person brings, with the tools of GROMACS itself, in the browser. */
import { unzipSync } from "fflate";
import atomsRelax from "../../scenes/atoms-relax.mdp?raw";
import beadsRelax from "../../scenes/beads-relax.mdp?raw";
import membraneRun from "../../scenes/enter/run.mdp?raw";
import waterRun from "../../scenes/oil/run.mdp?raw";
import proteinRun from "../../scenes/protein/run.mdp?raw";
import { Command, download, unzip } from "./engine";
import type { Found, Molecule } from "./inputs";
import { withOptions } from "./mdp";
import { cleanPdb } from "./pdb";
import type { Files } from "./protocol";

export interface Built {
  tpr: Uint8Array;
  /** what it was made from, to be saved with the run */
  sources: Files;
  /** what is in the box, without a full stop */
  summary: string;
  /** what the person should know about it, full sentences */
  remarks: string[];
}

export type Say = (text: string) => void;
export type Surroundings = "membrane" | "water";

/** More would take the browser minutes to start and give a slide show. */
const MOST_ATOMS = 150_000;

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const address = (path: string) => new URL(path, document.baseURI).href;

async function gmx(args: string[], files: Files, wanted: string[], data: Files): Promise<Files> {
  const outcome = await new Command(args, files, { wanted, data }).done;
  const missing = wanted.find((name) => !name.endsWith("*") && !outcome.files[name]);
  if (missing) throw new Error(`gmx ${args[0]} wrote no ${missing}`);
  return outcome.files;
}

/** A failed download must be tried again the next time. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | null = null;
  return () => (made ??= load().catch((error: unknown) => {
    made = null;
    throw error;
  }));
}

/** Amber14SB and the small tables that pdb2gmx, solvate and grompp look things up in. */
const amberFiles = once(async (): Promise<Files> => unzipSync(new Uint8Array(await download(address("forcefields/gromacs-top.zip")))));
const MARTINI = ["martini_v3.0.0.itp.gz", "martini_v3.0.0_solvents_v1.itp", "martini_v3.0.0_ions_v1.itp", "martini_v3.0.0_phospholipids_v1.itp"];
const SMALL_MOLECULES = "martini_v3.0.0_small_molecules_v2.itp";
const martiniFile = async (name: string) => new Uint8Array(await unzip(await download(address(`forcefields/martini3/${name}`))));
const martiniFiles = once(async (): Promise<Files> => {
  const contents = await Promise.all(MARTINI.map(martiniFile));
  return Object.fromEntries(MARTINI.map((name, i) => [name.replace(/\.gz$/, ""), contents[i]]));
});
const part = async (name: string) => new Uint8Array(await unzip(await download(address(`parts/${name}.gro.gz`))));

/** The numbers of all atoms of a residue, as an index file with one group: the tools then ask nothing. */
export function indexOf(gro: string, residue: string): string {
  const numbers: number[] = [];
  gro.split("\n").slice(2, -1).forEach((line, i) => line.slice(5, 10).trim() === residue && numbers.push(i + 1));
  if (numbers.length === 0) throw new Error(`there is no ${residue} in the box`);
  const lines: string[] = [];
  for (let i = 0; i < numbers.length; i += 15) lines.push(numbers.slice(i, i + 15).join(" "));
  return `[ ${residue} ]\n${lines.join("\n")}\n`;
}

const count = (gro: string) => Number(gro.slice(0, 400).split("\n")[1]).toLocaleString("en-US");
const countOf = (gro: string, residue: string) => gro.split("\n").slice(2, -1).filter((line) => line.slice(5, 10).trim() === residue).length;

async function relaxAndFinish(files: Files, relax: string, run: string, data: Files, say: Say): Promise<Uint8Array> {
  say("Letting it relax");
  const { "relax.tpr": relaxTpr } = await gmx(["grompp", "-f", "relax.mdp", "-c", "start.gro", "-p", "topol.top", "-o", "relax.tpr", "-maxwarn", "1"], { ...files, "relax.mdp": bytes(relax) }, ["relax.tpr"], data);
  const { "relax.gro": relaxed } = await gmx(["mdrun", "-deffnm", "relax"], { "relax.tpr": relaxTpr }, ["relax.gro"], {});
  say("Starting");
  const { "run.tpr": tpr } = await gmx(["grompp", "-f", "run.mdp", "-c", "relax.gro", "-p", "topol.top", "-o", "run.tpr"], { ...files, "relax.gro": relaxed, "run.mdp": bytes(run) }, ["run.tpr"], data);
  return tpr;
}

export async function buildProtein(pdb: string, say: Say): Promise<Built> {
  const clean = cleanPdb(pdb);
  say("Adding hydrogens");
  const data = await amberFiles();
  const bare = await gmx(["pdb2gmx", "-f", "protein.pdb", "-ff", "amber14sb", "-water", "tip3p", "-ignh", "-o", "bare.gro"], { "protein.pdb": bytes(clean.pdb) }, ["bare.gro", "topol.top", "topol_*", "posre*"], data);
  const { "bare.gro": bareGro, ...topology } = bare;
  say("Filling the box with water");
  const { "box.gro": box } = await gmx(["editconf", "-f", "bare.gro", "-bt", "dodecahedron", "-d", "1.0", "-o", "box.gro"], { "bare.gro": bareGro }, ["box.gro"], data);
  const wet = await gmx(["solvate", "-cp", "box.gro", "-cs", "spc216.gro", "-p", "topol.top", "-o", "wet.gro"], { "box.gro": box, "topol.top": topology["topol.top"] }, ["wet.gro", "topol.top"], data);
  const atoms = Number(text(wet["wet.gro"].subarray(0, 400)).split("\n")[1]);
  if (atoms > MOST_ATOMS) throw new Error(`This protein needs a box of ${atoms.toLocaleString("en-US")} atoms, which is too much for a browser. Try one with fewer amino acids; this one has ${clean.residues}.`);
  say(`Adding salt to ${atoms.toLocaleString("en-US")} atoms`);
  const relax = withOptions(atomsRelax, { emtol: 1000, nsteps: 1000 });
  const { "ions.tpr": ions } = await gmx(["grompp", "-f", "relax.mdp", "-c", "wet.gro", "-p", "topol.top", "-o", "ions.tpr", "-maxwarn", "1"], { ...topology, ...wet, "relax.mdp": bytes(relax) }, ["ions.tpr"], data);
  const salted = await gmx(["genion", "-s", "ions.tpr", "-n", "water.ndx", "-p", "topol.top", "-neutral", "-conc", "0.1", "-seed", "7", "-o", "start.gro"], { "ions.tpr": ions, "water.ndx": bytes(indexOf(text(wet["wet.gro"]), "SOL")), "topol.top": wet["topol.top"] }, ["start.gro", "topol.top"], data);
  // It has not been at 1 bar yet, so the box may change. For the 142 K see scenes/build.sh.
  const run = withOptions(proteinRun, { continuation: null, "gen-vel": "yes", "gen-temp": 142, "gen-seed": 7, pcoupl: "C-rescale", "tau-p": 2, compressibility: "4.5e-5", "ref-p": 1 });
  const files = { ...topology, ...salted };
  const tpr = await relaxAndFinish(files, relax, run, data, say);
  const summary = `${clean.residues} amino acids${clean.chains > 1 ? ` in ${clean.chains} pieces` : ""} in salt water, ${count(text(files["start.gro"]))} atoms`;
  return { tpr, sources: { "protein.pdb": bytes(clean.pdb), "run.mdp": bytes(run), ...files }, summary, remarks: clean.remarks };
}

/** Copies of one molecule of beads, in water or next to a membrane. `guest` is the name of the molecules in the topology. */
export async function buildBeads(found: { itp: string; gro: string; molecule: Molecule }, surroundings: Surroundings, copies: number, say: Say): Promise<Built & { guest: string }> {
  const [martini, amber] = [await martiniFiles(), await amberFiles()];
  let { itp, molecule } = found;
  // A molecule that has the name of one in Martini's own files would be defined twice
  const taken = Object.values(martini).some((file) => file.length < 1e6 && new RegExp(`^\\s*${molecule.name.replace(/[^\w]/g, "\\$&")}\\s+\\d+\\s*(;.*)?$`, "m").test(text(file)));
  if (taken) {
    const name = `${molecule.name}_`;
    itp = itp.replace(/(\[\s*moleculetype\s*\](?:\s*;[^\n]*\n|\s*\n)*\s*)\S+/, `$1${name}`);
    molecule = { ...molecule, name };
  }
  const given = { "molecule.gro": bytes(found.gro) };
  say(surroundings === "membrane" ? "Putting the molecules next to a membrane" : "Mixing the molecules with water");
  const data = { ...martini, "residuetypes.dat": amber["residuetypes.dat"] };
  let start: Uint8Array;
  if (surroundings === "membrane") {
    ({ "start.gro": start } = await gmx(["insert-molecules", "-ci", "molecule.gro", "-nmol", String(copies), "-f", "membrane.gro", "-replace", "W", "-radius", "0.2", "-try", "2000", "-seed", "7", "-o", "start.gro"], { ...given, "membrane.gro": await part("membrane") }, ["start.gro"], amber));
  } else {
    // About three thousand beads
    const { "mixed.gro": mixed } = await gmx(["insert-molecules", "-ci", "molecule.gro", "-nmol", String(copies), "-box", "7.2", "7.2", "7.2", "-radius", "0.2", "-try", "2000", "-seed", "7", "-o", "mixed.gro"], given, ["mixed.gro"], amber);
    ({ "start.gro": start } = await gmx(["solvate", "-cp", "mixed.gro", "-cs", "water-beads.gro", "-radius", "0.21", "-o", "start.gro"], { "mixed.gro": mixed, "water-beads.gro": await part("water-beads") }, ["start.gro"], amber));
  }
  const gro = text(start);
  const placed = countOf(gro, molecule.residue) / molecule.beads;
  if (!Number.isInteger(placed)) throw new Error(`The .gro and the .itp file do not belong together: ${countOf(gro, molecule.residue)} beads named ${molecule.residue} cannot be molecules of ${molecule.beads}.`);
  if (placed === 0) throw new Error("Not one copy of the molecule fits into the box.");
  const include = [...Object.keys(martini), "molecule.itp"].map((name) => `#include "${name}"`);
  const water = ["W", countOf(gro, "W")];
  const mine = [molecule.name, placed];
  // In the order of the file
  const order = surroundings === "membrane" ? [["DPPC", 128], water, mine] : [mine, water];
  let files: Files = {
    "molecule.itp": bytes(itp),
    "topol.top": bytes(`${include.join("\n")}\n\n[ system ]\n${found.molecule.name} ${surroundings === "membrane" ? "next to a membrane" : "in water"}\n\n[ molecules ]\n${order.map((row) => row.join(" ")).join("\n")}\n`),
    "start.gro": start,
  };
  // Some models have softer bonds in place of their constraints for this
  const relax = /\bFLEXIBLE\b/.test(itp) ? withOptions(beadsRelax, { define: "-DFLEXIBLE" }) : beadsRelax;
  if (Math.abs(molecule.charge * placed) > 0.01) {
    say("Adding ions");
    const { "ions.tpr": ions } = await gmx(["grompp", "-f", "relax.mdp", "-c", "start.gro", "-p", "topol.top", "-o", "ions.tpr", "-maxwarn", "2"], { ...files, "relax.mdp": bytes(relax) }, ["ions.tpr"], data);
    const salted = await gmx(["genion", "-s", "ions.tpr", "-n", "water.ndx", "-p", "topol.top", "-neutral", "-pname", "NA", "-nname", "CL", "-seed", "7", "-o", "start.gro"], { "ions.tpr": ions, "water.ndx": bytes(indexOf(gro, "W")), "topol.top": files["topol.top"] }, ["start.gro", "topol.top"], data);
    files = { ...files, ...salted };
  }
  const run = surroundings === "membrane" ? membraneRun : waterRun;
  const tpr = await relaxAndFinish(files, relax, run, data, say);
  const remarks = placed < copies ? [`Only ${placed} of ${copies} copies fit.`] : [];
  return { tpr, sources: { "run.mdp": bytes(run), ...files, ...martini }, summary: `${placed} ${placed === 1 ? "copy" : "copies"}, ${count(text(files["start.gro"]))} beads in all`, remarks, guest: molecule.name };
}

/** A system that is complete but has not been through grompp. */
export async function buildSystem(found: Extract<Found, { is: "system" }>, say: Say): Promise<Built> {
  const data = { ...(await amberFiles()), ...(await martiniFiles()), [SMALL_MOLECULES]: await martiniFile(SMALL_MOLECULES) };
  const { gro, top, files } = found;
  const mdp = Object.keys(files).find((name) => name.toLowerCase().endsWith(".mdp"));
  const others = Object.fromEntries(Object.entries(files).filter(([name]) => name !== gro && name !== top));
  const all: Files = { ...others, "start.gro": files[gro], "topol.top": files[top] };
  if (mdp) {
    say("Running grompp");
    const { "run.tpr": tpr } = await gmx(["grompp", "-f", mdp, "-c", "start.gro", "-r", "start.gro", "-p", "topol.top", "-o", "run.tpr"], all, ["run.tpr"], data);
    return { tpr, sources: files, summary: `Your system with the settings of ${mdp}`, remarks: [] };
  }
  const isBeads = /martini/i.test(text(files[top]));
  const run = isBeads ? waterRun : withOptions(proteinRun, { continuation: null, "gen-vel": "yes", "gen-temp": 142, "gen-seed": 7, pcoupl: "C-rescale", "tau-p": 2, compressibility: "4.5e-5", "ref-p": 1 });
  const tpr = await relaxAndFinish(all, isBeads ? beadsRelax : withOptions(atomsRelax, { emtol: 1000, nsteps: 1000 }), run, data, say);
  return { tpr, sources: { ...files, "run.mdp": bytes(run) }, summary: `Your system with this page's settings for ${isBeads ? "Martini 3" : "Amber"}, as there was no .mdp file`, remarks: [] };
}
