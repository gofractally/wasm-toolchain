#!/usr/bin/env bash
# Reuse the optimizer recipe, changing just the selected Binaryen tool.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
base="${BINARYEN_RECIPE:-$here/../optimizer}"
: "${WASI_TARGET_ARCHIVE:?path to the arm64 Mac WASI SDK 33 archive}"
: "${OPTIMIZER_CRATE:?path to wasm-opt-sys-0.133.0.crate}"
[[ $(shasum -a 256 "$WASI_TARGET_ARCHIVE" | cut -d' ' -f1) == 85c997a2665ead91673b5bb88b7d0df3fc8900df3bfa244f720d478187bbdc78 ]]
[[ ! -e wasm-as.wasm && ! -e wasi-sdk-33.0-arm64-macos && ! -e build-binaryen.py && ! -e binaryen-build.cmake ]] || { echo 'Use a fresh output directory' >&2; exit 1; }
tar -xzf "$WASI_TARGET_ARCHIVE"
sdk="$PWD/wasi-sdk-33.0-arm64-macos"
cp "$base/binaryen-build.cmake" .
sed -e 's/wasm-opt with CMake/wasm-as with CMake/g' \
    -e 's/"wasm-opt"\], check=True/"wasm-as"], check=True/g' \
    -e 's|build / "bin/wasm-opt"|build / "bin/wasm-as"|g' \
    "$base/build-binaryen.py" >build-binaryen.py
python3 -B build-binaryen.py "$OPTIMIZER_CRATE" "$sdk" wasm-as.wasm -j "${JOBS:-4}" \
    --pside-abi "$sdk/share/wasi-sysroot/lib/wasm32-wasip1/eh/libc++abi.a"
[[ $(shasum -a 256 wasm-as.wasm | cut -d' ' -f1) == $(awk '/wasm-as.wasm$/ {print $1}' "$here/tools.sha256") ]]
