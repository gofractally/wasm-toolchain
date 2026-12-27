# C++ and Rust driver verification · native RC 3

[Release](https://github.com/gofractally/wasm-toolchain/releases/tag/native-v0.1.0-rc.3) · [Driver commands](../native/DRIVERS.md) · [Test projects](../qa/drivers) · [Module pins](../native/src/pins.rs)

## Cross-host checks

The tests ran on Apple Silicon macOS and x86-64 Linux. The driver suite exercised both ordinary command execution and a persistent local helper. CMake selected Clang, built a static archive and linked a two-file program. A separate combined clang++ invocation produced the same executable. Calling `sum(17,25)` returned 42. The WAT assembler and optimizer examples returned 42 as well. The Cargo test used a freestanding wasm32-wasip1 Rust library with the kit's core and builtins.

| Matched output | SHA-256 |
|---|---|
| CMake and combined C++ link | `04b36e67c210b9e74bfaa62ecf1a5b7955a27a644c8b858bdb1c728c24eb63a5` |
| Cargo library with source paths remapped | `82f7097778955859e0a4e33118614a432307cadc85f44b52f336e2517cc76be6` |
| Assembly and optimized module | `ccf59f0f7a7625ee380ed228905aadfa11072ac14cea1c53d1e7f3953d4d48c6` |
| Hosted C++20 with WASI SDK 33 | `2ac559c4ad78bcd7dac1bd0f484350be5a33e333fd465e6ef8a322e03b688e29` |
| Hosted C17 with WASI SDK 33 | `69dad0546f9c4884659bff6d7d013d27049feac8ce20fee89ae7058556388b64` |

Rust archives varied when given different absolute source paths. The remapped test disabled incremental builds and debug information and supplied a single encoded rustflag to preserve spaces. The Mac test used a kit directory with spaces and Homebrew's symlinked CMake modules. The compiler detected the C++ ABI and built the example.

Run the suite from the extracted kit with CMake, Ninja and Cargo installed. The two output directories must be new.

```sh
kit="$(pwd -P)"
REMAP=1 sh qa/drivers/run.sh "$kit/bin/wasm-toolchain" "$kit/compilers" "$kit/direct"
SERVICE=1 REMAP=1 sh qa/drivers/run.sh "$kit/bin/wasm-toolchain" "$kit/compilers" "$kit/resident"
cmp direct/build/sum.wasm resident/planned.wasm
cmp direct/cargo/target/wasm32-wasip1/debug/libwasi_driver.rlib resident/cargo/target/wasm32-wasip1/debug/libwasi_driver.rlib
```

For the hosted tests, point `sdk` at the extracted [WASI SDK 33](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-33). The test uses its unmodified headers, startup object, compiler builtins and standard libraries. The C++ program uses vector, string, numeric and stdio. The C program exercises 128-bit division. Both programs printed 42 in their output and exited successfully.

```sh
sdk=/absolute/path/to/wasi-sdk-33
sh qa/drivers/wasi/build.sh "$sdk" "$kit/bin/wasm-toolchain" "$kit/compilers" "$kit/qa/drivers/wasi" "$kit/hosted"
```

## Psibase platform trial

A Mac trial used [the actual AuthAny services](https://github.com/gofractally/psibase/tree/5c0bbc002f56ec2d3f9c29842dcc4269b318cb10/packages/system/AuthAny) from the platform's next branch with psio at `c9504032f069cdb49c6d6b7f6cf6a7add4a0413d`. The trial passed project-specific arguments to the drivers, rebuilt the platform libraries from that checkout and used no application SDK Psibase archive. It ran locally, without a deployment or a change to the platform build.

| Final service | Bytes | SHA-256 |
|---|---:|---|
| C++ | 39,474 | `b43903e26266141034d6da7793a69756137516d7036b3464c2597746aedd0f0e` |
| Rust | 94,266 | `f5ad0f86c27521137681d6dbd4186e5f4f05a23698254ded967f3c6e9a36e364` |

- **C++**. Clang built 33 supporting objects and the service with wide arithmetic enabled and SIMD disabled. The trial used the platform's external dependency tree, including Boost, RapidJSON, OpenSSL and zlib. A second complete build with native LLVM matched the final service bytes. Intermediate archives differed.
- **Rust**. The trial rebuilt Psibase, psio, procedural macros and the service with a matching external Rust sysroot and precompiled third-party dependencies. An explicit build script and the checkout's cargo-psibase post-link logic were required. Repeating the service build matched the raw and processed outputs. The external Rust crates lacked bitcode for cross-crate LTO. This trial did not establish general Cargo workspace support or parity with a native Rust compiler.
- **Feature validation**. wasmparser 0.245.1 validated both services and all C++ objects with SIMD and relaxed SIMD disabled. A positive SIMD control was rejected. Neither service required a wide arithmetic opcode. Separate C++ and Rust high-half multiply probes each emitted one wide arithmetic instruction.
- **Local dispatch**. Wasmtime ran `canAuthUserSys` and `getDlgsSys` with test host callbacks. The C++ module ran unchanged. The Rust probe added a memory export to a temporary copy to inject arguments. Both original modules passed static validation.

## Reproducibility boundary

The [compiler bootstrap reports](README.md) cover the base modules. The [additional tool recipes](../build/binutils) include assembler and archiver provenance. A clean assembler build reproduced its reference. LLVM ar reproduced after relinking existing LLVM libraries. A fresh independent build of every LLVM ar input remains unverified.

The table compares project outputs. Launcher executables differ by operating system and CPU. The [network SDK verification](https://github.com/gofractally/psisdk/blob/v0.2.0-rc.2/verification/clpsi.md) separately covers application release bytes, browser comparisons and measured fuel.
