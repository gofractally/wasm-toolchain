#!/usr/bin/env bash
# Resume a prepared tree, e.g. after a network interruption.
set -euo pipefail
umask 077
[[ ${JOBS:-1} =~ ^[1-9][0-9]*$ ]] || { echo "JOBS must be a positive integer" >&2; exit 2; }
ulimit -c 0
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
cd -- "${1:?Supply a prepared build directory}"
test -x runtime/bin/psizam-wasi
test -x rust-bin/rustc
export PATH=$PWD/host/bin:$PWD/rust-bin:/usr/bin:/bin
export HOME=$PWD/home CARGO_HOME=$PWD/home/.cargo TMPDIR=$PWD/home
export SOURCE_DATE_EPOCH=946684800 TZ=UTC LC_ALL=C.UTF-8 CARGO_INCREMENTAL=0
export RUSTFLAGS="--remap-path-prefix=$PWD=/build"
python3 psiserve/scripts/build-rust-wasm.py \
    --rust-source rust --llvm-source llvm --llvm-config host/bin/llvm-config \
    --wasi-sdk sdk --wasi-libc-prefix sdk --wasi-runtimes-prefix sdk \
    --build-dir build --psizam-wasi runtime/bin/psizam-wasi --jobs "${JOBS:-4}"
exec "$here/finish.sh" "$PWD"
