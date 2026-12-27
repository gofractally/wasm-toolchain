# Binaryen 133 for WASI Preview 1

Copyright 2015 WebAssembly Community Group participants.

This distribution builds the Binaryen sources from [wasm-opt-sys 0.133.0](https://crates.io/crates/wasm-opt-sys/0.133.0) under the Apache License, Version 2.0. See BINARYEN-LICENSE, FP16-LICENSE, LLVM-LICENSE and LLVM-SUPPORT-LICENSE for the upstream terms and third-party notices. The maintainer build adds a WASI stub for the optional fuzz-statistics lock, configures an abbreviated LLVM support build, and translates exception instructions with native Binaryen 133. The PsiDE compatibility profile also normalizes the build path in two libc++abi diagnostics.

The linked runtimes come from [WASI SDK 33](https://github.com/WebAssembly/wasi-sdk/tree/c10c0507deb3e5aad506f1f9f32084e49a21834b), which pins [wasi-libc](https://github.com/WebAssembly/wasi-libc/tree/161b3195fc2558d2b1ba3eb9ffae3b2b47407623) and the [LLVM runtimes](https://github.com/llvm/llvm-project/tree/4434dabb69916856b824f68a64b029c67175e532). The wasi-prefixed files cover the SDK, compiler-rt, libc++, libc++abi, libunwind, wasi-libc and its included components.
