#!/bin/sh
set -eu
sdk=$1
runner=$2
export WASM_TOOLCHAIN_ROOT=$3
src=$4
out=$5
test -x "$runner"
mkdir "$out"
cd "$out"
cp "$src/main.cpp" "$src/main.c" .
rt=$sdk/share/wasi-sysroot
resource=$sdk/lib/clang/22
l=$rt/lib/wasm32-wasip1
b=$resource/lib/wasm32-unknown-wasip1
export WASM_TOOLCHAIN_READ="$rt:$resource"
for cmd in clang++ clang wasm-ld;do ln -s "$runner" "$cmd";done
./clang++ --target=wasm32-wasip1 -std=c++20 -fno-exceptions -fno-stack-protector -O2 -flto=full --sysroot="$rt" -resource-dir "$resource" -isystem "$rt/include/wasm32-wasip1/noeh/c++/v1" -Werror=date-time -c main.cpp -o main.o
./wasm-ld -m wasm32 --threads=1 --lto-O2 --strip-all -L"$b" -L"$l/noeh" -L"$l" "$l/crt1-command.o" main.o -lc++ -lc++abi -lc "$b/libclang_rt.builtins.a" -o main.wasm
./clang --target=wasm32-wasip1 -std=c17 -fno-stack-protector -O2 --sysroot="$rt" -resource-dir "$resource" -Werror=date-time -c main.c -o c17.o
./wasm-ld -m wasm32 --threads=1 --strip-all -L"$l" "$l/crt1-command.o" c17.o -lc "$b/libclang_rt.builtins.a" -o c17.wasm
