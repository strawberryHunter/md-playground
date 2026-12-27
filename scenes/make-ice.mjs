/**
 * Writes a slab of ordinary ice (Ih) with empty space above and below: make-ice.mjs <cells x> <cells y> <layers z> <box z, nm>
 * Oxygens sit on their crystal places. Hydrogens are laid at random under the ice rules: every molecule gives two hydrogen
 * bonds and takes two. Of many such arrangements the one with the smallest dipole is written. TIP4P/Ice geometry.
 */
const [nx, ny, nz] = process.argv.slice(2, 5).map(Number);
const boxZ = Number(process.argv[5]);
const A = 0.4497; // nm, hexagonal cell
const C = 0.7321;
const U = 0.0629; // height of an oxygen in its buckled layer, in units of C
const cell = [A, A * Math.sqrt(3), C];
const box = [nx * cell[0], ny * cell[1], nz * cell[2]];

let seed = 20261228;
const random = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;

const oxygens = [];
for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++)
  for (const [sx, sy] of [[0, 0], [0.5, 0.5]])
    for (const [fx, fy, fz] of [[0, 1 / 3, U], [0, 1 / 3, 0.5 - U], [0.5, 1 / 6, 0.5 + U], [0.5, 1 / 6, 1 - U]])
      oxygens.push([(i + ((fx + sx) % 1)) * cell[0], (j + ((fy + sy) % 1)) * cell[1], (k + fz) * cell[2]]);
const n = oxygens.length;
const image = (a, b) => [0, 1, 2].map((d) => { const v = b[d] - a[d]; return v - Math.round(v / box[d]) * box[d]; });

const bonds = [];
for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.hypot(...image(oxygens[i], oxygens[j])) < 0.3) bonds.push([i, j]);
const degree = new Array(n).fill(0);
for (const [i, j] of bonds) { degree[i]++; degree[j]++; }
if (bonds.length !== 2 * n || degree.some((v) => v !== 4)) throw new Error(`not an ice lattice: ${bonds.length} bonds for ${n} molecules`);

function arrange() {
  const from = bonds.map(([i, j]) => (random() < 0.5 ? i : j));
  const gives = new Array(n).fill(0);
  from.forEach((i) => gives[i]++);
  let wrong = gives.reduce((sum, g) => sum + Math.abs(g - 2), 0);
  // V. Buch et al., J. Phys. Chem. B 102, 8641 (1998): turn bonds round as long as neither molecule gets worse
  while (wrong > 0) {
    const b = Math.floor(random() * bonds.length);
    const [i, j] = bonds[b];
    const giver = from[b];
    const taker = giver === i ? j : i;
    const change = Math.abs(gives[giver] - 1 - 2) + Math.abs(gives[taker] + 1 - 2) - Math.abs(gives[giver] - 2) - Math.abs(gives[taker] - 2);
    if (change > 0) continue;
    from[b] = taker;
    gives[giver]--;
    gives[taker]++;
    wrong += change;
  }
  return from;
}
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
function directions(from) {
  const out = Array.from({ length: n }, () => []);
  bonds.forEach(([i, j], b) => { const giver = from[b]; out[giver].push(unit(image(oxygens[giver], oxygens[giver === i ? j : i]))); });
  return out;
}
let best = null;
for (let trial = 0; trial < 300; trial++) {
  const out = directions(arrange());
  const dipole = [0, 1, 2].map((d) => out.reduce((sum, [p, q]) => sum + p[d] + q[d], 0));
  const size = Math.hypot(...dipole);
  if (!best || size < best.size) best = { size, out };
}
const OH = 0.09572, HALF = (104.52 / 2) * (Math.PI / 180), OM = 0.01577;
const lines = [];
const shift = (boxZ - box[2]) / 2;
let atom = 0;
best.out.forEach(([p, q], m) => {
  const o = oxygens[m];
  const middle = unit(p.map((v, d) => v + q[d]));
  const side = unit(p.map((v, d) => v - q[d]));
  const h = (sign) => o.map((v, d) => v + OH * (Math.cos(HALF) * middle[d] + sign * Math.sin(HALF) * side[d]));
  for (const [name, x] of [["OW", o], ["HW1", h(1)], ["HW2", h(-1)], ["MW", o.map((v, d) => v + OM * middle[d])]])
    lines.push(`${String(m + 1).padStart(5)}SOL  ${name.padStart(5)}${String(++atom % 100000).padStart(5)}${[x[0], x[1], x[2] + shift].map((v) => v.toFixed(3).padStart(8)).join("")}`);
});
console.error(`${n} molecules, ${bonds.length} hydrogen bonds, dipole ${best.size.toFixed(2)} O-H lengths`);
console.log(`ice Ih\n${atom}\n${lines.join("\n")}\n${[box[0], box[1], boxZ].map((v) => v.toFixed(5).padStart(10)).join("")}`);
