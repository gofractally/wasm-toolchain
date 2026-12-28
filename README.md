# C++ and Rust compilers that run in WebAssembly

**Sandboxed, deterministic compilation in your browser or terminal.** Compile C++ or Rust to WebAssembly locally, even on a machine without LLVM or Rust installed. Clang, rustc, LLD and Binaryen are themselves WebAssembly modules. You can put them in a browser editor, run them offline from the command line or embed them in a native application.

[Download for Mac or Linux](https://github.com/gofractally/wasm-toolchain/releases/tag/native-v0.1.0-rc.3) · [CMake and Cargo](native/DRIVERS.md) · [Open the browser editor](https://gofractally.github.io/wasm-toolchain/) · [Verification results](verification/drivers.md)

- **Keep source local.** A browser worker fetches the tools and compiles the source on the user's device. No build server, account or Psibase installation is required.
- **Isolate each build.** The JavaScript host gives the compiler a fresh in-memory filesystem. It exposes no host directories, network sockets or operating system subprocesses to the compiler.
- **Reproduce a build.** The host verifies tool and library hashes, fixes input paths and uses the same compiler and linker flags across platforms. Both language packs enable link-time optimization.
- **Check the result yourself.** Each example produced byte-for-byte identical Wasm in Node.js, Chromium and WebKit. The [full application test](https://github.com/gofractally/psisdk/tree/main/verification) also reproduced all 128 files of each Tickets build across macOS, Linux and both browser engines.

## Compile in a terminal

Choose **one archive**. It includes the native Rust launcher, all six Wasm programs, Rust core libraries, examples and licenses. No Node.js, Python, system compiler or separate Wasmtime installation is needed. Check the [SHA-256 sums](https://github.com/gofractally/wasm-toolchain/releases/download/native-v0.1.0-rc.3/SHA256SUMS) before extracting.

| Native RC 3 | Requirements |
|---|---|
| [macOS arm64](https://github.com/gofractally/wasm-toolchain/releases/download/native-v0.1.0-rc.3/wasm-toolchain-macos-arm64.tar.gz) | Apple Silicon. Ad hoc signed, without Apple notarization. |
| [Linux x86-64](https://github.com/gofractally/wasm-toolchain/releases/download/native-v0.1.0-rc.3/wasm-toolchain-linux-x86_64.tar.gz) | glibc 2.39 or newer and libgcc. |

From the extracted directory, try a freestanding C++ build.

```sh
kit="$(pwd -P)"
mkdir demo
cd demo
printf '%s\n' 'extern "C" int answer() { return 42; }' > answer.cpp
"$kit/bin/clang++" --target=wasm32-wasip1 -O2 -nostdinc -nostdlib \
  -Wl,--no-entry,--export=answer answer.cpp -o answer.wasm
"$kit/bin/wasm-opt" answer.wasm -Oz -o small.wasm
```

The **[compiler driver guide](native/DRIVERS.md)** covers clang, clang++, wasm-ld, llvm-ar, llvm-ranlib, rustc, wasm-as and wasm-opt. Pass your own flags, use an external WASI SDK 33 sysroot or keep the compilers resident behind a private Unix socket. The drivers can read and write your working directory. Use them in trusted projects.

For an isolated single-file build, use `"$kit/bin/wasm-toolchain" --tools "$kit/compilers" --sandbox --measure-gas answer.cpp -o measured.wasm`. The [resource controls](native/README.md#resource-budgets) cover memory, scratch space, process CPU time and fuel in this mode.

For a Psibase application, use [PsiSDK](https://github.com/gofractally/psisdk#standalone-sdk). Its `psidk` command downloads pinned compiler packs, builds projects and verifies releases. Use `clpsi` to sign in to a network.

## Compile in a browser

[Try the browser editor](https://gofractally.github.io/wasm-toolchain/) to build a multi-file C or C++ project, a Rust application with a build script and procedural macro, or your own project ZIP. The editor downloads the selected WebAssembly compiler and matching WASI libraries on demand. Your source stays on your device. For offline use, extract the standalone HTML from the browser release.

See [the browser project API](browser/README.md), [Cargo support](browser/CARGO.md) and [release deployment](browser/PAGES.md). Archived compiler binaries and language packs are release assets and stay out of Git.

### Earlier freestanding browser packs

Download just the pack you need. The optional optimizer works with either language.

| Download · v0.1.0-rc.1 | Tools | Standalone examples |
|---|---|---|
| [C++ and C · 19.7 MiB](https://github.com/gofractally/wasm-toolchain/releases/download/v0.1.0-rc.1/wasm-cpp.tar.xz) | Clang and LLD 22.1.2 | Freestanding C++20 and C17. No system headers, exceptions or RTTI. |
| [Rust · 27.5 MiB](https://github.com/gofractally/wasm-toolchain/releases/download/v0.1.0-rc.1/wasm-rust.tar.xz) | rustc 1.100.0-dev with embedded LLD, `core` and compiler builtins | Single-file Rust 2021 libraries using `#![no_std]`. |
| [Optimizer · 1.3 MiB](https://github.com/gofractally/wasm-toolchain/releases/download/v0.1.0-rc.1/wasm-optimizer.tar.xz) | Binaryen 133 | Optimize a linked Wasm module for size. |

### Start a worker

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

Source builds and downstream adaptations live in [build](build), including [LLVM ar and Binaryen wasm-as](build/binutils). The native kit uses [pack-native.sh](tools/pack-native.sh). The following instructions package the browser modules. Use `python3 tools/pack.py cpp DIR dist` with a directory containing the two compiler modules. For Rust, supply `rustc.wasm` and one matching rlib and rmeta each for core and compiler_builtins. For the optimizer, supply `wasm-opt.wasm`. The packager fixes file order, ownership, modes and timestamps. The release record identifies the provenance of its inputs. A repeated packaging result alone does not prove compiler bootstrap reproducibility.

See [notices](NOTICE.md) and the license directories in each pack. Projects needing the Psibase service headers, Cargo dependency graph or test chain use [PsiSDK](https://github.com/gofractally/psisdk).

## Stage browser packs for a website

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
