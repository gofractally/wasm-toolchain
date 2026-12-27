#!/usr/bin/env bash
# Compare against a trusted native LLVM and Binaryen on PATH.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
tools=$(cd "${1:?pass the binutils/tools directory}" && pwd -P)
(cd "$tools/.." && shasum -a 256 -c "$here/tools.sha256")
testdir=$(mktemp -d)
trap 'rm -rf "$testdir"' EXIT
cd "$testdir"
ln -s "$tools/llvm-ar.wasm" llvm-ar
ln -s "$tools/llvm-ar.wasm" llvm-ranlib
guest() { wasmtime run -C cache=n --dir . -W exceptions=y "$@"; }
echo 'int foo(void) {return 7;}' >foo.c
echo 'int bar(void) {return 35;}' >bar.c
echo 'int foo(void); int bar(void); int answer(void){return foo()+bar();}' >main.c
clang -target wasm32-unknown-unknown -Oz -c foo.c -o foo.o
clang -target wasm32-unknown-unknown -Oz -flto -c bar.c -o long_file_name_in_library.o
clang -target wasm32-unknown-unknown -Oz -c main.c -o main.o
llvm-ar rcs libref.a foo.o long_file_name_in_library.o
guest ./llvm-ar rcs libtest.a foo.o long_file_name_in_library.o
cmp libref.a libtest.a
guest ./llvm-ranlib libtest.a
cmp libref.a libtest.a
wasm-ld --no-entry --export=answer -o linked.wasm main.o libtest.a
[[ $(wasmtime run -C cache=n --invoke answer linked.wasm) == 42 ]]
guest ./llvm-ar d libtest.a foo.o
[[ $(guest ./llvm-ar t libtest.a) == long_file_name_in_library.o ]]
echo '(module (func $answer (export "answer") (result i32) (i32.const 42)))' >answer.wat
wasm-as answer.wat -o native.wasm
guest "$tools/wasm-as.wasm" answer.wat -o guest.wasm
cmp native.wasm guest.wasm
[[ $(wasmtime run -C cache=n --invoke answer guest.wasm) == 42 ]]
echo '(module (func (result i32)))' >bad.wat
if guest "$tools/wasm-as.wasm" bad.wat -o bad.wasm 2>bad.log; then exit 1; fi
[[ ! -f bad.wasm ]]
grep -q 'error:' bad.log
echo 'Archive, archive index, object + bitcode link, assembly, execution and validation passed.'
