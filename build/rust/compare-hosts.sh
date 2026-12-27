#!/usr/bin/env bash
# Compare this bootstrap's native and WASI compilers on identical freestanding inputs.
set -euo pipefail
umask 077
ulimit -c 0
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
cd -- "${1:?Supply a completed Rust source build directory}"
root=$PWD
export HOME=$root/home TMPDIR=$root/home PATH=/usr/bin:/bin
export LC_ALL=C.UTF-8 TZ=UTC SOURCE_DATE_EPOCH=946684800
host=$root/host/bin
dir=$(mktemp -d "$root/build/host-check.XXXXXXXX")
echo "Probe files: $dir"
cd "$dir"
mkdir tmp
cp "$here/../../examples/gray.rs" "$here/generic.rs" .
# Call the same LLD WebAssembly API that the WASI rustc patch uses. The ordinary
# SDK linker can have a different patch version. Drop rustc's driver selection.
cat >link.cpp <<'CPP'
#include "lld/Common/Driver.h"
#include "lld/Common/CommonLinkerContext.h"
#include "llvm/Support/raw_ostream.h"
LLD_HAS_DRIVER(wasm)
int main(int argc, const char **argv) {
  bool ok = lld::wasm::link({argv, static_cast<size_t>(argc)}, llvm::outs(), llvm::errs(), false, false);
  lld::CommonLinkerContext::destroy();
  return ok ? 0 : 1;
}
CPP
"$host/clang++" -std=c++17 -I"$root/host/include" -L"$root/host/lib" link.cpp -o wasm-driver \
    -llldWasm -llldCommon $("$host/llvm-config" --link-static --libs all --system-libs)
cat >wasm-ld <<'SH'
#!/bin/sh
if [ "$1" = "-flavor" ] && [ "$2" = "wasm" ]; then shift 2; fi
exec "$(dirname "$0")/wasm-driver" "$@"
SH
chmod 700 wasm-ld
export PATH=$PWD:$PATH TMPDIR=$PWD/tmp PSISERVE_WASM_CWD=$PWD
clean=(env -i "HOME=$HOME" "PATH=$PATH" "PSISERVE_WASM_CWD=$PWD" LC_ALL=C.UTF-8 TZ=UTC SOURCE_DATE_EPOCH=946684800)
native=("${clean[@]}" "TMPDIR=$TMPDIR" "$root/build/native-build/x86_64-unknown-linux-gnu/stage1/bin/rustc")
wasm=("${clean[@]}" TMPDIR=/tmp "$root/runtime/bin/psizam-wasi" --backend=jit --max-call-depth=4096
    "--dir=.:$PWD" "--dir=$PWD:$PWD" "--dir=$root/build/toolchain:$root/build/toolchain"
    "--dir=/tmp:$PWD/tmp" "$root/build/toolchain/bin/rustc.wasm")
common=(--sysroot "$root/build/toolchain" --target wasm32-wasip1 --edition 2021
    --crate-type cdylib --color never -Cpanic=abort -Copt-level=z -Ccodegen-units=1
    -Cstrip=symbols -Clink-arg=--lto-O2 -Clink-arg=--threads=1 -Clink-self-contained=no
    -Clinker=wasm-ld "--remap-path-prefix=$root=/probe")
"${native[@]}" -vV
"${wasm[@]}" -vV
./wasm-ld --version
for source in gray generic; do
    cp "$source.rs" lib.rs
    sha256sum lib.rs
    for kind in wasm bc o; do
        case "$kind" in
            wasm) extra=(-Clinker-plugin-lto);;
            bc) extra=(-Clinker-plugin-lto --emit=obj);;
            o) extra=(--emit=obj);;
        esac
        args=("${common[@]}" "${extra[@]}" lib.rs -o "main.$kind")
        "${native[@]}" "${args[@]}"
        mv "main.$kind" "$source-native.$kind"
        "${wasm[@]}" "${args[@]}"
        mv "main.$kind" "$source-wasm.$kind"
        sha256sum "$source-native.$kind" "$source-wasm.$kind"
        if [[ $kind == bc ]]; then
            if ! cmp -s "$source-native.bc" "$source-wasm.bc"; then
                echo "Bitcode bytes differ. Comparing disassembled IR."
            fi
            for mode in native wasm; do
                "$host/llvm-dis" -o - < "$source-$mode.bc" > "$source-$mode.ll"
            done
            cmp "$source-native.ll" "$source-wasm.ll"
        else
            cmp "$source-native.$kind" "$source-wasm.$kind"
        fi
    done
done
