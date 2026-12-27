#!/usr/bin/env bash
# Two source builds in new paths. Input archives can be reused, compiled objects cannot.
set -euo pipefail
if [[ $# != 1 ]]; then
    echo "Usage: $0 EMPTY_PARENT_DIRECTORY" >&2
    exit 2
fi
here=$(cd "$(dirname "$0")" && pwd -P)
mkdir -p -- "$1"
work=$(cd "$1" && pwd -P)
[[ -z $(find "$work" -mindepth 1 -maxdepth 1 -print -quit) ]] || { echo "Use a new parent directory" >&2; exit 1; }
first="$work/first"
second="$work/second-at-a-different-path"
"$here/bootstrap.sh" "$first"
LLVM_ARCHIVE="$first/llvm.tar.xz" WASI_ARCHIVE="$first/wasi.tar.gz" \
    BINARYEN_ARCHIVE="$first/binaryen.tar.gz" PSISERVE_SOURCE="$first" \
    "$here/bootstrap.sh" "$second"
"$here/compare.sh" "$first" "$second"
