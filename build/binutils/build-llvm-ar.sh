#!/usr/bin/env bash
# Link LLVM ar with Psiserve's WASI layer. Run in a clean directory.
set -euo pipefail
: "${LLVM_SRC:?LLVM project root}" "${LLVM_BUILD:?LLVM build directory}" "${PSISERVE_SOURCE:?Psiserve checkout}"
here=$(cd "$(dirname "$0")" && pwd -P)
cpp="${CPP_RECIPE:-$here/../cpp}"
[[ ! -e llvm-ar.wasm && ! -e llvm-ar.raw.wasm ]] || { echo 'Use a fresh output directory' >&2; exit 1; }
export BINARYEN_CORES=1 LC_ALL=C SOURCE_DATE_EPOCH=946684800 TZ=UTC
prefix=${LLVM_PREFIX:-/opt/homebrew/opt/llvm}
sys=${WASI_LIBC_PREFIX:-/opt/homebrew/opt/wasi-libc}/share/wasi-sysroot
rt=${WASI_RUNTIMES_PREFIX:-/opt/homebrew/opt/wasi-runtimes}/share
target=wasm32-wasip1
compat="$PSISERVE_SOURCE/cmake/llvm-wasi"
(cd "$PSISERVE_SOURCE" && shasum -a 256 -c "$cpp/psiserve.sha256")
tool="$LLVM_SRC/llvm/tools/llvm-ar"
driver="$LLVM_BUILD/tools/llvm-ar"
[[ $("$prefix/bin/clang" --version) == *'22.1.2'* ]]
[[ $(wasm-ld --version) == *'22.1.2'* ]]
[[ $(wasm-opt --version) == 'wasm-opt version 133' ]]
[[ $(shasum -a 256 "$tool/llvm-ar.cpp" | cut -d' ' -f1) == 392ebb9d3c566de5bd47b9c85e848797456cfc8b41a04246e05b373345522912 ]]
[[ $(shasum -a 256 "$driver/llvm-ar-driver.cpp" | cut -d' ' -f1) == 6125c7e88214cdfae9e82ad51c8c8f1411e17709da3ab39fee2c2dfb36895e54 ]]

common=(--target="$target" --sysroot="$sys" -isystem "$compat/wasi_compat"
    -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_MMAN -D_WASI_EMULATED_PROCESS_CLOCKS
    -fno-exceptions -DLLVM_ON_UNIX=1 -DCLANG_BUILD_STATIC -DBYTE_ORDER=1234
    -DLITTLE_ENDIAN=1234 -DBIG_ENDIAN=4321 -Os -DNDEBUG -fno-ident)
cxx=(-isystem "$rt/wasi-sysroot/include/$target/c++/v1" -stdlib=libc++
     -fvisibility-inlines-hidden -ffunction-sections -fdata-sections -std=c++17
     -funwind-tables -fno-rtti -DLLVM_BUILD_STATIC -D_FILE_OFFSET_BITS=64
     -D_LARGEFILE_SOURCE -D__STDC_CONSTANT_MACROS -D__STDC_FORMAT_MACROS
     -D__STDC_LIMIT_MACROS -I"$driver" -I"$tool" -I"$LLVM_BUILD/include"
     -I"$LLVM_SRC/llvm/include" "-ffile-prefix-map=$LLVM_SRC=/sdk"
     "-ffile-prefix-map=$LLVM_BUILD=/build")
# WASI libc uses a one-byte sigset_t. The fallback in the compatibility
# signal.h is 128 bytes if included before any system type declarations.
"$prefix/bin/clang" "${common[@]}" -include sys/types.h -c "$compat/wasi_llvm_stubs.c" -o wasi_llvm_stubs.o
for file in "$tool/llvm-ar.cpp" "$driver/llvm-ar-driver.cpp"; do
    "$prefix/bin/clang++" "${common[@]}" "${cxx[@]}" -c "$file" -o "${file##*/}.o"
done
libs=()
while read -r name; do
    lib="$LLVM_BUILD/lib/lib$name.a"
    if [[ $name == LLVMDlltoolDriver && ! -f $lib ]]; then
        lib="${LLVM_DLLTOOL_LIBRARY:?Missing LLVMDlltoolDriver target}"
    fi
    libs+=("$lib")
done < "$here/llvm-libraries.txt"
"$prefix/bin/clang++" "${common[@]}" -stdlib=libc++ -L"$rt/wasi-sysroot/lib/$target" \
    -L"$rt/wasi-runtimes/lib/wasm32-unknown-wasip1" -lc++ -lc++abi \
    -lwasi-emulated-signal -lwasi-emulated-mman -lwasi-emulated-process-clocks \
    wasi_llvm_stubs.o -fno-pie -Wl,--gc-sections llvm-ar.cpp.o llvm-ar-driver.cpp.o \
    -o llvm-ar.raw.wasm "${libs[@]}" -lm -Wl,-z,stack-size=8388608 -Wl,--threads=1 \
    --no-wasm-opt -Wl,--strip-debug
wasm-opt llvm-ar.raw.wasm -Os -o llvm-ar.wasm
shasum -a 256 llvm-ar.wasm
[[ $(shasum -a 256 llvm-ar.wasm | cut -d' ' -f1) == $(awk '/llvm-ar.wasm$/ {print $1}' "$here/tools.sha256") ]]
