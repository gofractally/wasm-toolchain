#!/usr/bin/env bash
# Recreate the static LLVM input libraries for build-llvm-ar.sh.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
cpp="${CPP_RECIPE:-$here/../cpp}"
: "${LLVM_ARCHIVE:?path to llvm-project-22.1.2.src.tar.xz}" "${PSISERVE_SOURCE:?absolute path to Psiserve checkout}"
[[ ! -e src && ! -e out ]] || { echo 'Use a fresh output directory' >&2; exit 1; }
[[ $(shasum -a 256 "$LLVM_ARCHIVE" | cut -d' ' -f1) == 62f2f13ff25b1bb28ea507888e858212d19aafb65e8e72b4a65ee0629ec4ae0c ]]
(cd "$PSISERVE_SOURCE" && shasum -a 256 -c "$cpp/psiserve.sha256")
mkdir src
tar xf "$LLVM_ARCHIVE" --strip-components=1 -C src llvm-project-22.1.2.src/{cmake,clang,lld,llvm,third-party,runtimes,libunwind}
export LLVM_PREFIX=${LLVM_PREFIX:-/opt/homebrew/opt/llvm}
export WASI_LIBC_PREFIX=${WASI_LIBC_PREFIX:-/opt/homebrew/opt/wasi-libc}
export WASI_RUNTIMES_PREFIX=${WASI_RUNTIMES_PREFIX:-/opt/homebrew/opt/wasi-runtimes}
export SOURCE_DATE_EPOCH=946684800 LANG=C LC_ALL=C TZ=UTC ZERO_AR_DATE=1
toolchain="$PSISERVE_SOURCE/cmake/llvm-wasi/wasi-llvm-toolchain.cmake"
cmake -S src/llvm -B out -G Ninja -DCMAKE_TOOLCHAIN_FILE="$toolchain" \
    -DCMAKE_INSTALL_PREFIX="$PWD/install" -DCMAKE_BUILD_TYPE=MinSizeRel \
    -DLLVM_TABLEGEN="$LLVM_PREFIX/bin/llvm-tblgen" -DCLANG_TABLEGEN="$LLVM_PREFIX/bin/clang-tblgen" \
    -DCMAKE_CROSSCOMPILING=ON -DUNIX=ON -DLLVM_HOST_TRIPLE=wasm32-wasip1 \
    -DLLVM_DEFAULT_TARGET_TRIPLE=wasm32-wasip1 -DLLVM_TARGETS_TO_BUILD=WebAssembly \
    '-DLLVM_ENABLE_PROJECTS=clang;lld' -DLLVM_BUILD_TOOLS=ON -DLLVM_BUILD_UTILS=OFF \
    -DCLANG_BUILD_TOOLS=ON -DCLANG_ENABLE_STATIC_ANALYZER=OFF -DCLANG_ENABLE_ARCMT=OFF \
    -DCLANG_PLUGIN_SUPPORT=OFF -DCLANG_DEFAULT_CC1_INPROCESS=ON \
    -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_EXAMPLES=OFF \
    -DLLVM_INCLUDE_DOCS=OFF -DLLVM_BUILD_LLVM_DYLIB=OFF -DLLVM_LINK_LLVM_DYLIB=OFF \
    -DLLVM_ENABLE_PLUGINS=OFF -DLLVM_ENABLE_BINDINGS=OFF -DLLVM_ENABLE_THREADS=OFF \
    -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_ZSTD=OFF -DLLVM_ENABLE_TERMINFO=OFF \
    -DLLVM_ENABLE_LIBXML2=OFF -DLLVM_ENABLE_LIBEDIT=OFF -DLLVM_ENABLE_LIBPFM=OFF \
    -DLLVM_ENABLE_Z3_SOLVER=OFF -DLLVM_ENABLE_RTTI=OFF -DLLVM_ENABLE_EH=OFF \
    -DLLVM_ENABLE_CRASH_OVERRIDES=OFF -DLLVM_ENABLE_BACKTRACES=OFF -DLLVM_ENABLE_PIC=OFF \
    -DLLVM_ENABLE_PEDANTIC=OFF -DLLVM_ENABLE_WARNINGS=OFF -DLLVM_CCACHE_BUILD=OFF \
    -DLLVM_APPEND_VC_REV=OFF -DLLVM_ENABLE_LTO=OFF
targets=()
while read -r target; do targets+=("$target"); done < "$here/llvm-libraries.txt"
cmake --build out --target "${targets[@]}" -j"${JOBS:-4}"
