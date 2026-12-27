#!/usr/bin/env bash
# Exercise the full toolchain with the trusted, pinned Psiserve fixtures.
set -euo pipefail
umask 077
ulimit -c 0
cd -- "${1:?Supply a completed build directory}"
p=$PWD/psiserve
test -x "$p/scripts/rustc-wasm.py"
test -f build/toolchain.json
work=$(mktemp -d "$PWD/build/smoke.XXXXXXXX")
echo "Smoke reports: $work"
cp -r "$p/tests/rust-wasm/cargo-smoke" "$work/"
python3 - "$work" <<'PY'
import json
from pathlib import Path
import sys
work = Path(sys.argv[1])
config = json.loads(Path('build/toolchain.json').read_text())
config['preopens'] = [str(Path('psiserve/tests/rust-wasm').resolve()), str(work)]
config['invocation_log'] = str(work / 'invocations.jsonl')
(work / 'toolchain.json').write_text(json.dumps(config))
PY
clean=(env -i "PATH=$PWD/rust-bin:/usr/bin:/bin" "HOME=$PWD/home" "TMPDIR=$PWD/home"
       "CARGO_HOME=$PWD/home/.cargo" CARGO_BUILD_JOBS=1 CARGO_NET_OFFLINE=true
       SOURCE_DATE_EPOCH=946684800 TZ=UTC LC_ALL=C.UTF-8
       "PSISERVE_RUST_WASM_CONFIG=$work/toolchain.json")
"${clean[@]}" python3 "$p/scripts/test-rust-wasm-macros.py" \
    --rustc "$p/scripts/rustc-wasm.py" --linker "$PWD/build/wasi-linker" \
    --psizam-wasi "$PWD/runtime/bin/psizam-wasi" --output "$work/macros" --process-probes
cd "$work/cargo-smoke"
"${clean[@]}" "RUSTC=$p/scripts/rustc-wasm.py" cargo build --frozen --target wasm32-wasip1 --release
