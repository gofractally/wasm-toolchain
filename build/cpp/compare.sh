#!/usr/bin/env bash
# Compare independent builds, not just relinks or repeated downloads.
set -euo pipefail
if [[ $# != 2 ]]; then
    echo "Usage: $0 FIRST_BUILD_DIRECTORY SECOND_BUILD_DIRECTORY" >&2
    exit 2
fi
a=$(realpath -e "$1")
b=$(realpath -e "$2")
[[ $a != "$b" ]] || { echo 'Expected independent build roots' >&2; exit 1; }
for tool in clang.wasm wasm-ld.wasm; do
    left="$a/out/release/$tool"
    right="$b/out/release/$tool"
    [[ -s $left && -s $right && ! $left -ef $right ]] || {
        echo "Missing or shared output for $tool" >&2; exit 1;
    }
    cmp -- "$left" "$right"
    if LC_ALL=C grep -aFq -e "$a/" -e "$b/" "$left"; then
        echo "$tool contains an absolute build prefix" >&2
        exit 1
    fi
done
(cd "$a/out/release" && sha256sum clang.wasm wasm-ld.wasm)
