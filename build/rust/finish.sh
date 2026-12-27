#!/usr/bin/env bash
# Optimize the new compiler, then copy the compiler's own matching freestanding libraries.
set -euo pipefail
umask 077
[[ ${JOBS:-1} =~ ^[1-9][0-9]*$ ]] || { echo "JOBS must be a positive integer" >&2; exit 2; }
cd -- "${1:?Supply the completed build directory}"
export LC_ALL=C TZ=UTC SOURCE_DATE_EPOCH=946684800 BINARYEN_CORES=${JOBS:-1}
raw=build/toolchain/bin/rustc.wasm
lib=build/toolchain/lib/rustlib/wasm32-wasip1/lib
[[ -s $raw && -d $lib ]]
echo '8f25e9fd5db0fc5f210003aaa432922feb2e52d309e430def2f929e34da9466b  binaryen/bin/wasm-opt' | sha256sum --check
mkdir -p out
stage=$(mktemp -d "$PWD/out/.stage.XXXXXXXX")
for name in core compiler_builtins; do
    for ext in rlib rmeta; do
        files=("$lib"/lib"$name"-*."$ext")
        [[ ${#files[@]} == 1 && -s ${files[0]} ]] || {
            echo "Expected one matching $name.$ext" >&2
            exit 1
        }
        cp -- "${files[0]}" "$stage/"
    done
done
sha256sum "$raw" >out/compiler.sha256
binaryen/bin/wasm-opt -Oz --strip-debug --strip-producers "$raw" -o "$stage/rustc.wasm"
if grep -aFql -e "$PWD/" -e /Users/ "$stage"/*; then
    echo 'Compiler output includes a build path. Investigate the remapping before release.' >&2
    exit 1
fi
(cd "$stage" && sha256sum -- * > ../release.sha256)
# Keep a previous good result until the new compiler and libraries passed the checks.
if [[ -d out/release ]]; then
    mv -- out/release "$(mktemp -d "$PWD/out/.previous.XXXXXXXX")/"
fi
mv -- "$stage" out/release
cat out/release.sha256
