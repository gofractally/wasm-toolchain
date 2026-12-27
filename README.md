# WebAssembly compiler tools

Each pack runs locally in a browser worker or Node.js 22.13+. The compilers target WebAssembly. No Psibase account, server, native compiler or npm installation is required to use an extracted pack.

| [Release asset](https://github.com/gofractally/wasm-toolchain/releases) | Provides | Scope |
|---|---|---|
| `wasm-cpp.tar.xz` | Clang and LLD | Freestanding C17 and C++20. No system headers, exceptions or RTTI. |
| `wasm-rust.tar.xz` | Rust compiler with integrated LLD, core and compiler builtins | Rust 2021, `#![no_std]`, single-file libraries. No host subprocesses. |
| `wasm-optimizer.tar.xz` | Binaryen wasm-opt | Optimize a linked module using the pinned size-oriented settings. |

## Run a compiler

Download the asset and verify it against the release checksums. These commands use a fresh directory and write new files only.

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

## Embed the compiler

Serve the extracted folder from your own HTTPS origin. The API takes source text and returns Wasm bytes and diagnostics. Use a dedicated worker and terminate it on cancellation or timeout. Execution of generated code is up to the caller.

```js
const worker = new Worker(new URL('./cpp/src/worker.mjs', import.meta.url), { type: 'module' });
worker.onmessage = ({data}) => {
  if (data.error) console.error(data.error);
  else console.log(data.wasm.byteLength, data.diagnostics);
};
worker.postMessage({language:'cpp', source:'extern "C" int answer() {return 42;}'});
```

The same `compile({language, source})` and `optimize(wasm)` functions are available directly from each corresponding `src/index.mjs`. Each worker accepts one job. Memory, output files and the virtual filesystem are private to the job. Enforce isolation, memory and time budgets separately for untrusted workloads.

## Building and verification

Source builds and downstream adaptations live in [build](build). Use `python3 tools/pack.py cpp DIR dist` with a directory containing the two compiler modules. For Rust, supply `rustc.wasm` and one matching rlib and rmeta each for core and compiler_builtins. For the optimizer, supply `wasm-opt.wasm`. The packager fixes file order, ownership, modes and timestamps. The release record identifies the provenance of its inputs. A repeated packaging result alone does not prove compiler bootstrap reproducibility.

See [notices](NOTICE.md) and the license directories in each pack. The host targets WASI Preview 1. The Rust adapter implements unsupported process probes with ENOSYS. Projects needing the Psibase service headers, Cargo dependency graph or test chain use [PsiSDK](https://github.com/gofractally/psisdk).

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
