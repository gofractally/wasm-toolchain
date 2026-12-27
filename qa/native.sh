#!/bin/sh
# Compare the native runner with the v0.1.0-rc.1 Node and browser fixtures.
set -eu
[ "$#" -eq 2 ] || { echo "Usage: $0 BINARY UNPACKED_PACKS" >&2; exit 2; }
bin=$1
packs=$2
umask 077
work=$(mktemp -d /tmp/wasm-toolchain.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
export HOME="$work/home" XDG_CACHE_HOME="$work/cache" TMPDIR="$work/tmp"
unset WASM_TOOLKIT_CACHE_DIR
mkdir "$HOME" "$XDG_CACHE_HOME" "$TMPDIR"

check_hash() {
    if command -v sha256sum >/dev/null 2>&1; then
        digest=$(sha256sum < "$1")
    else
        digest=$(shasum -a 256 < "$1")
    fi
    [ "${digest%% *}" = "$2" ] || { echo "Unexpected digest for $1: $digest" >&2; exit 1; }
}

run() {
    "$bin" --tools "$1" --stats "$2" -o "$3" 2>"$work/stats"
}

# Use the same private pack path for the cold, warm and tampered runs.
cp -R "$packs/cpp" "$work/cpp"
cpp="$work/cpp/examples/gray.cpp"
run "$work" "$cpp" "$work/cold.wasm" || { cat "$work/stats" >&2; exit 1; }
grep -E 'jit hits=0 misses=2([[:space:]]|$)' "$work/stats"
check_hash "$work/cold.wasm" b13c40baa90afe299a4328b6d0d329ac350eff360f3f4295e50c1f3b348b32de
run "$work" "$cpp" "$work/warm.wasm" || { cat "$work/stats" >&2; exit 1; }
grep -E 'jit hits=2 misses=0([[:space:]]|$)' "$work/stats"
cmp "$work/cold.wasm" "$work/warm.wasm"

# Same source path, different code. Both compiler modules must hit the JIT
# cache while the actual program is rebuilt and changes.
printf '%s\n' 'extern "C" int answer() {return 42;}' >"$cpp"
run "$work" "$cpp" "$work/changed.wasm" || { cat "$work/stats" >&2; exit 1; }
grep -E 'jit hits=2 misses=0([[:space:]]|$)' "$work/stats"
if cmp -s "$work/cold.wasm" "$work/changed.wasm"; then echo 'Stale project output' >&2; exit 1; fi
printf '%s\n' 'invalid C++' >"$cpp"
if run "$work" "$cpp" "$work/invalid.wasm"; then echo 'Accepted invalid source' >&2; exit 1; fi
grep -q 'jit hits=2 misses=0' "$work/stats"
[ ! -e "$work/invalid.wasm" ]
cp "$packs/cpp/examples/gray.cpp" "$cpp"

run "$packs" "$packs/rust/examples/gray.rs" "$work/rust.wasm" || { cat "$work/stats" >&2; exit 1; }
check_hash "$work/rust.wasm" a4c22fdc8eae58e533eb0d682544ac828aaba1eef4cb502bdb356b83852a61ec
run "$packs" "$work/rust.wasm" "$work/optimized.wasm" || { cat "$work/stats" >&2; exit 1; }
check_hash "$work/optimized.wasm" 1bee0d1e052fce9d37bf3bd569712dbd6c41f24e669812ec2467d38836129223

if run "$work" "$cpp" "$work/rust.wasm"; then echo 'Accepted existing output' >&2; exit 1; fi
check_hash "$work/rust.wasm" a4c22fdc8eae58e533eb0d682544ac828aaba1eef4cb502bdb356b83852a61ec

# Alter the trailing target feature name without changing module length.
clang="$work/cpp/tools/clang.wasm"
size=$(wc -c < "$clang")
printf X | dd of="$clang" bs=1 seek=$((size - 1)) conv=notrunc 2>/dev/null
if run "$work" "$cpp" "$work/bad.wasm"; then echo 'Accepted modified compiler' >&2; exit 1; fi
grep -q "tool integrity check failed" "$work/stats"
[ ! -e "$work/bad.wasm" ]
echo 'Native compiler smoke tests passed.'
