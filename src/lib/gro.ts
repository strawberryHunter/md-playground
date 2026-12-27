/** Reads and writes GROMACS's .gro structure files. Lengths in nm. */
import type { System } from "./topology";

const right = (text: string | number, width: number): string => String(text).slice(0, width).padStart(width);
const fixed = (value: number, width: number, digits: number): string => value.toFixed(digits).padStart(width);

export function writeGro(title: string, system: System, positions: ArrayLike<number>, box: ArrayLike<number>): string {
  const lines = [title.replace(/\s*\n\s*/g, " "), String(system.numAtoms)];
  let atom = 0;
  let residue = 0;
  for (const kind of system.kinds)
    for (let m = 0; m < kind.count; m++) {
      let last = -1;
      for (const [name, , index] of kind.type.atoms) {
        const [residueName, number] = kind.type.residues[index];
        if (index !== last) residue++;
        last = index;
        // A chain keeps its own numbers; molecules of one residue are counted through, as grompp does
        const shown = kind.type.residues.length > 1 ? number : residue;
        lines.push(`${right(shown % 100000, 5)}${residueName.slice(0, 5).padEnd(5)}${right(name, 5)}${right((atom + 1) % 100000, 5)}${[0, 1, 2].map((d) => fixed(positions[3 * atom + d], 8, 3)).join("")}`);
        atom++;
      }
    }
  if (atom !== system.numAtoms) throw new Error(`the topology has ${atom} atoms, the picture ${system.numAtoms}`);
  // xx yy zz, and for a skewed box xy xz yx yz zx zy
  const order = [3, 5, 6, 7, 1, 2].some((i) => box[i] !== 0) ? [0, 4, 8, 1, 2, 3, 5, 6, 7] : [0, 4, 8];
  lines.push(order.map((i) => fixed(box[i], 10, 5)).join(""));
  return lines.join("\n") + "\n";
}

export interface Structure {
  title: string;
  /** residue number, residue name, atom name */
  atoms: [number, string, string][];
  /** nm */
  positions: Float32Array;
  /** nm: three lengths, or nine numbers in the order of the file */
  box: number[];
}

export function readGro(text: string): Structure {
  const lines = text.split(/\r?\n/);
  const count = Number(lines[1]);
  if (!Number.isInteger(count) || count < 1) throw new Error(`the second line of a .gro file is the number of atoms, not "${(lines[1] ?? "").slice(0, 40)}"`);
  if (lines.length < count + 3) throw new Error(`the .gro file says ${count} atoms, but ends after ${lines.length} lines`);
  const atoms: Structure["atoms"] = [];
  const positions = new Float32Array(3 * count);
  // The number of decimals decides how wide the columns are
  const first = lines[2].slice(20);
  const width = first.indexOf(".", first.indexOf(".") + 1) - first.indexOf(".");
  for (let i = 0; i < count; i++) {
    const line = lines[2 + i];
    atoms.push([Number(line.slice(0, 5)), line.slice(5, 10).trim(), line.slice(10, 15).trim()]);
    for (let d = 0; d < 3; d++) {
      const value = Number(line.slice(20 + d * width, 20 + (d + 1) * width) || NaN);
      if (!Number.isFinite(value)) throw new Error(`line ${3 + i} of the .gro file has no position: "${line}"`);
      positions[3 * i + d] = value;
    }
  }
  const box = lines[2 + count].trim().split(/\s+/).map(Number);
  if (![3, 9].includes(box.length) || !box.every(Number.isFinite)) throw new Error(`the last line of the .gro file is no box: "${lines[2 + count]}"`);
  return { title: lines[0].trim(), atoms, positions, box };
}
