#!/usr/bin/env bash
# Prepare a fresh source build. No checkout, system package or global cache is modified.
set -euo pipefail
usage() {
    echo "Usage: $0 EMPTY_BUILD_DIRECTORY" >&2
    echo "Optional local inputs: LLVM_ARCHIVE, WASI_ARCHIVE, BINARYEN_ARCHIVE, PSISERVE_SOURCE. Set JOBS to limit compilation." >&2
}
if [[ ${1-} == --help ]]; then usage; exit 0; fi
if [[ $# != 1 ]]; then usage; exit 2; fi
[[ $(uname -sm) == "Linux x86_64" ]] || { echo "The pinned build host is x86_64 Linux" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd -P)
mkdir -p -- "$1"
work=$(cd "$1" && pwd -P)
[[ "$work" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo "Use an ordinary path without spaces for CMake flags" >&2; exit 1; }
[[ -z $(find "$work" -mindepth 1 -maxdepth 1 -print -quit) ]] || { echo "Build directory must be empty" >&2; exit 1; }
jobs=${JOBS:-4}
[[ "$jobs" =~ ^[1-9][0-9]*$ ]] || { echo "JOBS must be a positive integer" >&2; exit 1; }
# Pass the archives explicitly to authenticate a local cache without allowing network fallback.
llvm=${LLVM_ARCHIVE:+$(realpath -e "$LLVM_ARCHIVE")}
sdk=${WASI_ARCHIVE:+$(realpath -e "$WASI_ARCHIVE")}
binaryen=${BINARYEN_ARCHIVE:+$(realpath -e "$BINARYEN_ARCHIVE")}
psiserve=${PSISERVE_SOURCE:+$(realpath -e "$PSISERVE_SOURCE")}
cd "$work"
export LC_ALL=C
sha256sum --check "$here/tablegen.sha256"
fetch() {
    local dst=$1 src=$2 url=$3 digest=$4
    mkdir -p "$(dirname "$dst")"
    if [[ -n $src ]]; then
        cp -- "$src" "$dst"
    else
        curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --retry 3 "$url" -o "$dst"
    fi
    printf '%s  %s\n' "$digest" "$dst" | sha256sum --check -
}
fetch llvm.tar.xz "$llvm" \
    https://github.com/llvm/llvm-project/releases/download/llvmorg-22.1.2/llvm-project-22.1.2.src.tar.xz \
    62f2f13ff25b1bb28ea507888e858212d19aafb65e8e72b4a65ee0629ec4ae0c
fetch wasi.tar.gz "$sdk" \
    https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/wasi-sdk-33.0-x86_64-linux.tar.gz \
    0ba8b5bfaeb2adf3f29bab5841d76cf5318ab8e1642ea195f88baba1abd47bce
fetch binaryen.tar.gz "$binaryen" \
    https://github.com/WebAssembly/binaryen/releases/download/version_133/binaryen-version_133-x86_64-linux.tar.gz \
    2dc9c7813f5375db93d96ead4b78222fcc3e2677bbb832297af4797782a37489
revision=e86784e6d7a5085419a10713dea3cdd98804536c
while read -r sum file; do
    [[ $sum =~ ^[a-f0-9]{64}$ && $file == cmake/llvm-wasi/* && $file != *..* ]] || exit 1
    fetch "$file" "${psiserve:+$psiserve/$file}" \
        "https://raw.githubusercontent.com/gofractally/psiserve/$revision/$file" "$sum"
done < "$here/psiserve.sha256"
mkdir src wasi binaryen
tar xf binaryen.tar.gz --strip-components=1 -C binaryen binaryen-version_133/bin/wasm-opt
tar xf llvm.tar.xz --strip-components=1 -C src llvm-project-22.1.2.src/{cmake,clang,lld,llvm,third-party,runtimes,libunwind}
tar xf wasi.tar.gz --strip-components=1 -C wasi
if [[ ${PREPARE_ONLY:-0} == 1 ]]; then exit 0; fi
exec env -i HOME="$work" PATH=/usr/bin:/bin JOBS="$jobs" bash "$here/compile.sh"
