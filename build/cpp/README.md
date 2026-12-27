# C and C++ compilers running on WASI

Builds **Clang** and **LLD** from the LLVM 22.1.2 source release. Both outputs are WebAssembly programs for WASI Preview 1. Clang compiles C or C++ into WebAssembly objects. LLD links objects and LLVM bitcode into a module. Only the WebAssembly backend is enabled.

The compilers run with a virtual filesystem and WASI host. The small examples in this repository use freestanding C and C++ without operating system headers. A target C library or C++ standard library requires a separate compatible sysroot. The WASI SDK in this recipe is used to build the compilers themselves.

## Build once

Use Ubuntu 26.04 on x86-64 Linux. The build uses Bash, coreutils, curl, Python 3, tar, xz, CMake, Ninja and native LLVM TableGen programs. The reference package versions are `llvm-22` and `clang-tools-22` at `1:22.1.2-1ubuntu1`, CMake 4.2.3 and Ninja 1.13.2. The script checks the two Ubuntu TableGen executables against [tablegen.sha256](tablegen.sha256). Review a changed distribution package before updating a pin.

On a clean Ubuntu 26.04 build machine, an administrator can install the prerequisites with the following package list.

```sh
apt-get update
apt-get install --no-install-recommends bash ca-certificates coreutils curl diffutils findutils grep gzip python3 tar xz-utils cmake ninja-build llvm-22 clang-tools-22
```

Run the build as an ordinary user from this repository's root. Choose a fresh build directory without spaces. The script writes inside that directory and does not install system packages.

```sh
JOBS=4 build/cpp/bootstrap.sh "$PWD/llvm-build"
ls -l llvm-build/out/release/
```

The finished files are `out/release/clang.wasm` and `out/release/wasm-ld.wasm`. Preserve [licenses/](licenses/) alongside distributed binaries. For an interrupted build with complete sources, run the following from the same build root, pointing to the trusted recipe directory.

```sh
env -i HOME="$PWD" PATH=/usr/bin:/bin JOBS=4 bash /path/to/wasm-toolchain/build/cpp/compile.sh
```

## Verify two independent builds

```sh
JOBS=4 build/cpp/reproduce.sh "$PWD/llvm-reproduction"
```

This extracts fresh sources twice in distinct paths, runs two full builds with no compiler cache, and compares each pair byte for byte. The second build only reuses verified source archives, the pinned build tools and Psiserve source inputs. To compare two already finished roots, run `build/cpp/compare.sh FIRST_ROOT SECOND_ROOT`. Matching binaries demonstrate reproducibility on the tested host configuration. They do not establish that a compiler is trustworthy.

To build offline, set `LLVM_ARCHIVE`, `WASI_ARCHIVE` and `BINARYEN_ARCHIVE` to local copies of the archives listed below and `PSISERVE_SOURCE` to a local root containing `cmake/llvm-wasi`. Every input is still checked. Set `PREPARE_ONLY=1` on `bootstrap.sh` to extract and verify inputs without starting CMake. Run the source build in a disposable environment without access to credentials.

## Repeat just the links

For a faster check of the final link and optimization steps, keep a **trusted** completed build tree and supply a new destination that does not exist. This uses the Ninja link records, object files and archives from that build. It compares both raw links and both optimized binaries. Use the two-build procedure above to include source compilation in the test.

```sh
python3 build/cpp/relink.py "$PWD/llvm-build" "$PWD/llvm-repeat-link"
```

## Source pins

| Input | Reference |
| --- | --- |
| [LLVM source release](https://github.com/llvm/llvm-project/releases/tag/llvmorg-22.1.2) | `llvm-project-22.1.2.src.tar.xz` |
| [WASI SDK 33](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-33) | `wasi-sdk-33.0-x86_64-linux.tar.gz` |
| [Binaryen 133](https://github.com/WebAssembly/binaryen/releases/tag/version_133) | `binaryen-version_133-x86_64-linux.tar.gz` |
| [Psiserve compatibility layer](https://github.com/gofractally/psiserve/tree/e86784e6d7a5085419a10713dea3cdd98804536c/cmake/llvm-wasi) | `e86784e6d7a5085419a10713dea3cdd98804536c` |
| Native TableGen | LLVM 22.1.2, x86-64 Ubuntu |
| Source time | 2000-01-01 00:00:00 UTC |

[bootstrap.sh](bootstrap.sh) pins all three archives by SHA-256. [psiserve.sha256](psiserve.sha256) pins the Psiserve CMake, WASI compatibility headers and POSIX stubs. This build uses unmodified upstream LLVM source. The Psiserve compatibility layer supplies platform support for the host WASI runtime. [compile.sh](compile.sh) builds the stubs and configures the LLVM projects directly to avoid a separate native LLVM bootstrap. It maps paths into `/sdk`, disables VCS version detection and sets a single-threaded linker. [optimize.sh](optimize.sh) runs the pinned `wasm-opt -Os` explicitly with one worker per tool. With at least two jobs, the two optimizations run concurrently. The unoptimized links remain at `out/bin/clang-22` and `out/bin/lld`. Both host tools have an 8 MiB stack for template instantiation and link-time optimization. That stack is independent of a compiled application's stack.

### From the original Psiserve build

The earlier Mac build used the same LLVM source and Psiserve WASI layer with Homebrew libraries. This Linux recipe replaces the host-dependent library lookup with WASI SDK 33 and pins the optimizer pass. Neither the original compiler build nor this one enables mimalloc or LTO when compiling LLVM itself. This differs from the Psiserve CMake defaults. The resulting Clang and LLD programs still support full LTO when compiling and linking **applications**. The pack's C and C++ examples exercise that path.

These are separate host and target choices. The WASI SDK's native Clang 22.1.0 and its runtimes produce the WebAssembly tools. The shipped Clang and LLD code is built from LLVM 22.1.2. A new Linux build may have different bytes from an older Mac build. Compare against a release built with this exact Linux recipe.

### Attribution

The notices include the LLVM, Clang and LLD license files, selected LLVM support component notices, and the linked WASI runtime notices. The [WASI SDK source](https://github.com/WebAssembly/wasi-sdk/tree/c10c0507deb3e5aad506f1f9f32084e49a21834b) pins [wasi-libc](https://github.com/WebAssembly/wasi-libc/tree/161b3195fc2558d2b1ba3eb9ffae3b2b47407623) and [LLVM runtimes](https://github.com/llvm/llvm-project/tree/4434dabb69916856b824f68a64b029c67175e532). The allocator notices include the [Emscripten license](https://github.com/emscripten-core/emscripten/blob/4.0.17/LICENSE). The Psiserve compatibility sources remain in the linked upstream repository.
