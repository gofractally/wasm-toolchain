#!/usr/bin/env bash
# Reuse downloaded archives only. Unpack fresh inputs at different paths.
set -euo pipefail
[[ $# == 1 ]] || { echo "Usage: $0 EMPTY_PARENT_DIRECTORY" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd -P)
mkdir -p -- "$1"
base=$(cd "$1" && pwd -P)
[[ -z $(find "$base" -mindepth 1 -maxdepth 1 -print -quit) ]] || { echo "Use an empty directory." >&2; exit 1; }
first="$base/first"
second="$base/second-independent-build"
export PREPARE_ONLY=0
"$here/bootstrap.sh" "$first"
OPTIMIZER_CRATE="$first/inputs/wasm-opt-sys-0.133.0.crate" \
    WASI_ARCHIVE="$first/inputs/wasi.tar.gz" BINARYEN_ARCHIVE="$first/inputs/binaryen.tar.gz" \
    WASI_TARGET_ARCHIVE="$first/inputs/wasi-target.tar.gz" "$here/bootstrap.sh" "$second"
for file in build/wasm-opt-build/bin/wasm-opt out/wasm-opt.wasm; do
    cmp "$first/$file" "$second/$file"
    sha256sum "$first/$file" "$second/$file"
done
