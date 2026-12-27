/** Packs a run so that GROMACS on any computer can go on with it. */
import { strToU8, zip } from "fflate";
import type { Files } from "../sim/protocol";
import { ENGINE, NAME, REPO } from "../site";
import { timeText } from "./history";

export interface About {
  title: string;
  /** ps */
  time: number;
  /** K, in the run input file; null without a thermostat */
  reference: number | null;
  /** K, asked for on the page last */
  wanted: number | null;
}

const MEANING: [RegExp, string][] = [
  [/^run\.tpr$/, "run input: topology, settings and starting positions"],
  [/\.cpt$/, "checkpoint: the last step with all its digits"],
  [/^run\.gro$/, "last positions, with whole molecules"],
  [/\.gro$/, "positions it was built from"],
  [/\.pdb$/, "protein it was built from"],
  [/\.xtc$/, "trajectory"],
  [/\.edr$/, "energies, temperature, pressure"],
  [/\.log$/, "log"],
  [/\.top$/, "topology"],
  [/\.itp$/, "molecule or force field"],
  [/\.mdp$/, "settings"],
];

export function readme(names: string[], about: About): string {
  const known = names.map((name) => [name, MEANING.find(([pattern]) => pattern.test(name))?.[1] ?? ""] as const);
  const width = Math.max(...names.map((name) => name.length)) + 2;
  const lines = [
    about.title,
    `Saved from ${NAME} (${REPO}) at ${timeText(about.time)}.`,
    `It ran with ${ENGINE}, compiled for the browser.`,
    "",
    ...known.map(([name, text]) => `  ${name.padEnd(width)}${text}`.trimEnd()),
    "",
    "Go on with GROMACS 2026:",
    "",
    "  gmx mdrun -s run.tpr -cpi run.cpt -noappend -deffnm run -nsteps -1",
    "",
  ];
  if (about.reference !== null && about.wanted !== null && about.wanted !== about.reference)
    lines.push(
      `The temperature was changed on the page: ${about.wanted} K at the end, while run.tpr still says ${about.reference} K.`,
      "mdrun goes back to the temperature in run.tpr. To keep the new one, set ref_t in your .mdp and run",
      "gmx grompp -t run.cpt.",
      "",
    );
  lines.push("Molecules that were pulled with the pointer felt an extra force that run.tpr does not know about.", "");
  return lines.join("\n");
}

export function pack(files: Files, about: About): Promise<Uint8Array> {
  const names = Object.keys(files).sort((a, b) => Number(b === "run.tpr") - Number(a === "run.tpr") || a.localeCompare(b));
  const all: Files = { "README.txt": strToU8(readme(names, about)) };
  for (const name of names) all[name] = files[name];
  return new Promise((resolve, reject) => zip(all, { level: 1 }, (error, data) => (error ? reject(error) : resolve(data))));
}

/** "Melt the ice" becomes melt-the-ice */
export const fileName = (title: string): string => title.toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "run";

export function offer(data: Uint8Array, name: string, type: string): void {
  // Never shared memory: both the zip and the video are made in the page itself
  const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The browser reads the address only after the click has been handled
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
