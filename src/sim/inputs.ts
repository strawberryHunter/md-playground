/** Finds out what the files are that a person has opened. */
import { unzipSync } from "fflate";
import type { Files } from "./protocol";

export type Found =
  /** ready to run; with a checkpoint it goes on from there */
  | { is: "run"; name: string; tpr: Uint8Array; checkpoint: Uint8Array | null }
  /** coordinates and a topology that grompp can read */
  | { is: "system"; name: string; gro: string; top: string; files: Files }
  /** one molecule of Martini beads, as Barback writes it */
  | { is: "beads"; name: string; itp: string; gro: string; molecule: Molecule }
  | { is: "protein"; name: string; pdb: string };

export interface Molecule {
  /** of the [ moleculetype ] */
  name: string;
  /** of the first bead */
  residue: string;
  beads: number;
  /** e */
  charge: number;
}

const text = (data: Uint8Array) => new TextDecoder().decode(data);
const ending = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();
/** The name of a file without its folder and ending, and without what Barback adds. */
export const bare = (name: string) => name.slice(name.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "").replace(/_cg$/, "");

export function readMolecule(itp: string): Molecule {
  let section = "";
  let name = "";
  let residue = "";
  let beads = 0;
  let charge = 0;
  for (const raw of itp.split(/\r?\n/)) {
    const line = raw.replace(/;.*/, "").trim();
    if (line === "" || line.startsWith("#")) continue;
    const header = line.match(/^\[\s*(\S+)\s*\]$/);
    if (header) {
      section = header[1].toLowerCase();
      if (section === "moleculetype" && name) throw new Error("The .itp file holds more than one molecule. Bring the one you want to see by itself.");
      continue;
    }
    const words = line.split(/\s+/);
    if (section === "moleculetype") name ||= words[0];
    if (section === "atoms") {
      beads++;
      residue ||= words[3];
      charge += Number(words[6] ?? 0);
      if (!Number.isFinite(charge)) throw new Error(`This line of the .itp file has no charge: "${raw.trim()}"`);
    }
  }
  if (!name || beads === 0) throw new Error("The .itp file has no [ moleculetype ] with [ atoms ].");
  return { name, residue, beads, charge: Math.round(charge * 1000) / 1000 };
}

/**
 * Four beads that are held by six constraints, counted from 1. If they lie almost in one plane, as the beads of a flat
 * ring do, the six are nearly the same condition twice and LINCS cannot solve them.
 */
export function fourInSix(itp: string): number[] | null {
  const partners = new Map<number, Set<number>>();
  let section = "";
  for (const raw of itp.split(/\r?\n/)) {
    const line = raw.replace(/;.*/, "").trim();
    const header = line.match(/^\[\s*(\S+)\s*\]$/);
    if (header) section = header[1].toLowerCase();
    else if (section === "constraints" && /^\d/.test(line)) {
      const [i, j] = line.split(/\s+/).map(Number);
      for (const [a, b] of [[i, j], [j, i]]) partners.set(a, (partners.get(a) ?? new Set()).add(b));
    }
  }
  const areTied = (a: number, b: number) => partners.get(a)?.has(b) ?? false;
  for (const [a, near] of partners)
    for (const b of near)
      for (const c of near)
        for (const d of near) if (a < b && b < c && c < d && areTied(b, c) && areTied(b, d) && areTied(c, d)) return [a, b, c, d];
  return null;
}

/** Everything in the files, with the contents of zip files in place of the zip files. */
function unpack(files: Files): Files {
  const all: Files = {};
  for (const [name, data] of Object.entries(files)) {
    if (ending(name) !== "zip") all[name] = data;
    else
      for (const [inner, content] of Object.entries(unzipSync(data))) if (content.length > 0 && !inner.startsWith("__MACOSX/")) all[inner.slice(inner.lastIndexOf("/") + 1)] = content;
  }
  return all;
}

export const WANTED = "a protein (.pdb), a molecule from Barback (its .zip, or .itp and .gro), or a GROMACS run (.tpr, or .gro with .top)";

export function sortOut(given: Files): Found {
  const files = unpack(given);
  const all = (kind: string) => Object.keys(files).filter((name) => ending(name) === kind);
  const [tpr] = all("tpr").sort((a, b) => Number(b === "run.tpr") - Number(a === "run.tpr"));
  if (tpr) {
    const [checkpoint] = all("cpt").sort((a, b) => Number(b === "run.cpt") - Number(a === "run.cpt"));
    return { is: "run", name: bare(Object.keys(given)[0]), tpr: files[tpr], checkpoint: checkpoint ? files[checkpoint] : null };
  }
  const [gro] = all("gro");
  const [top] = all("top");
  if (gro && top) return { is: "system", name: bare(top === "topol.top" ? gro : top), gro, top, files };
  const [itp] = all("itp");
  if (gro && itp) {
    // Barback names both files after the molecule; of several pairs the first is taken
    const pair = all("itp").find((name) => files[name.replace(/\.itp$/i, ".gro")]);
    const [i, g] = pair ? [pair, pair.replace(/\.itp$/i, ".gro")] : [itp, gro];
    const content = text(files[i]);
    return { is: "beads", name: bare(i), itp: content, gro: text(files[g]), molecule: readMolecule(content) };
  }
  const [pdb] = [...all("pdb"), ...all("ent")];
  if (pdb) return { is: "protein", name: bare(pdb), pdb: text(files[pdb]) };
  if (gro || itp || top) throw new Error(`One file is missing: ${gro ? "a .gro file needs its .itp or .top" : "an .itp or .top file needs a .gro with the positions"}. Open them together.`);
  const names = Object.keys(given).join(", ");
  throw new Error(`${names || "That"} cannot be run here. Open ${WANTED}.`);
}
