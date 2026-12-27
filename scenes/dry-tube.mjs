/**
 * Leaves out the water inside the nanotube: dry-tube.mjs <file.gro> <radius, nm>. The tube comes first in the file; its first
 * and last twelfths are its two ends. Velocities are kept.
 */
import { readFileSync } from "node:fs";
const lines = readFileSync(process.argv[2], "utf8").trimEnd().split("\n");
const radius = Number(process.argv[3]);
const atoms = lines.slice(2, -1);
const box = lines.at(-1).trim().split(/\s+/).map(Number);
const xyz = (line) => [20, 28, 36].map((from) => Number(line.slice(from, from + 8)));
const tubeLines = atoms.filter((line) => line.slice(5, 10).trim() === "CNT");
const water = atoms.filter((line) => line.slice(5, 10).trim() === "SOL");
const near = (a, b) => a.map((v, d) => v - Math.round((v - b[d]) / box[d]) * box[d]);
const tube = tubeLines.map((line) => near(xyz(line), xyz(tubeLines[0])));
const mean = (list) => [0, 1, 2].map((d) => list.reduce((sum, a) => sum + a[d], 0) / list.length);
const [bottom, top] = [mean(tube.slice(0, tube.length / 12)), mean(tube.slice(-tube.length / 12))];
const middle = mean(tube);
const length = Math.hypot(...top.map((v, d) => v - bottom[d]));
const axis = top.map((v, d) => (v - bottom[d]) / length);
const kept = [];
let inside = 0;
for (let i = 0; i < water.length; i += 3) {
  const from = near(xyz(water[i]), middle).map((v, d) => v - middle[d]);
  const along = from.reduce((sum, v, d) => sum + v * axis[d], 0);
  if (Math.abs(along) < length / 2 && Math.hypot(...from) ** 2 - along ** 2 < radius ** 2) inside++;
  else kept.push(...water.slice(i, i + 3));
}
console.error(`${inside} water molecules taken out of the tube, ${kept.length / 3} left around it`);
const all = [...tubeLines, ...kept];
console.log([lines[0], String(all.length).padStart(5), ...all.map((line, i) => line.slice(0, 15) + String((i + 1) % 100000).padStart(5) + line.slice(20)), lines.at(-1)].join("\n"));
