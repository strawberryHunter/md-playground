# What MD Playground is built on

## The engine

`public/engine/` holds **GROMACS 2026.4, changed and compiled to WebAssembly**. It is not an official GROMACS
release, and the GROMACS developers have nothing to do with it; please do not report its faults to them.

| | |
|---|---|
| Source | [gromacs-2026.4.tar.gz](https://ftp.gromacs.org/gromacs/gromacs-2026.4.tar.gz), SHA-256 `58eda609…1098b6`; a copy is attached to the [first release](https://github.com/strawberryHunter/md-playground/releases/tag/v0.1.0) |
| Changes | [`engine/gromacs-2026.4-browser.patch`](engine/gromacs-2026.4-browser.patch) |
| How it was built | [`engine/build.sh`](engine/build.sh): run it to make the same files again, or an engine with changes of your own |
| Licence | GNU LGPL 2.1 or later, [`licences/LGPL-2.1.txt`](licences/LGPL-2.1.txt); the patch is under the same licence |
| Compiler | Emscripten 7.0.5 (MIT and University of Illinois/NCSA licences) |

The licences of the libraries inside the engine (thread-MPI, the XDR routines, muParser, lmfit, tinyxml2, Boost, and
the C and C++ libraries of Emscripten) are in [`public/engine/LICENSES.txt`](public/engine/LICENSES.txt).

If you use results from it, cite GROMACS: the papers are listed at the end of every `run.log` you save, and first of all
M. J. Abraham et al., *SoftwareX* **2015**, 1–2, 19 ([doi](https://doi.org/10.1016/j.softx.2015.06.001)).

## Force fields and structures

| In MD Playground | Source | Licence | Paper |
|---|---|---|---|
| Martini 3 (`public/forcefields/martini3/`), unchanged | [martini-forcefields](https://github.com/marrink-lab/martini-forcefields), commit `784591e` | Apache-2.0, [`licences/Apache-2.0.txt`](licences/Apache-2.0.txt) | P. C. T. Souza et al., *Nat. Methods* **2021**, 18, 382 ([doi](https://doi.org/10.1038/s41592-021-01098-3)); small molecules: R. Alessandri et al., *Adv. Theory Simul.* **2022**, 5, 2100391 ([doi](https://doi.org/10.1002/adts.202100391)) |
| Amber ff14SB (`public/forcefields/gromacs-top.zip`), unchanged, with the tables of `pdb2gmx` and `solvate` | `share/top` of GROMACS 2026.4 | LGPL-2.1, with GROMACS | J. A. Maier et al., *J. Chem. Theory Comput.* **2015**, 11, 3696 ([doi](https://doi.org/10.1021/acs.jctc.5b00255)); the port: V. Miletić et al., *ChemRxiv* **2026** ([doi](https://doi.org/10.26434/chemrxiv.15006112/v1)) |
| TIP4P/Ice (`scenes/ice/`) | written from the paper | | J. L. F. Abascal et al., *J. Chem. Phys.* **2005**, 122, 234511 ([doi](https://doi.org/10.1063/1.1931662)) |
| The nanotube (`scenes/make-nanotube.mjs`) | written after the paper, with the sp² carbon of Amber | | G. Hummer, J. C. Rasaiah, J. P. Noworyta, *Nature* **2001**, 414, 188 ([doi](https://doi.org/10.1038/35102535)) |
| Trp-cage (`scenes/protein/`) | [PDB 1L2Y](https://www.rcsb.org/structure/1L2Y), first model | CC0 | J. W. Neidigh, R. M. Fesinmeyer, N. H. Andersen, *Nat. Struct. Biol.* **2002**, 9, 425 ([doi](https://doi.org/10.1038/nsb798)) |
| Crambin (`tests/files/`) | [PDB 1CRN](https://www.rcsb.org/structure/1CRN) | CC0 | M. M. Teeter, *Proc. Natl. Acad. Sci. USA* **1984**, 81, 6014 ([doi](https://doi.org/10.1073/pnas.81.19.6014)) |
| Bead positions of 1-ethylnaphthalene, caffeine and ATP | [Barback](https://github.com/strawberryHunter/barback) | MIT | |

## Libraries

| Package | Licence | What for |
|---|---|---|
| react, react-dom | MIT | the page |
| fflate | MIT | reading and writing zip files |
| mp4-muxer | MIT | the MP4 file a recording is written into |
| lucide-react | ISC | icons |
| @fontsource-variable/atkinson-hyperlegible-next | OFL-1.1 | the typeface |
| tailwindcss, postcss, autoprefixer | MIT | styling |
| vite, @vitejs/plugin-react, vitest | MIT | building and testing |
| playwright-core, typescript | Apache-2.0 | testing in browsers; the language |

The pictures are drawn by a renderer written for this page (WebGL 2, no graphics library).
