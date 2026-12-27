# Rust hosted in WebAssembly

This is a downstream port of **rustc 1.100.0-dev**. The compiler itself runs in a WASI Preview 1 host. It includes the WebAssembly LLVM backend and the LLD linker. Its matching target libraries let it compile Rust for `wasm32-wasip1`. The small release pack includes `core` and `compiler_builtins` for single-file `#![no_std]` examples. The full source build additionally produces the standard library and a native development runner.

## Build on Linux

Use an x86-64 GNU/Linux machine with an executable build volume, at least 20 GiB of free disk per build and sufficient memory for your parallelism. Use a path outside Git worktrees with no spaces. Run the following from this repository.

```sh
JOBS=4 build/rust/bootstrap.sh /tmp/my-rust-build
ls /tmp/my-rust-build/out/release
build/rust/smoke.sh /tmp/my-rust-build
python3 tools/pack.py rust /tmp/my-rust-build/out/release dist
mkdir /tmp/rust-check
tar -xf dist/wasm-rust.tar.xz -C /tmp/rust-check
node /tmp/rust-check/rust/tests/check.mjs
```

Use a fresh build directory each time. `JOBS` controls compiler and optimizer parallelism. If an interruption occurs after building the runner, resume with `JOBS=4 build/rust/compile.sh /tmp/my-rust-build`. The stage logs are in `build/*.log` under that directory. The raw compiler and complete target sysroot are in `build/toolchain`. The independently installable pack takes only the five files in `out/release`. Avoid mixing these files with different versions of the compiler or libraries. Retain the notices in [licenses](licenses).

The reference Linux environment is Ubuntu 25.10, Clang 20.1.8 (`clang-20` and `clang++-20` for the native runner), GCC/G++ 15.2, GNU binutils 2.45, CMake 3.31.6, Ninja 1.12.1, Python 3.13, and the development headers for zlib, zstd and libxml2. Also install Bash, Git, curl, CA certificates, GNU tar, gzip, xz, coreutils, diffutils and a native Rust toolchain (tested with 1.100.0). Node 22.13+ is for the release tests. The bootstrap writes inside its own directory and downloads pinned inputs. It does not install system packages.

## Check independent builds

```sh
JOBS=4 build/rust/reproduce.sh /tmp/rust-reproduction
```

This constructs separate source trees, LLVM archives, Rust bootstrap compilers, target sysroots and optimized compilers. Only verified upstream downloads are shared. [compare.sh](compare.sh) compares raw compiler bytes, the complete target sysroot, release filenames, checksums and each file. To compare previously completed builds, run `build/rust/compare.sh FIRST_BUILD SECOND_BUILD`. Repeating optimization or packing alone tests a much smaller part of the process.

## Source and bootstrap chain

* The source is [bjorn3/rust at 2aa6abf](https://github.com/bjorn3/rust/tree/2aa6abf53dc8c597d5f9c6e5f195c4080b5a61bf). This branch supplies the Wasmi procedural macro work. The backtrace source is pinned separately.
* [Psiserve at 65c551f](https://github.com/gofractally/psiserve/tree/65c551f87bdbb4aafb9a18caa41a8614189b82fc/cmake/rust-wasi) provides the rustc WASI host patch, LLVM file output patch, C++ compatibility layer, native Psizam host, and compiler driver. Its runner uses the pinned [arbtrie headers](https://github.com/gofractally/arbtrie/tree/5521ac22228a6694138c9f6d3b2f4a91bd4f8f76).
* [inputs.sha256](inputs.sha256) lists the exact download URLs and digests for the Rust archives, LLVM 22.1.2 source and native tools, WASI SDK 33, and Binaryen 133. The native LLVM package supplies TableGen, cross-compilation tools and the native bootstrap backend. This recipe builds the target LLVM and LLD libraries from source.
* [linux.patch](linux.patch) adapts the downstream driver for native static linking and a source archive. It enables compiler and library path remapping, disables incremental compilation, and uses the Rust source's locked dependency graph. The Rust bootstrap obtains the x86-64 beta rustc, Cargo and standard library from the 2026-08-30 entries in [src/stage0](https://github.com/bjorn3/rust/blob/2aa6abf53dc8c597d5f9c6e5f195c4080b5a61bf/src/stage0), which include their SHA-256 checksums. The Cargo lockfiles pin crate archives.
* [finish.sh](finish.sh) uses native Binaryen 133 with `-Oz --strip-debug --strip-producers`. It rejects embedded build paths, keeps the matching libraries and writes SHA-256 receipts. Build reports with local paths stay outside the release.

[smoke.sh](smoke.sh) runs the pinned procedural macro, process capability and Cargo build-script tests against the raw compiler. It starts with an empty inherited environment, disables Cargo networking and preopens only the test fixtures and a private work area in addition to the compiler runtime's default mounts. The Node check exercises the separately packaged compiler through the portable adapter.

The full development host can grant access to local directories and start helper processes. Limit filesystem preopens and use trusted sources. The portable release handles single-file builds without the native host.

## Historical comparison

The earlier development SDK used a compiler built on Apple Silicon. A Linux run of the pinned native Binaryen command below reproduced that SDK's optimized compiler from the existing raw compiler. This checks the optimizer across platforms. The new Linux source recipe changes the LLVM build settings and remaps local paths, so it has its own compiler and library digests.

```sh
BINARYEN_CORES=1 SOURCE_DATE_EPOCH=946684800 TZ=UTC LC_ALL=C \
  binaryen/bin/wasm-opt -Oz --strip-debug --strip-producers mac-input.wasm -o mac-rebuilt-a.wasm
```

| Historical input or result | Bytes | SHA-256 |
|---|---:|---|
| Compiler before Binaryen | 168,187,616 | `d4cb5dcf4604916ee928018ae2e362e042537469a9c5129a25aa2bf8e1ec1e0c` |
| Optimized compiler | 92,891,818 | `8b57a1067fe79fa4533efb9a7963fe5354bffb334265a38af2445703986867c4` |

## Linux reference and host comparison

Two Linux builds on the same machine using independent paths reproduced the raw compiler and all 301 target sysroot files byte for byte. All 1,984 LLVM object files, 111 LLVM archives and the native stage1 rustc also matched. This result covers the tested Linux environment.

The resulting five-file Linux reference set has [these SHA-256 digests](reference.sha256). The raw compiler before Binaryen is 135,115,389 bytes at SHA-256 `59e0cc00c4278db5be98c45af694d52c259e3dccc375b38708f66657920a7d22`. The optimized compiler is 65,944,016 bytes. To verify an unpackaged build from the repository root, run the following commands.

```sh
pins=$PWD/build/rust/reference.sha256
(cd /tmp/my-rust-build/out/release && sha256sum --check "$pins")
build/rust/compare-hosts.sh /tmp/my-rust-build
```

[compare-hosts.sh](compare-hosts.sh) measures a different question from source reproducibility. It tests whether the native Linux stage1 rustc and the WASI stage2 rustc produce the same application. Both are Rust 1.100.0-dev using LLVM 22.1.2, the same target libraries, the same codegen flags, a remapped directory, and a single linker thread. The native driver calls the same LLD 22.1.2 WebAssembly API that is built into the WASI compiler. The test checks the ordinary object files and the stripped, LTO-linked modules byte for byte.

| Program | Matching object bytes | Matching linked bytes | Linked SHA-256 |
|---|---:|---:|---|
| [Gray](../../examples/gray.rs) | 392 | 89 | `a4c22fdc8eae58e533eb0d682544ac828aaba1eef4cb502bdb356b83852a61ec` |
| [Generic pricing](generic.rs) | 1,025 | 539 | `68e19cd81714c238cae881fe6d92f75c83e2ecd56ccafa82c7e912b7513dd4d0` |

The intermediate LLVM bitcode differed in both tests. The native LLVM package recorded its Git revision in its producer string, while the WASI backend built from a source archive recorded only the version. The native files were 40 bytes larger. The disassembled IR matched byte for byte. A shared object cache should include the compiler build identity. These two freestanding tests establish agreement for the examples only. Rebuild and compare actual release artifacts before substituting a different compiler.
