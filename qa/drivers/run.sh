#!/bin/sh
set -eu
here=$(cd "$(dirname "$0")" && pwd -P)
exe=$1
export WASM_TOOLCHAIN_ROOT=$2
output=$3
case "$exe:$WASM_TOOLCHAIN_ROOT:$output" in /*:/*:/*) ;; *) echo "use absolute paths for runner, compiler packs and a new work directory";exit 2;;esac
test -x "$exe"
test -s "$WASM_TOOLCHAIN_ROOT/rust/tools/rustc.wasm"
umask 077
mkdir "$output"
cd "$output"
export DRIVER_BIN="$output/bin"
cp -R "$here/cargo" ./cargo
mkdir -p "$DRIVER_BIN" cache cargo-home
for tool in clang++ clang wasm-ld rustc wasm-opt wasm-as llvm-ar llvm-ranlib;do ln -s "$exe" "$DRIVER_BIN/$tool"; done
modules=$(cmake -P "$here/cmake/modules.cmake" 2>&1)
export WASM_TOOLCHAIN_READ="$here/cmake:$modules"
export WASM_TOOLCHAIN_WRITE="$output"
export WASM_TOOLKIT_CACHE_DIR="${WASM_TOOLKIT_CACHE_DIR:-$output/cache}"
export CARGO_HOME="$output/cargo-home"
export CARGO_TARGET_DIR="$output/cargo/target"
export RUSTC="$DRIVER_BIN/rustc"
export CARGO_INCREMENTAL=0
unset RUSTFLAGS CARGO_ENCODED_RUSTFLAGS RUSTC_WRAPPER RUSTC_WORKSPACE_WRAPPER
if [ "${REMAP:-0}" = 1 ];then export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$output/cargo=/workspace";fi
export CARGO_PROFILE_DEV_DEBUG=0
if [ "${SERVICE:-0}" = 1 ]; then
  socket_dir=$(mktemp -d /tmp/wt.XXXXXXXX)
  export WASM_TOOLCHAIN_SOCKET="$socket_dir/compiler.sock"
  WASM_TOOLCHAIN_TRACE=1 "$exe" serve "$WASM_TOOLCHAIN_SOCKET" >service.log 2>&1 &
  helper=$!
  trap 'kill "$helper" 2>/dev/null || :; wait "$helper" 2>/dev/null || :; rm -f "$WASM_TOOLCHAIN_SOCKET"; rmdir "$socket_dir"' EXIT
  count=0
  while [ ! -S "$WASM_TOOLCHAIN_SOCKET" ];do
    count=$((count+1))
    [ "$count" -lt 100 ] && kill -0 "$helper" 2>/dev/null || { cat service.log;exit 1; }
    sleep 0.05
  done
else
  unset WASM_TOOLCHAIN_SOCKET
fi
status=0
(
  cmake -G Ninja -S "$here/cmake" -B build -DCMAKE_TOOLCHAIN_FILE="$here/cmake/wasm.cmake" -DCMAKE_BUILD_TYPE=Release &&
  cmake --build build -j2 --verbose &&
  test -s build/sum.wasm &&
  "$DRIVER_BIN"/llvm-ar t build/libarithmetic.a |grep arithmetic.cpp
) >cmake.log 2>&1 || status=1
tail -20 cmake.log
(
  cd cargo &&
  cargo build --offline --target wasm32-wasip1 -vv -j2 &&
  test -s target/wasm32-wasip1/debug/libwasi_driver.rlib
) >cargo.log 2>&1 || status=1
tail -5 cargo.log |cut -c1-200
(
  echo '(module (func (export "answer") (result i32) (i32.const 42)))' > answer.wat &&
  "$DRIVER_BIN"/wasm-as answer.wat -o answer.wasm &&
  test -s answer.wasm &&
  "$DRIVER_BIN"/wasm-opt answer.wasm -Oz -o optimized.wasm &&
  test -s optimized.wasm
) >binaryen.log 2>&1 || status=1
cat binaryen.log
(
  "$DRIVER_BIN"/clang++ --target=wasm32-wasip1 -ffreestanding -nostdinc -nostdlib -O2 -Wl,--no-entry,--export=sum,--strip-all "$here/cmake/sum.cpp" "$here/cmake/arithmetic.cpp" -o planned.wasm &&
  test -s planned.wasm
) >planned.log 2>&1 || status=1
cat planned.log
[ ! -f service.log ] || cat service.log
exit "$status"
