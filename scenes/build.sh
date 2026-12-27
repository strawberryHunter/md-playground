#!/bin/bash
# Makes public/scenes/*.tpr from the files in this folder. Needs GROMACS 2026 and Node: GMX=/path/to/gmx scenes/build.sh [scene ...]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$here/../public/scenes
gmx=${GMX:-gmx}
work=$(mktemp -d)
mkdir -p "$out" "$work/top"
gzip -dc "$here/../public/forcefields/martini3/martini_v3.0.0.itp.gz" > "$work/top/martini_v3.0.0.itp"
cp "$here"/../public/forcefields/martini3/*.itp "$work/top/"
export GMXLIB=$work/top GMX_MAXBACKUP=-1
g() { "$gmx" -quiet "$@" >> log 2>&1 || { echo "gmx $1 failed in $PWD" >&2; tail -20 log >&2; exit 1; }; }
insert() { g insert-molecules -ci "$here/parts/$1.gro" -nmol "$2" -try 3000 -seed 7 "${@:3}"; }
relax() { g grompp -f "$here/$1" -c "$2" -p topol.top -o relax.tpr -po relax.out.mdp -maxwarn 1; g mdrun -deffnm relax -ntmpi 1; }
settle() { # settle <from.gro> <velocities for, K>: 25000 steps at 1 bar with the settings of the scene
  sed 's/^nsteps .*/nsteps = 25000/; /^nstxout/d; /^continuation/d' run.mdp > settle.mdp
  printf '%s\n' "gen_vel = yes" "gen_temp = $2" "gen_seed = 7" "pcoupl = C-rescale" "tau_p = 1" "compressibility = 4.5e-5" "ref_p = 1" >> settle.mdp
  g grompp -f settle.mdp -c "$1" -p topol.top -o settle.tpr -po settle.out.mdp; g mdrun -deffnm settle -ntmpi "${THREADS:-4}"
}
finish() { g grompp -f run.mdp -c "$2" -p topol.top -o "$out/$1.tpr" -po run.out.mdp "${@:3}"; echo "$1: $(sed -n 2p "$2" | tr -d ' ') atoms or beads, $(wc -c < "$out/$1.tpr" | tr -d ' ') bytes"; }

membrane() {
  insert DPPC 128 -box 7.4 7.4 7.4 -radius 0.2 -o lipids.gro
  insert W 1280 -f lipids.gro -radius 0.19 -o start.gro
  relax beads-relax.mdp start.gro
  finish membrane relax.gro
}
oil() {
  insert DOD 140 -box 7.6 7.6 7.6 -radius 0.2 -o oil.gro
  insert W 2600 -f oil.gro -radius 0.19 -o start.gro
  relax beads-relax.mdp start.gro
  finish oil relax.gro
}
enter() {
  gzip -dc "$here/../public/parts/membrane.gro.gz" > membrane.gro
  insert ENAPH 12 -f membrane.gro -replace W -radius 0.2 -o start.gro
  # In the order of the file: lipids, the water that is left, guests
  echo "DPPC 128" >> topol.top
  echo "W $(awk 'NR > 2 && substr($0, 6, 5) ~ /^W /' start.gro | wc -l)" >> topol.top
  echo "ENAPH $(grep -c 'ENAPH   C1' start.gro)" >> topol.top
  sed 's/^emtol .*/define = -DFLEXIBLE\nemtol = 100/' "$here/beads-relax.mdp" > relax.mdp
  g grompp -f relax.mdp -c start.gro -p topol.top -o relax.tpr -po relax.out.mdp -maxwarn 1
  g mdrun -deffnm relax -ntmpi 1
  finish enter relax.gro
}
ice() {
  node "$here/make-ice.mjs" 6 4 3 6.0 > start.gro
  sed -i.bak "s/NMOL/576/" topol.top
  finish ice start.gro
}
nanotube() {
  node "$here/make-nanotube.mjs" 6 6 2.9 3.2 tube.gro nanotube.itp
  g solvate -cp tube.gro -cs spc216.gro -o wet.gro
  cp topol.top bare.top
  echo "SOL $(grep -c OW wet.gro)" >> topol.top
  relax atoms-relax.mdp wet.gro
  settle relax.gro 300
  node "$here/dry-tube.mjs" settle.gro 0.36 > start.gro
  cp bare.top topol.top
  echo "SOL $(grep -c OW start.gro)" >> topol.top
  finish nanotube start.gro
}
protein() {
  g pdb2gmx -f 1L2Y-model1.pdb -ff amber14sb -water tip3p -ignh -o bare.gro
  g editconf -f bare.gro -bt dodecahedron -d 1.0 -o box.gro
  g solvate -cp box.gro -cs spc216.gro -p topol.top -o wet.gro
  g grompp -f "$here/atoms-relax.mdp" -c wet.gro -p topol.top -o ions.tpr -po ions.out.mdp -maxwarn 1
  echo SOL | "$gmx" -quiet genion -s ions.tpr -p topol.top -neutral -conc 0.1 -seed 7 -o start.gro >> log 2>&1
  relax atoms-relax.mdp start.gro
  # grompp 2026.4 draws the velocities before it makes the hydrogens heavier, which more than doubles their temperature:
  # 142 K asked for are 300 K in the run
  settle relax.gro 142
  finish protein settle.gro -t settle.cpt
}

for scene in "${@:-membrane oil enter ice nanotube protein}"; do for name in $scene; do
  cp -R "$here/$name" "$work/$name"
  (cd "$work/$name" && $name)
done; done
rm -r "$work"
