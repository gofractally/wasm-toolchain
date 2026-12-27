#!/usr/bin/env bash
# Compare the raw compiler, complete target sysroot and five release files.
set -euo pipefail
[[ $# == 2 ]] || { echo "Usage: $0 FIRST_BUILD SECOND_BUILD" >&2; exit 2; }
a=$(realpath -e "$1")
b=$(realpath -e "$2")
[[ $a != "$b" ]] || { echo "Use separate build directories" >&2; exit 2; }
compare() {
    [[ -s $a/$1 && -s $b/$1 && ! $a/$1 -ef $b/$1 ]] || {
        echo "Missing or shared file $1" >&2
        exit 1
    }
    cmp -- "$a/$1" "$b/$1"
}
compare build/toolchain/bin/rustc.wasm
diff -qr --no-dereference "$a/build/toolchain/lib" "$b/build/toolchain/lib"
compare out/release.sha256
for work in "$a" "$b"; do
    (cd "$work/out/release" && sha256sum --check ../release.sha256)
done
for file in "$a"/out/release/*; do
    compare "out/release/${file##*/}"
done
cat "$a/out/release.sha256"
