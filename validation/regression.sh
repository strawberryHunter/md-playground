#!/bin/bash
# GROMACS' own regression tests with the engine of the page, run in Node:
#
#   validation/regression.sh engine/work/out/gmx-node.cjs            without threads
#   validation/regression.sh engine/work/out/gmx-node-mt.cjs 4       with threads, here four
#
# Needs Perl, Node and the folder that engine/build.sh has worked in.
set -euo pipefail
engine=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
ranks=${2:-}
VERSION=2026.4
SHA256=c1d9b1f8518100fdf113d32f3a67e5d5934bb456cf2e0ba8cb4bceba748ded8f
work=$(cd "$(dirname "$engine")/.." && pwd)
tests=$work/regressiontests-$(basename "$engine" .cjs)

cd "$work"
if [ ! -f "regressiontests-$VERSION.tar.gz" ]; then
  curl -fLO "https://ftp.gromacs.org/regressiontests/regressiontests-$VERSION.tar.gz"
fi
echo "$SHA256  regressiontests-$VERSION.tar.gz" | shasum -a 256 -c -
mkdir -p "$tests/bin"
tar xzf "regressiontests-$VERSION.tar.gz" -C "$tests" --strip-components 1
# shellcheck disable=SC2016
printf '#!/bin/bash\nexec node --stack-size=8000 "%s" "$@"\n' "$engine" > "$tests/bin/gmx"
chmod +x "$tests/bin/gmx"

cd "$tests"
export PATH=$tests/bin:$PATH GMXLIB=$work/gromacs-$VERSION/share/top GMX_MAXBACKUP=-1
# shellcheck disable=SC2086
perl gmxtest.pl ${ranks:+-nt $ranks} -nosuffix -noverbose complex essentialdynamics
