# Native C++ and Rust runner

This experimental command embeds Wasmtime in Rust and runs the same compiler modules as the [browser examples](../README.md#compile-in-a-browser). It handles freestanding C and C++, single-file `no_std` Rust and Binaryen optimization. It runs offline with the unpacked packs. It needs no Node.js, Python, system compiler or separate Wasmtime installation at runtime.

The native host is available from source on `main`. The [RC1 downloads](https://github.com/gofractally/wasm-toolchain/releases/tag/v0.1.0-rc.1) contain the compiler modules and JavaScript host. The PsiSDK project builder still uses its existing JavaScript drivers for Cargo profiles, procedural macros, TypeScript and bundling.

## Build and run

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

## Verification

Run the [smoke test](../qa/native.sh) with all three packs installed. It uses a temporary home and checks results against the RC1 reference outputs, changes the source while both tools are cached, rejects invalid input and a modified compiler, and checks overwrite protection.

```sh
cargo test --locked --release --manifest-path native/Cargo.toml
qa/native.sh native/target/release/wasm-toolchain compilers
```

The runner passes each build a private temporary directory with its input, matching libraries and working files. Guest programs receive fixed arguments and environment variables. Network access and host subprocesses are disabled. The native host uses disk-backed scratch space and WASI clocks. The browser host uses an in-memory filesystem. The [tested examples](../verification/README.md) establish output parity for those inputs. For a multi-user service, enforce disk, memory and time limits outside this command.
