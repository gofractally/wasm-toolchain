#!/bin/sh
# Stage the native drivers and pinned Wasm modules together. The input runner
# must already have its final signature. Use bsdtar with a clean staging area.
set -eu
test "$#" = 5 || { echo "usage: pack-native.sh TARGET RUNNER COMPILERS NOTICES OUT" >&2;exit 2; }
case "$1" in macos-arm64|linux-x86_64) ;; *) exit 2;; esac
repo=$(cd "$(dirname "$0")/.." && pwd -P)
test -x "$2"
test -s "$4"
grep -Fq "Cargo.lock SHA-256: $(shasum -a 256 "$repo/native/Cargo.lock" | cut -d ' ' -f 1)" "$4"
mkdir -p "$5"
out=$(cd "$5" && pwd -P)
name=wasm-toolchain-$1
test ! -e "$out/$name.tar.gz"
tmp=$(mktemp -d "$out/.stage.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
root="$tmp/$name"
mkdir -p "$root/bin" "$root/compilers" "$root/qa"
cp "$2" "$root/bin/wasm-toolchain"
for cmd in clang clang++ rustc llvm-ar llvm-ranlib wasm-ld wasm-opt wasm-as; do
    ln -s wasm-toolchain "$root/bin/$cmd"
done
cp "$repo/LICENSE" "$repo/native/NOTICE.md" "$repo/native/DRIVERS.md" "$root"
ln -s DRIVERS.md "$root/README.md"
cp "$4" "$root/THIRD-PARTY.txt"
cp -R "$repo/qa/drivers" "$root/qa/"
for pack in cpp rust optimizer binutils; do
    dir="$root/compilers/$pack"
    mkdir "$dir"
    cp -R "$3/$pack/tools" "$3/$pack/licenses" "$3/$pack/NOTICE.md" "$dir/"
    if [ "$pack" = binutils ]; then
        cp "$repo/build/binutils/tools.sha256" "$dir/"
        (cd "$dir" && shasum -a 256 -c tools.sha256)
    else
        cp "$3/$pack/LICENSE" "$3/$pack/inputs.json" "$dir/"
    fi
done
mkdir "$root/compilers/cpp/examples" "$root/compilers/rust/examples"
cp "$repo/examples/gray.cpp" "$root/compilers/cpp/examples/"
cp "$repo/examples/gray.rs" "$root/compilers/rust/examples/"
cd "$tmp"
export COPYFILE_DISABLE=1 LC_ALL=C
find "$name" -name .DS_Store -delete
find "$name" -type f -exec chmod 644 {} +
chmod 755 "$name/bin/wasm-toolchain" "$name/qa/drivers/run.sh" "$name/qa/drivers/wasi/build.sh"
find "$name" -type d -exec chmod 755 {} +
TZ=UTC find "$name" -exec touch -h -t 200001010000.00 {} +
find "$name" -print | sort >files
tar --no-recursion --uid 0 --gid 0 --uname root --gname root --no-xattrs -cf kit.tar -T files
gzip -n -5 -c kit.tar >kit.tar.gz
mv kit.tar.gz "$out/$name.tar.gz"
