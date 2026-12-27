# C++ and Rust compilers that run in WebAssembly

**Sandboxed, deterministic compilation in your browser or terminal.** Compile C++ or Rust to WebAssembly locally, even on a machine without LLVM or Rust installed. Clang, rustc, LLD and Binaryen are themselves WebAssembly modules. You can put them in a browser editor, run them offline from the command line or embed them in a native application.

[Download the compilers](https://github.com/gofractally/wasm-toolchain/releases/tag/v0.1.0-rc.1) · [Native Rust runner](https://github.com/gofractally/wasm-toolchain/tree/main/native) · [Browser example](#compile-in-a-browser) · [Verification results](https://github.com/gofractally/wasm-toolchain/tree/main/verification)

- **Keep source local.** A browser worker fetches the tools and compiles the source on the user's device. No build server, account or Psibase installation is required.
- **Isolate each build.** The JavaScript host gives the compiler a fresh in-memory filesystem. It exposes no host directories, network sockets or operating system subprocesses to the compiler.
- **Reproduce a build.** The host verifies tool and library hashes, fixes input paths and uses the same compiler and linker flags across platforms. Both language packs enable link-time optimization.
- **Check the result yourself.** Each example produced byte-for-byte identical Wasm in Node.js, Chromium and WebKit. The [full application test](https://github.com/gofractally/psisdk/tree/main/verification) also reproduced all 128 files of each Tickets build across macOS, Linux and both browser engines.

## Choose a compiler

Download just the pack you need. The optional optimizer works with either language.

| Download · v0.1.0-rc.1 | Tools | Standalone examples |
|---|---|---|
| [C++ and C · 19.7 MiB](https://github.com/gofractally/wasm-toolchain/releases/download/v0.1.0-rc.1/wasm-cpp.tar.xz) | Clang and LLD 22.1.2 | Freestanding C++20 and C17. No system headers, exceptions or RTTI. |
| [Rust · 27.5 MiB](https://github.com/gofractally/wasm-toolchain/releases/download/v0.1.0-rc.1/wasm-rust.tar.xz) | rustc 1.100.0-dev with embedded LLD, `core` and compiler builtins | Single-file Rust 2021 libraries using `#![no_std]`. |
| [Optimizer · 1.3 MiB](https://github.com/gofractally/wasm-toolchain/releases/download/v0.1.0-rc.1/wasm-optimizer.tar.xz) | Binaryen 133 | Optimize a linked Wasm module for size. |

## Compile in a terminal

Download the [native macOS or Linux runner](https://github.com/gofractally/wasm-toolchain/releases/tag/native-v0.1.0-rc.1) and a compiler pack above. The Rust runner embeds Wasmtime, caches compiled tools across launches, and runs without Node.js or Python. Check the release checksums before extracting. From a directory containing the extracted runner and a downloaded C++ pack, try

```sh
mkdir compilers
tar xf wasm-cpp.tar.xz -C compilers
./wasm-toolchain --tools compilers --sandbox --measure-gas compilers/cpp/examples/gray.cpp -o gray.wasm
```

The [resource controls](native/README.md#resource-budgets) include memory, scratch bytes, process CPU time and a shared compiler fuel budget. Measure your workload locally before setting a hard gas limit.

The examples bundled in the RC1 downloads use Node.js 22.13+. No npm install is needed. Check your downloads against [SHA256SUMS](https://github.com/gofractally/wasm-toolchain/releases/download/v0.1.0-rc.1/SHA256SUMS) and run the relevant commands in a fresh directory. Each example exports a function that converts an RGB color to grayscale.

```sh
tar -xf wasm-cpp.tar.xz
node cpp/cli.mjs cpp/examples/gray.cpp -o from-cpp.wasm
node cpp/tests/check.mjs

tar -xf wasm-rust.tar.xz
node rust/cli.mjs rust/examples/gray.rs -o from-rust.wasm
node rust/tests/check.mjs

tar -xf wasm-optimizer.tar.xz
node optimizer/cli.mjs from-rust.wasm -o optimized.wasm
node optimizer/tests/check.mjs
```

Each test checks the shipped binary digests and repeats compilation. The language tests exercise 4,096 inputs, check that the result has no imports and test invalid source diagnostics. A compiler and its matching libraries form a unit. Keep them together.

## Compile in a browser

Serve the extracted folder alongside your application on the same HTTPS origin. The browser needs no local installation. The API takes source text and returns Wasm bytes and diagnostics. Use a dedicated worker and terminate it on cancellation or timeout. Execution of generated code is up to the caller.

```js
const worker = new Worker(new URL('./cpp/src/worker.mjs', import.meta.url), { type: 'module' });
worker.onmessage = ({data}) => {
  if (data.error) console.error(data.error);
  else console.log(data.wasm.byteLength, data.diagnostics);
};
worker.postMessage({language:'cpp', source:'extern "C" int answer() {return 42;}'});
```

For Rust, use `./rust/src/worker.mjs` with `language: "rust"` and the source from [gray.rs](examples/gray.rs).

The same `compile({language, source})` and `optimize(wasm)` functions are available directly from each corresponding `src/index.mjs`. Each worker accepts one job. Memory, output files and the virtual filesystem are private to the job. Enforce isolation, memory and time budgets separately for untrusted workloads.

## Native hosts and reproducibility

A native host can load the same compiler modules through WASI Preview 1. The output target is WebAssembly. The standalone Rust pack links in-process. Its four `psiserve_process` imports return `ENOSYS` in the [reference host](src/index.mjs).

The [compiler rebuild reports](https://github.com/gofractally/wasm-toolchain/tree/main/verification) cover repeat builds from source on Linux. A [separate experiment with native rustc](https://github.com/gofractally/psisdk/blob/main/verification/native-rust.md) matched the final Tickets Wasm and schema files. Some intermediate Rust archives differed. Pin the compiler, libraries, inputs and build settings when comparing results.

## Building and verification

Source builds and downstream adaptations live in [build](build). Use `python3 tools/pack.py cpp DIR dist` with a directory containing the two compiler modules. For Rust, supply `rustc.wasm` and one matching rlib and rmeta each for core and compiler_builtins. For the optimizer, supply `wasm-opt.wasm`. The packager fixes file order, ownership, modes and timestamps. The release record identifies the provenance of its inputs. A repeated packaging result alone does not prove compiler bootstrap reproducibility.

See [notices](NOTICE.md) and the license directories in each pack. Projects needing the Psibase service headers, Cargo dependency graph or test chain use [PsiSDK](https://github.com/gofractally/psisdk).

## Fetch or stage a pinned set

Check out a reviewed release tag of this repository and use Python 3.10+. The installer checks the downloaded archive length and SHA-256 against the tag's `release.json` before extracting. Always use a new destination.

```sh
python3 install.py cpp rust optimizer --dest compilers
node compilers/cpp/tests/check.mjs
node compilers/rust/tests/check.mjs
node compilers/optimizer/tests/check.mjs
```

Select only the packs you need. Add `--offline DIR` to check local downloads. Use `python3 install.py cpp rust --pages --dest public/tools` in a site build to stage the runtime and notices alongside your application. Browsers will fetch same-origin files without following a cross-origin release redirect. This repository contains the tools. [PsiSDK](https://github.com/gofractally/psisdk) stages the interactive editor.

## Linux recipes

* [Clang and LLD](build/cpp/README.md) use the WebAssembly backend of LLVM 22.1.2.
* [Rust](build/rust/README.md) uses the pinned Psiserve WASI port, embedded LLD and matching target libraries.
* [Binaryen](build/optimizer/README.md) provides a shared optimizer for linked Wasm modules.

Each recipe has a `reproduce.sh` entry point. Compare the raw outputs as well as the optimized modules. The Python installer tests run with `python3 qa/test_install.py`.

For maintainers, the optional browser regression test uses Playwright Core and an installed Chromium or WebKit. It serves a loopback site under a project subdirectory, runs each staged pack in a worker and compares the binary produced in the browser to Node.

```sh
node qa/browser.cjs compilers cpp rust optimizer
BROWSER=webkit node qa/browser.cjs compilers cpp rust optimizer
```

`PLAYWRIGHT_CORE`, `CHROME` and `WEBKIT` may point to local installations. No browser is installed by this command. After packing each tool in a clean output directory, run `python3 tools/record.py TAG dist` with the candidate version in place of TAG. Review the resulting metadata before creating a release.
