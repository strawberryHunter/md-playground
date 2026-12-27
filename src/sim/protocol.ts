/**
 * What the page and the engine worker say to each other.
 *
 * The numbers the page can change during a run live in one block of 4-byte fields. With threads the block is shared
 * memory, because a worker inside a running mdrun reads no messages; without threads a copy is sent. The fields have
 * the same order as `Wishes` in engine/gromacs-2026.4-browser.patch (src/gromacs/imd/live.cpp).
 */
export const FIELD = {
  /** page: 1 while paused; engine: 1 when a page is watching */
  paused: 0,
  /** 1: end the run properly after the next step */
  stop: 1,
  /** page: wanted milliseconds between two pictures; engine: steps between two pictures */
  pace: 2,
  /** index of the atom that is pulled, -1 for none */
  pulledAtom: 3,
  /** x, y, z in nm (float) */
  pullTo: 4,
  /** kJ/mol/nm^2 (float) */
  forceConstant: 7,
  /** kJ/mol/nm (float) */
  maxForce: 8,
  /** nm/ps (float) */
  pullSpeed: 9,
  /** K, negative: as the run input file says (float) */
  temperature: 10,
} as const;

export const NUM_FIELDS = 16;

/** The fields that go to the engine as they are. */
export const PASSED_ON = [FIELD.stop, FIELD.pulledAtom, FIELD.pullTo, FIELD.pullTo + 1, FIELD.pullTo + 2, FIELD.forceConstant, FIELD.maxForce, FIELD.pullSpeed, FIELD.temperature];

export function freshFields(shared: boolean): Int32Array {
  const bytes = NUM_FIELDS * 4;
  const fields = new Int32Array(shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes));
  const floats = new Float32Array(fields.buffer);
  fields[FIELD.pace] = 16;
  fields[FIELD.pulledAtom] = -1;
  floats[FIELD.temperature] = -1;
  return fields;
}

/** One kind of molecule, as the engine describes it. */
export interface MoleculeType {
  name: string;
  /** name and number */
  residues: [string, number][];
  /** name, force-field type, residue index, charge (e), mass (u), atomic number (0 or less when unknown) */
  atoms: [string, string, number, number, number, number][];
  /** pairs of atom indices in one flat list */
  bonds: number[];
}

/** What the engine tells about a run before the first step. */
export interface RunDescription {
  /** ps */
  timeStep: number;
  /** false for an energy minimization */
  dynamics: boolean;
  constantPressure: boolean;
  numAtoms: number;
  /** K, one per temperature-coupling group; empty without a thermostat */
  temperatures: number[];
  types: MoleculeType[];
  /** index of the type, number of molecules */
  blocks: [number, number][];
}

export interface Frame {
  step: number;
  /** ps */
  time: number;
  /** nm; x, y, z of every atom in the order of the topology */
  positions: Float32Array;
  /** the three box vectors, nm */
  box: Float32Array;
  /** K, of the last step at which the energies were summed */
  temperature: number;
  /** kJ/mol, of the same step */
  potential: number;
  /** how hard the spring pulls, kJ/mol/nm */
  pullForce: number;
}

export type Files = Record<string, Uint8Array>;

export type ToWorker =
  | {
      type: "run";
      /** what follows `gmx` on a command line */
      args: string[];
      files: Files;
      /** files to give back at the end, when they exist; `run*` stands for every file that begins with run */
      wanted: string[];
      engine: WebAssembly.Module;
      /** folder of the engine's JavaScript, an absolute address */
      base: string;
      /** 0: the build without threads */
      threads: number;
      /** null: nobody watches, a tool such as grompp */
      fields: Int32Array | null;
      /** GROMACS's data directory (share/top): path to contents */
      data?: Files;
    }
  | { type: "fields"; fields: Int32Array };

export type FromWorker =
  | { type: "start"; run: RunDescription }
  | { type: "frame"; frame: Frame }
  | { type: "done"; code: number; output: string; files: Files }
  | { type: "failed"; message: string; output: string };
