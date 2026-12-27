# Archive and assembly tools for WASI Preview 1

The tools are built from two independent upstream projects. Keep this file and both license directories with the binaries.

## llvm-ar and llvm-ranlib

The LLVM Project provides [LLVM 22.1.2](https://github.com/llvm/llvm-project/releases/tag/llvmorg-22.1.2) under Apache-2.0 WITH LLVM-exception. Both command names run the same binary. The compiler targets WebAssembly and links the Psiserve [WASI compatibility layer](https://github.com/gofractally/psiserve/tree/e86784e6d7a5085419a10713dea3cdd98804536c/cmake/llvm-wasi). The build pre-includes sys/types.h for the C signal stubs so their signal mask representation agrees with the C++ code. LLVM source is unmodified.

The host libraries come from [wasi-libc, wasi-sdk-32](https://github.com/WebAssembly/wasi-libc/tree/wasi-sdk-32) and LLVM 22.1.2 (libc++, libc++abi and compiler-rt). See licenses/llvm for the licenses and third-party notices. Binaryen 133 optimizes the executable.

## wasm-as

Copyright 2015 WebAssembly Community Group participants. The assembler uses Binaryen 133 from [wasm-opt-sys 0.133.0](https://crates.io/crates/wasm-opt-sys/0.133.0) under Apache-2.0. See licenses/binaryen/NOTICE.md for the WASI SDK 33 runtime, LLVM, FP16 and build adaptations.
