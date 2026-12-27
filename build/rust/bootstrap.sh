#!/usr/bin/env bash
# Prepare an independent, disposable Linux build directory.
set -euo pipefail
umask 077
[[ ${JOBS:-1} =~ ^[1-9][0-9]*$ ]] || { echo "JOBS must be a positive integer" >&2; exit 2; }
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
[[ $# == 1 && $(uname -sm) == "Linux x86_64" ]] || {
    echo "Usage on x86_64 Linux: $0 NEW_BUILD_DIR" >&2
    exit 2
}
mkdir -- "$1"
cd -- "$1"
[[ $PWD =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo "Use a simple build path" >&2; exit 2; }
if git rev-parse --is-inside-work-tree 2>/dev/null; then
    echo "Place the build outside all Git worktrees" >&2
    exit 2
fi
[[ -z ${ARCHIVE_DIR:-} || $ARCHIVE_DIR == /* ]] || { echo "Use an absolute ARCHIVE_DIR" >&2; exit 2; }
mkdir inputs home
# Use the native binaries directly. Rustup proxies rely on the caller's HOME.
sysroot=$(rustc --print sysroot)
[[ $("$sysroot/bin/rustc" -vV) == *"host: x86_64-unknown-linux-gnu"* ]] || exit 2
ln -s "$sysroot/bin" rust-bin
export HOME=$PWD/home TMPDIR=$PWD/home GIT_TERMINAL_PROMPT=0
export SOURCE_DATE_EPOCH=946684800 TZ=UTC LC_ALL=C.UTF-8
while read -r sum url; do
    file=inputs/${url##*/}
    if [[ -n ${ARCHIVE_DIR:-} && -f $ARCHIVE_DIR/${url##*/} ]]; then
        ln -s "$ARCHIVE_DIR/${url##*/}" "$file"
    else
        curl --proto '=https' --fail --location --show-error --silent --retry 4 --output "$file" "$url"
    fi
    echo "$sum  $file" | sha256sum --check
done < "$here/inputs.sha256"

pin=65c551f87bdbb4aafb9a18caa41a8614189b82fc
git init -q psiserve
git -C psiserve remote add origin https://github.com/gofractally/psiserve.git
git -C psiserve fetch --depth 1 origin "$pin"
git -C psiserve checkout --detach "$pin"
git -C psiserve submodule update --init --depth 1 external/psitri
[[ $(git -C psiserve/external/psitri rev-parse HEAD) == 5521ac22228a6694138c9f6d3b2f4a91bd4f8f76 ]]
sha256sum --check <<'SUMS'
75c284fc0c43d6d90d60e38ccd76a0e4d305c97200ba127b3bf20eca9e5fc7ca  psiserve/scripts/build-rust-wasm.py
f9eeb062b3ca4e08a1ee0f63dbc044cf3077218b900d2af6a2f82ee97267ca27  psiserve/cmake/rust-wasi/rustc-wasip1.patch
dcec332d5b489bfb13719b91f443ce111fe4d7e62da8a53c0e764a6506ef4dc7  psiserve/cmake/rust-wasi/llvm-wasip1.patch
SUMS
git -C psiserve apply "$here/linux.patch"

unpack() {
    mkdir -p "$1"
    tar --no-same-owner --strip-components=1 -C "$1" -xf "inputs/$2"
}
unpack rust 2aa6abf53dc8c597d5f9c6e5f195c4080b5a61bf.tar.gz
unpack rust/library/backtrace d902726a1dcdc1e1c66f73d1162181b5423c645b.tar.gz
(cd rust && git apply ../psiserve/cmake/rust-wasi/rustc-wasip1.patch)
# Skip the unrelated native MLIR, Flang and diagnostic tools (~8 GiB).
mkdir host
tar --no-same-owner --strip-components=1 -C host -xf inputs/LLVM-22.1.2-Linux-X64.tar.xz \
    LLVM-22.1.2-Linux-X64/{include,lib} \
    LLVM-22.1.2-Linux-X64/bin/{clang,clang++,clang-22,lld,wasm-ld,llvm-ar,llvm-ranlib,llvm-config,llvm-dis,llvm-tblgen,llvm-nm,llvm-objcopy,llvm-readobj,llvm-strip}
unpack sdk wasi-sdk-33.0-x86_64-linux.tar.gz
unpack binaryen binaryen-version_133-x86_64-linux.tar.gz
mkdir llvm
tar --no-same-owner --strip-components=1 -C llvm -xf inputs/llvm-project-22.1.2.src.tar.xz \
    --wildcards --exclude='*/test/*' --exclude='*/unittests/*' \
    '*/llvm/*' '*/lld/*' '*/cmake/*' '*/third-party/*'

# WASI SDK 33 separates the no-exceptions C++ runtime. The cross build expects
# the libc and runtimes layout used by the downstream CMake toolchain.
ln -s noeh/c++ sdk/share/wasi-sysroot/include/wasm32-wasip1/c++
for lib in libc++.a libc++abi.a; do
    ln -s "noeh/$lib" "sdk/share/wasi-sysroot/lib/wasm32-wasip1/$lib"
done
ln -s ../lib/clang/22 sdk/share/wasi-runtimes
ln -s "$PWD/sdk/lib/clang/22/lib/wasm32-unknown-wasip1" host/lib/clang/22/lib/wasm32-unknown-wasip1
mv host/bin/wasm-ld host/bin/wasm-ld.orig
ln -s "$PWD/sdk/bin/wasm-ld" host/bin/wasm-ld

cmake -S psiserve/cmake/rust-wasi/runner -B runtime -G Ninja \
    -DCMAKE_C_COMPILER=clang-20 -DCMAKE_CXX_COMPILER=clang++-20 -DCMAKE_BUILD_TYPE=Release
cmake --build runtime --target psizam-wasi --parallel "${JOBS:-4}"
exec "$here/compile.sh" "$PWD"
