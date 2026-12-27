#!/usr/bin/env bash
# Rebuild wasm-opt from the pinned Binaryen crate. No system installs or Cargo checkout.
set -euo pipefail

if [[ $# != 1 || ${1:-} == --help ]]; then
    echo "Usage: [JOBS=2] $0 EMPTY_BUILD_DIRECTORY" >&2
    echo "Optional local archives: WASI_ARCHIVE, BINARYEN_ARCHIVE, OPTIMIZER_CRATE, WASI_TARGET_ARCHIVE." >&2
    [[ ${1:-} == --help ]] && exit 0
    exit 2
fi
[[ $(uname -sm) == "Linux x86_64" ]] || { echo "Use x86-64 Linux for the pinned SDK." >&2; exit 1; }
jobs=${JOBS:-2}
[[ $jobs =~ ^[1-9][0-9]*$ ]] || { echo "JOBS must be a positive integer." >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd -P)
mkdir -p -- "$1"
root=$(cd "$1" && pwd -P)
[[ $root =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo "Use a build directory without spaces or special characters." >&2; exit 1; }
[[ -z $(find "$root" -mindepth 1 -maxdepth 1 -print -quit) ]] || { echo "Use a new, empty directory." >&2; exit 1; }
umask 077
mkdir "$root"/{inputs,sdk,binaryen,build,out}
fetch() {
    local target="$root/inputs/$1"
    if [[ -n $2 ]]; then
        cp -- "$2" "$target"
    else
        curl -q --proto '=https' --proto-redir '=https' --fail --location --silent --show-error --retry 3 "$3" -o "$target"
    fi
    printf '%s  %s\n' "$4" "$target" | sha256sum --check
}
fetch wasm-opt-sys-0.133.0.crate "${OPTIMIZER_CRATE:-}" \
    https://static.crates.io/crates/wasm-opt-sys/wasm-opt-sys-0.133.0.crate \
    03c1c931b77fa3387f8e71af53b4e01ab7f886b00174a5142a0ead5ef47d9158
fetch wasi.tar.gz "${WASI_ARCHIVE:-}" \
    https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/wasi-sdk-33.0-x86_64-linux.tar.gz \
    0ba8b5bfaeb2adf3f29bab5841d76cf5318ab8e1642ea195f88baba1abd47bce
fetch binaryen.tar.gz "${BINARYEN_ARCHIVE:-}" \
    https://github.com/WebAssembly/binaryen/releases/download/version_133/binaryen-version_133-x86_64-linux.tar.gz \
    2dc9c7813f5375db93d96ead4b78222fcc3e2677bbb832297af4797782a37489
# The compatibility profile uses the same WebAssembly target library as
# PsiDE, independent of the architecture that runs clang and wasm-ld.
opts=()
if [[ ${LINUX_SYSROOT_ONLY:-0} != 1 ]]; then
    fetch wasi-target.tar.gz "${WASI_TARGET_ARCHIVE:-}" \
        https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/wasi-sdk-33.0-arm64-macos.tar.gz \
        85c997a2665ead91673b5bb88b7d0df3fc8900df3bfa244f720d478187bbdc78
    mkdir "$root/abi"
    tar -xOzf "$root/inputs/wasi-target.tar.gz" \
        wasi-sdk-33.0-arm64-macos/share/wasi-sysroot/lib/wasm32-wasip1/eh/libc++abi.a > "$root/abi/libc++abi.a"
    opts+=(--pside-abi "$root/abi/libc++abi.a")
fi
cd "$root"
tar -xzf inputs/wasi.tar.gz --strip-components=1 -C sdk
tar -xzf inputs/binaryen.tar.gz --strip-components=1 -C binaryen binaryen-version_133/bin/wasm-opt
if [[ ${PREPARE_ONLY:-0} == 1 ]]; then exit 0; fi
cd build
env -i HOME="$root" PATH="$root/binaryen/bin:/usr/bin:/bin" TMPDIR="$root" \
    LANG=C LC_ALL=C TZ=UTC SOURCE_DATE_EPOCH=1704067200 BINARYEN_CORES=1 \
    python3 "$here/build-binaryen.py" "$root/inputs/wasm-opt-sys-0.133.0.crate" \
    "$root/sdk" "$root/out/wasm-opt.wasm" -j "$jobs" "${opts[@]}"
cd "$root"
if [[ ${LINUX_SYSROOT_ONLY:-0} == 1 ]]; then
    sha256sum --check "$here/linux-only.sha256"
else
    sha256sum --check "$here/pside.sha256"
fi
