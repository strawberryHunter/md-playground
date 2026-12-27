# MD Playground

**Real molecular dynamics in your browser: press play, grab a molecule, pull.** GROMACS itself runs in the page, with
beads (Martini 3) or with every atom (Amber). Nothing to install, nothing uploaded.

**[Open MD Playground](https://strawberryhunter.github.io/md-playground/)**

![A membrane that has built itself from lipids in water. One lipid is being pulled out of it with the pointer; a label shows 220 pN](docs/screenshot.png)

## What you can do

Every scene starts running at once. **Drag a molecule** to pull it with a spring (the force is shown in pN), **move the
thermometer** to heat or freeze everything, turn the box by dragging the background.

| Beads, Martini 3 | |
|---|---|
| A membrane builds itself | 128 lipids start at random in water and line up into a bilayer |
| Oil leaves the water | mixed dodecane forms droplets that meet and merge |
| Molecules slip into a membrane | ethylnaphthalenes find their way from the water into a bilayer |
| **Atoms** | |
| Melt the ice | a crystal of 576 TIP4P/Ice molecules, melting point 270 K |
| Water walks into a nanotube | an empty carbon nanotube fills with a single file of water |
| Pull a protein apart | Trp-cage in salt water |

**Or bring your own:**

- a **protein**: type a PDB code or drop a `.pdb`. `pdb2gmx`, `solvate`, `genion` and the energy minimization run in the page;
- a **bead model from [Barback](https://github.com/strawberryHunter/barback)** (its `.zip`, or `.itp` and `.gro`): it is put
  next to a membrane or into water, so you see within a minute what your new model does;
- a **GROMACS run**: a `.tpr`, or `.gro` + `.top`, with your `.mdp` if you have one.

**Save run** gives you a zip with `run.tpr`, the checkpoint, trajectory, energies and everything it was built from.
An ordinary GROMACS 2026 goes on from there. **Record** makes an MP4 on your computer.

A link can open a scene or a protein at once: `…/md-playground/#ice`, `…/md-playground/#1UBQ`.

## Is it the real thing?

It is GROMACS 2026.4, compiled to WebAssembly: the same `mdrun`, the same force fields, the same `.mdp` settings you know.

- All 49 of GROMACS' own regression tests pass, without threads and with four
  ([`validation/regression.sh`](validation/regression.sh)).
- From the same run input it gives the same averages as GROMACS compiled for the computer itself
  ([`validation/compare.sh`](validation/compare.sh)):

| | GROMACS | this engine |
|---|---|---|
| **884 water molecules, PME, 300 ps** | | |
| potential energy of the start, kJ/mol | −41815.6 | −41815.4 |
| temperature, K | 299.6 ± 0.4 | 299.5 ± 0.4 |
| potential energy, kJ/mol | −35358 ± 14 | −35360 ± 24 |
| density, kg/m³ | 981.9 ± 1.2 | 982.0 ± 1.4 |
| **128 DPPC, Martini 3, 10 ns** | | |
| potential energy of the start, kJ/mol | −83493.6 | −83493.6 |
| temperature, K | 324.98 ± 0.08 | 324.89 ± 0.11 |
| potential energy, kJ/mol | −83338 ± 16 | −83333 ± 11 |
| area per lipid, nm² | 0.630 ± 0.003 | 0.628 ± 0.002 |

- The nanotube of the scene holds about five water molecules in a single file, as
  [Hummer, Rasaiah and Noworyta](https://doi.org/10.1038/35102535) found for theirs in 2001.
- On one core of an Apple M4 Max it takes 1.2 times (membrane) to 1.4 times (water) the processor time of GROMACS compiled
  for that computer with the same FFT library. In the page, with four threads, the membrane runs at about 15,000 ns per day
  and Trp-cage at about 200.

## What it is not

A place for production runs. The scenes hold a few thousand atoms (a protein of yours may bring 150,000), and a few
minutes in front of the screen give tens of nanoseconds of Martini or some hundred picoseconds of atoms. A pull with the
pointer is far from equilibrium: molecules move at up to 0.15 nm/ps (beads) or 1 nm/ps (atoms), so the force you read is
not a rupture force. Use it to look, to teach, to try a new model before you spend a night on it, and then press *Save run*.

## Settings

*Save run* contains the `.mdp` of what you see, and the scenes are in [`scenes/`](scenes). In short:

| | Beads | Atoms |
|---|---|---|
| Force field | Martini 3.0.0 | Amber ff14SB with TIP3P; the ice is TIP4P/Ice |
| Time step | 20 fs | 2 fs; proteins 4 fs, with hydrogens three times as heavy (`mass-repartition-factor = 3`) |
| Cutoffs | 1.1 nm, reaction field, ε_r = 15 | 0.9 nm, PME |
| Temperature | v-rescale, τ = 1 ps | v-rescale, τ = 0.5 ps (ice: 0.2 ps) |
| Pressure | C-rescale, 1 bar, τ = 12 ps | constant volume; your own protein: C-rescale, 1 bar, τ = 2 ps |
| Salt | none | proteins: 0.1 M NaCl |

Your own `.tpr` or `.mdp` runs with the settings it has, only without an end (`-nsteps -1`).

## How it works

- **Engine.** [`engine/build.sh`](engine/build.sh) takes the official source, applies
  [a patch](engine/gromacs-2026.4-browser.patch) and compiles it with Emscripten. The patch fixes a handful of places where
  WebAssembly is not x86, lets waiting threads sleep until they are woken, and adds one small module (`imd/live.cpp`) that
  hands the positions to the page between two steps and takes back a temperature, a spring or a pause.
- **Threads.** With shared memory the engine uses thread-MPI, one worker per rank. GitHub Pages cannot send the headers that
  shared memory needs, so [a service worker](public/isolate.js) adds them. Without it an engine without threads runs instead.
- **Picture.** Written for this page in WebGL 2: spheres and bonds are exact shapes, not triangles, so a few thousand atoms
  leave the processor to GROMACS. On a computer without a graphics card the processor has to draw as well; it then makes a
  few coarser pictures per second and keeps most of its time for the run.

Tested in Chrome, Firefox and WebKit, the engine of Safari, on Windows, Linux and macOS
([`browsers.yml`](.github/workflows/browsers.yml)). The page fits a phone, but has not been tried on a real one yet.

## Work on it

```sh
npm install
npm run dev          # the page, on http://localhost:5173
npm test             # unit tests
npm run build        # the page in dist/

npx playwright-core install chromium firefox webkit
node tests/page.mjs firefox          # uses the built page as a person would
```

The engine is in the repository, compiled. `engine/build.sh` makes it again and `scenes/build.sh` makes the scenes.

## Licence

The page is MIT. The engine is GROMACS, changed, under the LGPL 2.1 or later; it is not an official GROMACS release. Force
fields and structures keep their licences: [THIRD_PARTY.md](THIRD_PARTY.md) names every source and the papers to cite.
