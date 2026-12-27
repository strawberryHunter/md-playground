/**
 * An armchair (n,n) carbon nanotube along z in the middle of a box: make-nanotube.mjs <n> <cells> <box xy> <box z> <out.gro> <out.itp>
 * Bonds, angles and dihedrals are those of the sp2 carbon CA of the AMBER force fields, without charges, as in G. Hummer,
 * J. C. Rasaiah, J. P. Noworyta, Nature 414, 188 (2001). The first and the last 2n atoms are the two open ends.
 */
import { writeFileSync } from "node:fs";
const [n, cells] = process.argv.slice(2, 4).map(Number);
const [xy, z] = process.argv.slice(4, 6).map(Number);
const CC = 0.142; // nm
const cellLength = Math.sqrt(3) * CC;
const radius = (3 * n * CC) / (2 * Math.PI);
const atoms = [];
for (let k = 0; k < cells; k++)
  for (let half = 0; half < 2; half++)
    for (let i = 0; i < n; i++)
      for (const offset of [0, 1]) {
        // In the rolled-up sheet the atoms of a row are one and two bond lengths apart; every other row is shifted
        const along = 3 * CC * i + offset * CC + half * 1.5 * CC;
        const angle = along / radius;
        atoms.push([xy / 2 + radius * Math.cos(angle), xy / 2 + radius * Math.sin(angle), (k + half / 2) * cellLength]);
      }
const length = Math.max(...atoms.map((a) => a[2]));
for (const a of atoms) a[2] += (z - length) / 2;
const bonds = [];
atoms.forEach((a, i) => atoms.forEach((b, j) => { if (i < j && Math.hypot(...a.map((v, d) => v - b[d])) < 0.155) bonds.push([i + 1, j + 1]); }));
const degree = atoms.map((_, i) => bonds.filter((b) => b.includes(i + 1)).length);
if (degree.some((d) => d < 2 || d > 3)) throw new Error("not a nanotube: a carbon has " + degree.find((d) => d < 2 || d > 3) + " neighbours");
const neighbours = atoms.map((_, i) => bonds.filter((b) => b.includes(i + 1)).map(([a, b]) => (a === i + 1 ? b : a)));
const angles = neighbours.flatMap((near, j) => near.flatMap((a, k) => near.slice(k + 1).map((b) => [a, j + 1, b])));
const dihedrals = bonds.flatMap(([j, k]) => neighbours[j - 1].filter((i) => i !== k).flatMap((i) => neighbours[k - 1].filter((l) => l !== j).map((l) => [i, j, k, l])));
const line = (a, i) => `    1CNT  ${"C".padStart(5)}${String(i + 1).padStart(5)}${a.map((v) => v.toFixed(3).padStart(8)).join("")}`;
writeFileSync(process.argv[6], `(${n},${n}) carbon nanotube\n${atoms.length}\n${atoms.map(line).join("\n")}\n${[xy, xy, z].map((v) => v.toFixed(5).padStart(10)).join("")}\n`);
writeFileSync(process.argv[7], `; (${n},${n}) carbon nanotube, ${atoms.length} atoms, written by make-nanotube.mjs
; parameters by atom type: CA, the sp2 carbon of the AMBER force fields
[ moleculetype ]
CNT 3

[ atoms ]
${atoms.map((_, i) => `${i + 1} CA 1 CNT C ${i + 1} 0.0 12.01`).join("\n")}

[ bonds ]
${bonds.map((b) => `${b.join(" ")} 1`).join("\n")}

[ angles ]
${angles.map((a) => `${a.join(" ")} 1`).join("\n")}

[ dihedrals ]
${dihedrals.map((d) => `${d.join(" ")} 9`).join("\n")}
`);
console.error(`${atoms.length} carbons, ${bonds.length} bonds, ${angles.length} angles, ${dihedrals.length} dihedrals, ${(2 * radius).toFixed(3)} nm wide, ${length.toFixed(2)} nm long`);
