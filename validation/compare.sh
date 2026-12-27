#!/bin/bash
# Does the engine of the page give the same physics as an ordinary GROMACS? Runs water and a membrane with both,
# from the same run input, and prints the averages with the errors that gmx energy estimates.
#
#   GMX=/path/to/gmx validation/compare.sh engine/work/out/gmx-node.cjs [folder to work in]
#
# Needs GROMACS 2026, Node and the engine for Node that engine/build.sh leaves in engine/work/out/.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
engine=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
work=${2:-$(mktemp -d)}
gmx=${GMX:-gmx}
export GMX_MAXBACKUP=-1
mkdir -p "$work/water" "$work/membrane"

quiet() { "$@" >> log 2>&1 || { echo "failed in $PWD: $*" >&2; tail -20 log >&2; exit 1; }; }

water() { # 884 TIP3P molecules, atoms, PME
  quiet "$gmx" -quiet solvate -cs spc216.gro -box 3 3 3 -o start.gro
  cat > topol.top <<TOP
#include "amber14sb.ff/forcefield.itp"
#include "amber14sb.ff/tip3p.itp"
[ system ]
Water
[ molecules ]
SOL $(grep -c OW start.gro)
TOP
  quiet "$gmx" -quiet grompp -f "$here/../scenes/atoms-relax.mdp" -c start.gro -p topol.top -o relax.tpr -po relax.out.mdp
  quiet "$gmx" -quiet mdrun -deffnm relax -ntmpi 1 -ntomp 1
  quiet "$gmx" -quiet grompp -f "$here/water.mdp" -c relax.gro -p topol.top -o run.tpr -po run.out.mdp
}

membrane() { # 128 DPPC in water, Martini 3 beads, reaction field
  gzip -dc "$here/../public/parts/membrane.gro.gz" > start.gro
  gzip -dc "$here/../public/forcefields/martini3/martini_v3.0.0.itp.gz" > martini_v3.0.0.itp
  cp "$here"/../public/forcefields/martini3/*.itp .
  cat > topol.top <<TOP
#include "martini_v3.0.0.itp"
#include "martini_v3.0.0_phospholipids_v1.itp"
#include "martini_v3.0.0_solvents_v1.itp"
[ system ]
Membrane
[ molecules ]
DPPC 128
W $(awk 'NR > 2 && substr($0, 6, 5) ~ /^W /' start.gro | wc -l)
TOP
  quiet "$gmx" -quiet grompp -f "$here/membrane.mdp" -c start.gro -p topol.top -o run.tpr -po run.out.mdp
}

run() { # run <system>
  cd "$work/$1"
  "$1"
  "$gmx" -quiet mdrun -s run.tpr -deffnm native -ntmpi 1 -ntomp 1 > native.out 2>&1 & local first=$!
  node "$engine" -quiet mdrun -s run.tpr -deffnm engine > engine.out 2>&1 & local second=$!
  wait $first || { tail -20 native.out >&2; exit 1; }
  wait $second || { tail -20 engine.out >&2; exit 1; }
}

row() { # row <system> <label> <name in the energy file> <printf format> <awk formula of x and its error e> <gmx energy options>
  local system=$1 label=$2 name=$3 format=$4 formula=$5 line="| $2 |" which
  shift 5
  for which in native engine; do
    line+=$(echo "$name" | "$gmx" -quiet energy -f "$work/$system/$which.edr" -o "$work/$system/$which.xvg" "$@" 2>/dev/null |
      awk -v name="$name" -v format=" $format |" '$1 == name { x = $2; e = $3; '"$formula"'; printf(format, x, e); found = 1 } END { exit !found }')
  done
  echo "$line"
}

(run water) & a=$!
(run membrane) & b=$!
wait $a
wait $b

echo "| | GROMACS | engine |"
echo "|---|---|---|"
row water "Water: potential energy of the start, kJ/mol" Potential "%.2f" "" -e 0
row water "temperature, K" Temperature "%.2f ± %.2f" "" -b 50
row water "potential energy, kJ/mol" Potential "%.0f ± %.0f" "" -b 50
row water "density, kg/m³" Density "%.1f ± %.1f" "" -b 50
row membrane "Membrane: potential energy of the start, kJ/mol" Potential "%.2f" "" -e 0
row membrane "temperature, K" Temperature "%.2f ± %.2f" "" -b 2000
row membrane "potential energy, kJ/mol" Potential "%.0f ± %.0f" "" -b 2000
row membrane "area per lipid, nm²" Box-X "%.4f ± %.4f" "e = 2 * x * e / 64; x = x * x / 64" -b 2000
echo
for system in water membrane; do for which in native engine; do
  echo "$system, $which: $(awk '/^Performance:/ { print $2 }' "$work/$system/$which.log") ns/day on one core"
done; done
