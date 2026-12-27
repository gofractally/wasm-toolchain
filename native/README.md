# Native C++ and Rust runner

This experimental command embeds Wasmtime in Rust and runs the same compiler modules as the [browser examples](../README.md#compile-in-a-browser). It handles freestanding C and C++, single-file `no_std` Rust and Binaryen optimization. It runs offline with the unpacked packs. It needs no Node.js, Python, system compiler or separate Wasmtime installation at runtime.

Download the [Apple Silicon or Linux x86-64 runner](https://github.com/gofractally/wasm-toolchain/releases/tag/native-v0.1.0-rc.2) or build it from source. The [RC1 downloads](https://github.com/gofractally/wasm-toolchain/releases/tag/v0.1.0-rc.1) contain the compiler modules and JavaScript host. For Cargo profiles, procedural macros, TypeScript and whole Psibase app releases, use the [PsiSDK Rust CLI](https://github.com/gofractally/psisdk).

## Build and run

The Linux release needs glibc 2.39 or newer and libgcc. The Apple Silicon release is ad hoc signed without notarization. The archive contains the executable and [notices](NOTICE.md). For the prebuilt runner set `runner=./wasm-toolchain` and skip the first two lines below.

From the repository root, use Rust 1.100.0 and Cargo to build the launcher once. Keep `Cargo.lock` intact. The example below assumes you have checked the release archive digests and unpacked the packs under `compilers/`. Only the pack for the requested operation is needed.

```sh
cargo build --locked --release --manifest-path native/Cargo.toml
runner=./native/target/release/wasm-toolchain
"$runner" --tools compilers --stats compilers/cpp/examples/gray.cpp -o gray-cpp.wasm
"$runner" --tools compilers --stats compilers/rust/examples/gray.rs -o gray-rust.wasm
"$runner" --tools compilers --stats gray-rust.wasm -o smaller.wasm
```

The `--tools` argument points to the directory containing `cpp/`, `rust/` or `optimizer/`. Use a new output name for each command. A `.wasm` input goes to the optimizer as data. The runner never executes generated code.

## What gets cached

Wasmtime compiles the **tools** to native machine code once. A C++ build can report two JIT hits, one for Clang and one for LLD, even when you replace the entire source file. Every invocation verifies the pinned tool bytes and builds your program from scratch. There is no project output cache in this command.

| Option | Behavior |
|---|---|
| `--stats` | Show JIT hits, misses, tool preparation time and per-build timing on stderr. Guest time includes calls into WASI. |
| `--repeat N` | Run 1–100 builds with the same prepared tools. Create fresh instances and scratch files each time. Fail if output bytes differ. |
| `--no-cache` | Bypass the persistent JIT cache for this invocation. |

The default JIT directories are `~/Library/Caches/wasm-toolkit/wasmtime` on macOS and `$XDG_CACHE_HOME/wasm-toolkit/wasmtime` on Linux, falling back to `~/.cache/wasm-toolkit/wasmtime`. An absolute `WASM_TOOLKIT_CACHE_DIR` overrides the toolkit root. The runner adds `wasmtime/` underneath it. Cache files are disposable. Removing them leaves your installed compiler packs intact.

Keep the cache on trusted local storage outside your checkout. It contains executable machine code. Never populate it from a repository or a shared CI artifact. The runner checks ownership and private permissions on the toolkit root and its Wasmtime directory. If initialization fails, it warns and continues without the disk cache.

## Resource budgets

Use `--sandbox` to set three defaults at once. Each limit also works individually. Explicit values override the defaults in either argument order. Gas metering is optional.

```sh
"$runner" --tools compilers --sandbox --measure-gas compilers/cpp/examples/gray.cpp -o measured.wasm
"$runner" --tools compilers --gas-limit 100000000 compilers/cpp/examples/gray.cpp -o capped.wasm
"$runner" --tools compilers --max-memory 4GiB --max-disk 256MiB --max-cpu 300 compilers/rust/examples/gray.rs -o bounded.wasm
```

| Flag | Scope | Default with `--sandbox` |
|---|---|---|
| `--max-memory SIZE`, `--max-mem SIZE` | Compiler process peak resident memory and Wasm linear memory | 8 GiB |
| `--max-disk SIZE` | Logical file bytes in compiler scratch and the final output. Disables persistent JIT caching. | 2 GiB |
| `--max-cpu SECONDS` | Combined user and kernel CPU time across worker threads, including tool preparation and all repeats | 600 seconds |
| `--measure-gas` | Report Wasmtime fuel spent by the compiler modules in each build | Off |
| `--gas-limit N` | Cap fuel per build and enable reporting | Unlimited |

Limits are positive integers. Sizes accept bytes or a suffix such as `KiB`, `MiB` or `GiB`. Gas is a 64-bit unsigned count. Read `gas_used` on stderr before picking a cap for your project. A C++ build spends one balance across Clang and LLD. Each `--repeat` starts with a fresh gas balance. Fuel excludes native JIT compilation, host filesystem calls and output validation. It depends on the compiler inputs and Wasmtime version and has no chain fee attached.

The RC2 runner uses the same explicit Wasm memory initialization on macOS and Linux when measuring or enforcing fuel. This includes the cost of loading active data segments. RC1 could map initial memory directly on Linux and charge for a page-aligned copy on macOS. The [shared WASI implementation](vendor/README.md) sorts directory entries before Rust scans dependencies. Its continuation cookies follow that order even with a small read buffer. Measure again before reusing an RC1 budget. Host calls may still influence the program path. Use these limits to control compilation, never as a network consensus fee.

CPU, memory or disk limits run the compiler in a separate worker. The supervising process owns the temporary directory and publishes the output only after the worker succeeds. CPU time is enforced using the OS limit and a monitor. A 10 ms monitor samples the process peak RSS, so allocations can briefly exceed the limit. Wasm allocation and growth are checked synchronously.

Disk accounting includes the input copy, Rust libraries, intermediates and generated files. The worker checks the initial footprint before writing inputs, checks live files after each WASI call, and applies a kernel limit to individual files. The last output is staged after scratch closes. Each hard-linked name is charged. The count excludes filesystem metadata and open, unlinked files. A write can briefly cross the aggregate limit before the next check. Use OS quotas and process isolation as well when running a multi-user service.

## Verification

Run the [smoke test](../qa/native.sh) with all three packs installed. It uses a temporary home and checks results against the RC1 reference outputs, changes the source while both tools are cached, rejects invalid input and a modified compiler, and checks overwrite protection. It also tests exact gas caps, linker exhaustion, independent resource limits and cleanup after failure.

```sh
cargo test --locked --release --manifest-path native/Cargo.toml
qa/native.sh native/target/release/wasm-toolchain compilers
```

The runner passes each build a private temporary directory with its input, matching libraries and working files. Guest programs receive fixed arguments and environment variables. They cannot use the network or spawn host processes. The native host uses disk-backed scratch space and WASI clocks. The browser host uses an in-memory filesystem. The [tested examples](../verification/README.md) establish output parity for those inputs.
