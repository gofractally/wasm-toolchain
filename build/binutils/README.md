# WASI archive and assembly tools

The pack contains two independent WASI Preview 1 programs. The same llvm-ar binary also implements llvm-ranlib when invoked with that name. LLVM ar reads relocatable Wasm objects and LLVM bitcode, builds the symbol index, and supports archive updates. Binaryen wasm-as validates and assembles WebAssembly text. Its host must enable WebAssembly exceptions.

The following tools are needed only by maintainers rebuilding the programs. Run these scripts from the repository root on an Apple Silicon Mac with Bash, shasum, CMake 4.3, Ninja, Python 3.12+ and Binaryen 133. Use fresh build directories with no spaces in their paths. Put Homebrew LLVM 22.1.2, LLD 22.1.2 and Binaryen 133 on PATH. All source archives are local inputs. The scripts verify checksums and never install software.

## Build LLVM ar

The reference build uses Homebrew [wasi-libc 32](https://github.com/WebAssembly/wasi-libc/tree/wasi-sdk-32) and the 22.1.2 LLVM WASI runtimes. The defaults are /opt/homebrew/opt/{llvm,wasi-libc,wasi-runtimes}. Set LLVM_PREFIX, WASI_LIBC_PREFIX or WASI_RUNTIMES_PREFIX to override them.

Use [llvm-project-22.1.2.src.tar.xz](https://github.com/llvm/llvm-project/releases/download/llvmorg-22.1.2/llvm-project-22.1.2.src.tar.xz) and a [Psiserve source checkout](https://github.com/gofractally/psiserve/tree/e86784e6d7a5085419a10713dea3cdd98804536c). The scripts check the compatibility sources against [the C++ recipe pins](../cpp/psiserve.sha256). Set the two variables below to absolute paths.

```sh
export LLVM_ARCHIVE=/inputs/llvm-project-22.1.2.src.tar.xz
export PSISERVE_SOURCE=/inputs/psiserve
export PATH="/opt/homebrew/opt/llvm/bin:$PATH"
recipe="$PWD/build/binutils"
mkdir ar-build
(
    cd ar-build
    "$recipe/prepare-llvm.sh"
    LLVM_SRC="$PWD/src" LLVM_BUILD="$PWD/out" "$recipe/build-llvm-ar.sh"
)
```

To repeat only the final link with a trusted existing Wasm LLVM tree, skip prepare-llvm.sh and pass the LLVM project source directory in LLVM_SRC and the WebAssembly target CMake build directory in LLVM_BUILD. Use absolute paths. If LLVMDlltoolDriver was built separately, set LLVM_DLLTOOL_LIBRARY to its absolute archive path. The script compiles llvm-ar.cpp, the generated driver and the compatibility stubs. It pre-includes sys/types.h in the stubs so sigset_t has the same size as in LLVM, links with an 8 MiB stack and runs wasm-opt -Os.

The release reference used the Psiserve MinSizeRel build with mimalloc, threads and compiler LTO disabled. The archive list and SHA-256 of each input library are in [llvm-libraries.txt](llvm-libraries.txt) and [reference-libraries.sha256](reference-libraries.sha256). All came from the WebAssembly-target clang-wasi-build except libLLVMDlltoolDriver.a, from the same LLVM source in llvm-wasi-build. The final link and optimization reproduced the reference bytes using those existing libraries. A full independent bootstrap of the static libraries has not been confirmed.

## Build Binaryen wasm-as

Use [wasm-opt-sys 0.133.0](https://static.crates.io/crates/wasm-opt-sys/wasm-opt-sys-0.133.0.crate) and [WASI SDK 33 for Apple Silicon](https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/wasi-sdk-33.0-arm64-macos.tar.gz). The script selects the upstream wasm-as target in a temporary copy of [the optimizer recipe](../optimizer/build-binaryen.py). Binaryen 133 translates exception instructions after linking. The two libc++abi diagnostic paths are normalized exactly as in the optimizer build.

```sh
export OPTIMIZER_CRATE=/inputs/wasm-opt-sys-0.133.0.crate
export WASI_TARGET_ARCHIVE=/inputs/wasi-sdk-33.0-arm64-macos.tar.gz
recipe="$PWD/build/binutils"
mkdir as-build
(cd as-build && "$recipe/build-wasm-as.sh")
```

A fresh build from the pinned crate matched a separate link against the prior Binaryen library, byte for byte.

## Assemble and test

```sh
mkdir -p binutils/tools binutils/licenses
cp ar-build/llvm-ar.wasm as-build/wasm-as.wasm binutils/tools/
cp build/binutils/NOTICE.md binutils/
cp -R build/cpp/licenses binutils/licenses/llvm
cp -R licenses/optimizer binutils/licenses/binaryen
for f in /opt/homebrew/opt/wasi-libc/LICENSE*; do
    cp "$f" "binutils/licenses/llvm/wasi-libc-${f##*/}"
done
build/binutils/check.sh "$PWD/binutils/tools"
```

[check.sh](check.sh) requires Wasmtime with exceptions enabled, native LLVM 22.1.2, LLD and Binaryen 133. It checks [the reference hashes](tools.sha256), compares guest and native outputs, verifies a mixed Wasm and bitcode archive with a long member name, regenerates its index, deletes a member and checks the list. It executes the linked module and the assembled module and rejects ill-typed text. The test passes with Wasmtime 43.0.1 on Apple Silicon.
