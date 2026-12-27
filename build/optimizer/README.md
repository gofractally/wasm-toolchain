# Binaryen 133 for WASI Preview 1

This builds the optimizer itself as WebAssembly. It takes a linked Wasm module as input and emits a new Wasm module. A browser worker or the command line can run the same optimizer. Users of [the release pack](https://github.com/gofractally/wasm-toolchain/releases) need no native build tools.

## Rebuild and verify

Use x86-64 Linux with Bash, coreutils, curl, tar, gzip, CMake, Ninja and Python 3.12 or newer. The reference host uses Ubuntu 25.10, Python 3.13.7, CMake 3.31.6 and Ninja 1.12.1. Run these commands from the repository root in a disposable environment. The scripts install no system software.

```sh
work=$(mktemp -d)
JOBS=2 build/optimizer/bootstrap.sh "$work"
sha256sum "$work/out/wasm-opt.wasm"
```

For two independent builds in different directories, run the following instead. Only the pinned archives are reused. The script compares both raw linked modules and the final normalized files byte for byte.

```sh
work=$(mktemp -d)
JOBS=2 build/optimizer/reproduce.sh "$work"
python3 tools/pack.py optimizer "$work/first/out" "$work/dist"
tar -xf "$work/dist/wasm-optimizer.tar.xz" -C "$work"
node tests/check.mjs "$work/optimizer"
```

The optional packing and test steps require Python and Node.js 22.13 or newer. The test verifies the tool against its pack manifest, optimizes a small example twice and executes the result.

## Pinned inputs

The build fetches these files over HTTPS and verifies their SHA-256 values in [bootstrap.sh](bootstrap.sh). To build offline, set the variables below to local archive paths. Set `PREPARE_ONLY=1` on the bootstrap command to fetch and check the inputs without compiling.

| Variable | Archive | Use |
| --- | --- | --- |
| `OPTIMIZER_CRATE` | [wasm-opt-sys 0.133.0](https://static.crates.io/crates/wasm-opt-sys/wasm-opt-sys-0.133.0.crate) | Binaryen source from the same crate locked by cargo-psibase |
| `WASI_ARCHIVE` | [WASI SDK 33 for Linux x86-64](https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/wasi-sdk-33.0-x86_64-linux.tar.gz) | Clang 22.1.0, LLD and the target sysroot |
| `BINARYEN_ARCHIVE` | [Binaryen 133 for Linux x86-64](https://github.com/WebAssembly/binaryen/releases/download/version_133/binaryen-version_133-x86_64-linux.tar.gz) | Native wasm-opt for exception translation |
| `WASI_TARGET_ARCHIVE` | [WASI SDK 33 for macOS arm64](https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-33/wasi-sdk-33.0-arm64-macos.tar.gz) | Only the portable Wasm target archive `libc++abi.a` for PsiDE compatibility |

The original PsiDE build used WASI SDK 33 on Apple Silicon. The Linux download embeds different source paths in two libc++abi diagnostics. They have different lengths, so addresses can change across the final binary. The compatibility build extracts just the original WebAssembly library, verifies its own checksum, and links it with the Linux tools. No macOS binaries are run. It then applies the original fixed-width path substitution to those two strings, checking the expected layout first. Use `LINUX_SYSROOT_ONLY=1` to skip the extra download and link solely against the Linux SDK.

The bootstrap command checks the final file against the reference for the selected profile.

| Target library | Final bytes | SHA-256 |
| --- | ---: | --- |
| [PsiDE compatible](pside.sha256) | 8,833,128 | `6bd192a8a2f93885a60a82160c16c7762a3b0b86a86682074c8339bcb74a8099` |
| [Linux SDK only](linux-only.sha256) | 8,833,065 | `6e70d184e38161674fee3d25f27f8009808f883aa5cd3659f61d6bacd67236d7` |

## Adaptations

The source archive omits the lit test directory. [The build script](build-binaryen.py) creates the empty CMake file required even with tests disabled. [The CMake include](binaryen-build.cmake) precompiles common headers, adds the LLVM support needed for the suffix tree with DWARF disabled and stubs a POSIX lock used for fuzz statistics. The stub returns ENOSYS. The application optimizer runs single-threaded with its own in-memory files.

WASI SDK 33 produces a mixture of legacy and standard WebAssembly exception instructions. Native Binaryen 133 translates the linked tool to standard exception handling before distribution. The separate [application optimization flags](../../src/index.mjs) apply when the tool runs.

Distribute [the Binaryen, FP16, LLVM and WASI notices](../../licenses/optimizer/) alongside the optimizer.
