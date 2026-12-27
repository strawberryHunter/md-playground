/** Makes a scene out of what a person brings. */
import { entering } from "./lib/measure";
import { anyMeasure, type Mark, type SceneInfo } from "./scenes";
import { buildBeads, buildProtein, buildSystem, type Say, type Surroundings } from "./sim/build";
import { download } from "./sim/engine";
import { fourInSix, type Found, type Molecule } from "./sim/inputs";
import type { Files } from "./sim/protocol";

export interface Own extends SceneInfo {
  tpr: Uint8Array;
  checkpoint: Uint8Array | null;
  sources: Files;
  found: Found;
  surroundings?: Surroundings;
  copies?: number;
}

export const MOST_COPIES: Record<Surroundings, number> = { membrane: 40, water: 300 };

/** A dozen small molecules next to a membrane, or enough of them to see a clump in water. */
export function usualCopies(molecule: Molecule, surroundings: Surroundings): number {
  const [beads, least, most] = surroundings === "membrane" ? [72, 1, 16] : [420, 4, 140];
  return Math.min(most, Math.max(least, Math.round(beads / molecule.beads)));
}

const WATER_MARKS: Mark[] = [[310, "body"], [373, "water boils"]];
const sentence = (...parts: (string | false)[]) => parts.filter(Boolean).join(" ");

export const pending = (id: string, name: string): SceneInfo => ({ id, name, title: name, text: "", marks: [], measure: () => () => [] });

export async function makeOwn(id: string, found: Found, choice: { surroundings: Surroundings; copies: number }, say: Say): Promise<Own> {
  const { name } = found;
  const shared = { id, name, marks: WATER_MARKS, measure: anyMeasure, checkpoint: null, found };
  if (found.is === "run") {
    return { ...shared, title: name, text: found.checkpoint ? "Goes on from where it was saved." : "Your run, as it is in the .tpr file.", tpr: found.tpr, checkpoint: found.checkpoint, sources: {} };
  }
  if (found.is === "protein") {
    const { remarks, summary, ...built } = await buildProtein(found.pdb, say);
    return { ...shared, title: name, text: sentence(`${summary}.`, ...remarks), ...built };
  }
  if (found.is === "system") {
    const { remarks, summary, ...built } = await buildSystem(found, say);
    return { ...shared, title: name, text: sentence(`${summary}.`, ...remarks), ...built };
  }
  const { surroundings } = choice;
  const copies = choice.copies || usualCopies(found.molecule, surroundings);
  const { remarks, summary, guest, ...built } = await buildBeads(found, surroundings, copies, say);
  return {
    ...shared,
    title: `${name} ${surroundings === "membrane" ? "next to a membrane" : "in water"}`,
    text: sentence(`${summary}.`, ...remarks),
    ...(surroundings === "membrane" ? { guest, measure: (system) => entering(system, guest) } : {}),
    ...built,
    surroundings,
    copies,
  };
}

export const isCode = (text: string): boolean => /^[0-9][a-z0-9]{3}$/i.test(text);

export async function fetchProtein(code: string): Promise<Found> {
  let data: ArrayBuffer;
  try {
    data = await download(`https://files.rcsb.org/download/${code}.pdb`);
  } catch (error) {
    throw new Error(/\(404\)/.test(String(error)) ? `The Protein Data Bank has no ${code} in PDB format.` : `The Protein Data Bank did not answer: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { is: "protein", name: code, pdb: new TextDecoder().decode(data) };
}

/** What to say when a run has ended by itself. */
export function whyItStopped({ found }: Partial<Own>, message: string, output: string): { title: string; message: string } {
  if (found?.is !== "beads" || !/LINCS WARNING|moved too far|flew apart/i.test(`${output} ${message}`)) return { title: "The run stopped", message };
  const four = fourInSix(found.itp);
  return {
    title: `The model of ${found.name} is not stable`,
    message: four
      ? `Its beads fly apart with a time step of 20 fs. All six distances between the beads ${four.join(", ")} are constraints, and when they lie almost in one plane GROMACS cannot solve that. Five constraints and an improper dihedral hold them better.`
      : "Its beads fly apart with a time step of 20 fs. Look at the constraints and at the stiffest bonds in the .itp file.",
  };
}
