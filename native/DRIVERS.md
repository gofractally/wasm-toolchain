# Wasm C++ and Rust compiler drivers

Download **one** [native kit](https://github.com/gofractally/wasm-toolchain/releases/tag/native-v0.1.0-rc.3) for Apple Silicon macOS or x86-64 Linux. Check it against the release SHA256SUMS and extract it. Keep `bin/` and `compilers/` together. The Mac binary is ad hoc signed and has no Apple notarization. Linux requires glibc 2.39+ and libgcc.

The eight command names point to one native Rust launcher. It runs pinned WebAssembly programs in Wasmtime, entirely offline. No system LLVM, Rust, Node.js, Python or Wasmtime installation is needed for the commands themselves. Use your own CMake, Ninja or Cargo when your project requires them. For a complete Psibase application use [clpsi and its chain-selected SDK](https://github.com/gofractally/psisdk/releases/tag/v0.2.0-rc.2).

## Try it

From the extracted kit directory, run the following in a new shell. Keep these compiler paths local to a Wasm build so host tools can still find the system compiler.

```sh
kit="$(pwd -P)"
mkdir example
cd example
printf '%s\n' 'extern "C" int answer() { return 42; }' > answer.cpp
"$kit/bin/clang++" --target=wasm32-wasip1 -O2 -mwide-arithmetic -mno-simd128 \
  -nostdinc -nostdlib -Wl,--no-entry,--export=answer answer.cpp -o answer.wasm
"$kit/bin/wasm-opt" answer.wasm -Oz -o small.wasm
```

| Program | Use |
|---|---|
| `clang`, `clang++` | LLVM 22.1.2 with caller-supplied flags. Use `-c` for individual objects. For a combined build, the host reads Clang's command plan and runs the pinned compiler and linker steps. Unsupported subprograms fail. |
| `wasm-ld` | Link objects, bitcode and archives directly with LLD 22.1.2. |
| `llvm-ar`, `llvm-ranlib` | Create and index static archives. Both use the same LLVM module. |
| `rustc` | Rust 1.100.0-dev for wasm32-wasip1 with embedded LLD, core and compiler builtins. Pass `--sysroot` for a matching external tree. |
| `wasm-as`, `wasm-opt` | Assemble WebAssembly text and optimize Wasm with Binaryen 133. |

The named programs use the real working directory. You can also run `"$kit/bin/wasm-toolchain" clang++ ...`. Set `WASM_TOOLCHAIN_ROOT` to an absolute path only if you moved the compiler directory. The pins are compiled into the launcher.

## CMake and Cargo

The kit contains worked examples in `qa/drivers/`. In the same example directory, configure the CMake project and build the Rust library. The CMake toolchain file selects the compiler, archiver, indexer and linker explicitly.

```sh
export DRIVER_BIN="$kit/bin"
modules=$(cmake -P "$kit/qa/drivers/cmake/modules.cmake" 2>&1)
export WASM_TOOLCHAIN_READ="$kit/qa/drivers/cmake:$modules"
export WASM_TOOLCHAIN_WRITE="$(pwd -P)"
cmake -G Ninja -S "$kit/qa/drivers/cmake" -B build \
  -DCMAKE_TOOLCHAIN_FILE="$kit/qa/drivers/cmake/wasm.cmake" -DCMAKE_BUILD_TYPE=Release
cmake --build build -j 2
cp -R "$kit/qa/drivers/cargo" ./cargo
(
  cd cargo
  CARGO_TARGET_DIR="$(pwd -P)/target" CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 RUSTC="$kit/bin/rustc" \
    CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$(pwd -P)=/workspace" \
    cargo build --offline --target wasm32-wasip1
)
```

The Cargo example builds a `no_std` library. Projects requiring a host compiler, native build scripts, procedural macros, or a full standard library need separate support. This kit targets WebAssembly. It supplies no Psibase library. Compile a platform checkout's own sources against its own dependencies and flags.

## Keep compilers in memory

For a long build, start the helper at the project root after setting the access paths. This example demonstrates two calls to the same resident compiler. Replace the two version checks with your build commands. Leave the socket variable unset for ordinary direct execution.

```sh
(
  set -eu
  d=$(mktemp -d /tmp/wt.XXXXXXXX)
  export WASM_TOOLCHAIN_SOCKET="$d/s"
  WASM_TOOLCHAIN_TRACE=1 WASM_TOOLCHAIN_JOBS=2 "$kit/bin/wasm-toolchain" serve "$d/s" &
  helper=$!
  trap 'kill "$helper" 2>/dev/null || :
        wait "$helper" 2>/dev/null || :
        rm -f "$d/s"
        rmdir "$d"' EXIT
  while [ ! -S "$d/s" ]; do
    kill -0 "$helper"
    sleep 0.05
  done
  "$kit/bin/clang" --version
  "$kit/bin/clang++" --version
)
```

The helper uses a private Unix socket in a directory owned by the user with mode 0700. No TCP listener is opened. A short path also works on macOS. `WASM_TOOLCHAIN_JOBS` controls concurrent requests (default 2, range 1–64). Budget for one compiler's working memory per active request. Each module loads on first use and remains resident. Each request gets fresh guest memory, WASI descriptors and scratch space. A separate persistent JIT cache reuses machine code across launches. Project output caching is left to your build system.

## Standard C and C++ libraries

Freestanding code works out of the box. For hosted C17 and C++20 use the unmodified [WASI SDK 33](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-33) sysroot and Clang resources. Set `sdk` to the absolute path of that extracted SDK. In a fresh project directory, with the helper stopped, run

```sh
sdk=/absolute/path/to/wasi-sdk-33
rt="$sdk/share/wasi-sysroot"
resource="$sdk/lib/clang/22"
export WASM_TOOLCHAIN_READ="$rt:$resource"
cp "$kit/qa/drivers/wasi/main.cpp" .
"$kit/bin/clang++" --target=wasm32-wasip1 -std=c++20 -fno-exceptions \
  -fno-stack-protector -O2 -flto=full -Werror=date-time \
  --sysroot="$rt" -resource-dir "$resource" \
  -isystem "$rt/include/wasm32-wasip1/noeh/c++/v1" \
  -L"$rt/lib/wasm32-wasip1/noeh" -Wl,--strip-all,--threads=1,--lto-O2 \
  main.cpp -o main.wasm
```

See `qa/drivers/wasi/build.sh` for separate compile and link commands using crt1-command.o, libc, libc++, libc++abi and compiler builtins. Provide project-specific libraries such as OpenSSL and Boost yourself.

## Workspace and trust

- Use the drivers with trusted build systems. The working directory is writable. Set `WASM_TOOLCHAIN_READ` and `WASM_TOOLCHAIN_WRITE` to colon-separated absolute directories for additional inputs and outputs. Use canonical paths. Grant narrow roots and keep tool packs, the JIT cache and credentials outside writable directories.
- A helper fixes those roots at startup and allows client working directories only within its writable roots. Keep the private socket within one user's trust boundary. Stop and restart the helper after changing tools or mounts.
- Arguments and paths use UTF-8. Standard input and each output stream are buffered with a 32 MiB limit. The guest receives selected Cargo build variables, SOURCE_DATE_EPOCH and RUSTC_BOOTSTRAP. No general host subprocess facility is available. The outer build system runs with your normal host privileges.
- For reproducible output, pin dependencies and flags, remap paths and avoid timestamps. Arbitrary user arguments can embed host-specific data. See [cross-host results](https://github.com/gofractally/wasm-toolchain/blob/native-v0.1.0-rc.3/verification/drivers.md).
- For the isolated single-source workflow, run `"$kit/bin/wasm-toolchain" --tools "$kit/compilers" --sandbox --measure-gas answer.cpp -o measured.wasm`. Its [memory, disk, CPU and fuel limits](https://github.com/gofractally/wasm-toolchain/blob/native-v0.1.0-rc.3/native/README.md#resource-budgets) apply to that workflow only. The named drivers and resident helper do not impose those budgets.
