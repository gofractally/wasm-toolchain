#!/usr/bin/env bash
# Run the same pinned Binaryen pass whether or not wasm-opt is on the host PATH.
set -euo pipefail
dir=${1:-out}
export BINARYEN_CORES=1 LC_ALL=C
echo '8f25e9fd5db0fc5f210003aaa432922feb2e52d309e430def2f929e34da9466b  binaryen/bin/wasm-opt' | sha256sum --check -
mkdir -p "$dir/release"
optimize() {
    local source="$dir/bin/$1" target="$dir/release/$2"
    binaryen/bin/wasm-opt "$source" -Os -o "$target.tmp"
    mv -- "$target.tmp" "$target"
    sha256sum "$source" "$target"
}
optimize clang-22 clang.wasm
optimize lld wasm-ld.wasm
