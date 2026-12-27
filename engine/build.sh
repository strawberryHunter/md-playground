#!/bin/bash
# Makes public/engine/ and public/forcefields/gromacs-top.zip from the official source of GROMACS.
#
#   engine/build.sh [folder to work in]      default: engine/work, needs 4 GB
#
# Needs curl, git, cmake, make, patch and Python 3.10 or newer (EMSDK_PYTHON=/path/to/python3 if that is not the default).
# JOBS=8 sets how many files are compiled at once. Takes about 20 minutes on a recent laptop.
set -euo pipefail

GROMACS=2026.4
GROMACS_SHA256=58eda60979b124fcf9dff8b1b63cedfbc72fdb36d99e921dc1bdc310571098b6
EMSCRIPTEN=7.0.5

# WebAssembly understands the SSE4.1 kernels of GROMACS; the exceptions are the native ones of the browser
flags="-msimd128 -msse4.1 -fwasm-exceptions"
page="-sENVIRONMENT=worker -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createGmx -sFORCE_FILESYSTEM=1 -sINVOKE_RUN=0 -sINITIAL_MEMORY=64MB
  -sEXPORTED_RUNTIME_METHODS=FS,ENV,callMain,HEAPF32,HEAP32,HEAPU8,wasmMemory"

download() {
  if [ ! -d "gromacs-$GROMACS" ]; then
    [ -f "gromacs-$GROMACS.tar.gz" ] || curl -fL -o "gromacs-$GROMACS.tar.gz" "https://ftp.gromacs.org/gromacs/gromacs-$GROMACS.tar.gz"
    echo "$GROMACS_SHA256  gromacs-$GROMACS.tar.gz" | shasum -a 256 -c -
    tar xzf "gromacs-$GROMACS.tar.gz"
    patch -s -d "gromacs-$GROMACS" -p1 < "$here/gromacs-$GROMACS-browser.patch"
  fi
  if [ ! -d emsdk ]; then
    git clone --depth 1 --branch "$EMSCRIPTEN" https://github.com/emscripten-core/emsdk
    emsdk/emsdk install "$EMSCRIPTEN"
    emsdk/emsdk activate "$EMSCRIPTEN"
  fi
}

compile() { # compile st|mt <thread-MPI: OFF|ON> <more flags>
  local build=build-$1 all="$flags $3"
  # The last flag keeps the names of folders on this computer out of the engine
  emcmake cmake -S "gromacs-$GROMACS" -B "$build" -DCMAKE_BUILD_TYPE=Release \
    -DGMX_VERSION_STRING_OF_FORK=browser -DGMX_THREAD_MPI="$2" -DGMX_SIMD=SSE4.1 -DGMX_USE_RDTSCP=OFF \
    -DGMX_FFT_LIBRARY=fftpack -DGMX_EXTERNAL_BLAS=OFF -DGMX_EXTERNAL_LAPACK=OFF -DGMX_DOUBLE=OFF -DGMX_GPU=OFF \
    -DGMX_OPENMP=OFF -DGMX_HWLOC=OFF -DGMX_USE_TNG=OFF -DGMX_USE_PLUMED=OFF -DGMX_USE_COLVARS=NONE -DGMX_NNPOT=OFF \
    -DGMXAPI=OFF -DGMX_INSTALL_NBLIB_API=OFF -DGMX_BUILD_HELP=OFF -DBUILD_TESTING=OFF -DBUILD_SHARED_LIBS=OFF -DGMX_DEFAULT_SUFFIX=OFF \
    -DCMAKE_C_FLAGS="$all -ffile-prefix-map=$work/=" -DCMAKE_CXX_FLAGS="$all -ffile-prefix-map=$work/=" -DCMAKE_EXE_LINKER_FLAGS="$all" > "$build.log" 2>&1 \
    || { tail -30 "$build.log"; exit 1; }
  sed -i.bak -e "s#$work/##g" -e "s#$sdk/##g" "$build"/src/include/buildinfo.h "$build"/src/include/compilerflaginfo-Release-*.h
  make -C "$build" -j "$jobs" libgromacs gmx_objlib mdrun_objlib muparser >> "$build.log" 2>&1 || { grep -B2 -A12 "error:" "$build.log" | head -60; exit 1; }
}

link() { # link <build> <output> <more flags>
  local objects=()
  while IFS= read -r object; do objects+=("$object"); done < <(find "build-$1/src/programs/CMakeFiles" -name '*.o' | grep -E 'gmx_objlib|mdrun_objlib' | sort)
  # shellcheck disable=SC2086
  em++ -O3 $flags -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=8MB -sEXPORTED_FUNCTIONS=_main,_gmx_live_wishes $3 \
    "${objects[@]}" "build-$1/lib/libgromacs.a" -lrt "build-$1/lib/libmuparser.a" -o "$2"
}

licences() { # of everything that is inside the engine
  local src=gromacs-$GROMACS emscripten
  emscripten=$(dirname "$(command -v emcc)")
  add() { printf '\n\n======== %s ========\n\n' "$1"; cat; }
  echo "This folder holds GROMACS $GROMACS, changed and compiled to WebAssembly. It is not an official GROMACS release."
  echo "Source, changes and build script: THIRD_PARTY.md and engine/ in the repository of this page."
  add "GROMACS: GNU Lesser General Public License 2.1 or later" < "$src/COPYING"
  add "thread-MPI" < "$src/src/external/thread_mpi/LICENSE"
  sed '/\*\//q' "$src/src/external/rpc_xdr/xdr.cpp" | add "XDR routines"
  add "muParser" < "$src/src/external/muparser/LICENSE"
  add "lmfit" < "$src/src/external/lmfit/LICENSE"
  add "tinyxml2" < "$src/src/external/tinyxml2/LICENSE.txt"
  add "Boost" < "$src/src/external/boost/LICENSE"
  add "Emscripten" < "$emscripten/LICENSE"
  add "musl, the C library" < "$emscripten/system/lib/libc/musl/COPYRIGHT"
  add "libc++, the C++ library" < "$emscripten/system/lib/libcxx/LICENSE.TXT"
}

main() {
  here=$(cd "$(dirname "$0")" && pwd)
  local public=$here/../public
  mkdir -p "${1:-$here/work}"
  work=$(cd "${1:-$here/work}" && pwd -P)
  jobs=$(((${JOBS:-8} + 1) / 2))
  cd "$work"
  download
  sdk=$(cd emsdk && pwd -P)
  export EMSDK_QUIET=1
  set +u; source emsdk/emsdk_env.sh; set -u
  emcc --version | head -1

  echo "Compiling the engine twice, with and without threads"
  local st mt
  compile st OFF "" & st=$!
  compile mt ON "-pthread" & mt=$!
  wait $st
  wait $mt

  echo "Linking"
  mkdir -p out
  # Without threads the page is heard by suspending the WebAssembly stack (JavaScript Promise Integration)
  link st out/gmx-st.mjs "$page -sJSPI=1"
  # The page hands over the memory, because a phone may refuse the 4 GB that Emscripten would ask for
  link mt out/gmx-mt.mjs "$page -pthread -sPTHREAD_POOL_SIZE=Module[\"poolSize\"] -sPTHREAD_POOL_SIZE_STRICT=2 -sDEFAULT_PTHREAD_STACK_SIZE=8MB
    -sINCOMING_MODULE_JS_API=print,printErr,preRun,instantiateWasm,wasmMemory"
  # The same engines as commands for Node, to test them: node out/gmx-node.cjs mdrun ...
  local node="-sNODERAWFS=1 -sEXIT_RUNTIME=1 --pre-js $here/node-env.js"
  link st out/gmx-node.cjs "$node"
  link mt out/gmx-node-mt.cjs "$node -pthread -sPTHREAD_POOL_SIZE=8 -sDEFAULT_PTHREAD_STACK_SIZE=8MB"
  if strings out/gmx-st.wasm out/gmx-mt.wasm | grep -m1 -F -e "$work" -e "$sdk"; then
    echo "The names of folders on this computer are in the engine"
    exit 1
  fi

  mkdir -p "$public/engine" "$public/forcefields"
  local name
  for name in gmx-st gmx-mt; do
    cp "out/$name.mjs" "$public/engine/"
    # -n: no time stamp, so the same engine gives the same file
    gzip -9 -n -c "out/$name.wasm" > "$public/engine/$name.wasm.gz"
  done
  licences > "$public/engine/LICENSES.txt"

  # What pdb2gmx, solvate and grompp look things up in
  "${EMSDK_PYTHON:-python3}" - "gromacs-$GROMACS/share/top" "$public/forcefields/gromacs-top.zip" <<'PYTHON'
import pathlib, sys, zipfile
top, target = pathlib.Path(sys.argv[1]), sys.argv[2]
names = ["residuetypes.dat", "xlateat.dat", "specbond.dat", "vdwradii.dat", "atommass.dat", "elements.dat", "spc216.gro"]
files = sorted([p for p in (top / "amber14sb.ff").iterdir() if p.name != "CMakeLists.txt"] + [top / name for name in names])
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for path in files:
        # A fixed date, so the same files give the same archive
        archive.writestr(zipfile.ZipInfo(str(path.relative_to(top)), (1980, 1, 1, 0, 0, 0)), path.read_bytes(), zipfile.ZIP_DEFLATED)
print(len(files), "files in", target)
PYTHON
  ls -l "$public/engine"
}

# Bash reads a script while it runs. In a function it has read all of it before it starts.
main "$@"
exit
