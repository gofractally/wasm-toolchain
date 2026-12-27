# Compiler verification for v0.1.0-rc.1

The [release packs](https://github.com/gofractally/wasm-toolchain/releases/tag/v0.1.0-rc.1) were assembled twice with identical archive hashes. A fresh anonymous Linux installation downloaded, tested and repacked all three with the same hashes. Browser workers on Chromium and WebKit produced the same sample outputs as Node.

| Report | Linux comparison |
|---|---|
| [Clang and LLD 22.1.2](clang-lld-22.1.2.json) | 102 static libraries, raw links and both optimized tools matched across two separate builds. A separate relink also matched. |
| [Rust 1.100.0-dev](rust-linux.json) | 1,984 cross LLVM object files, the raw and optimized compiler and 301 target library files matched. |
| [Binaryen 133](binaryen-133.json) | Two clean builds, including the compatibility links, reproduced the shipped optimizer. Both optimizer profiles matched native output on the two Tickets services. |

Each component was built in separate paths on one Linux host for that component. The reports establish repeatability under the specified prerequisites. They do not establish reproducibility across arbitrary operating system or tool versions. Compiler source builds are independent of the [full SDK integration tests](https://github.com/gofractally/psisdk/tree/main/verification).

Use the language-specific commands in [build](../build) to repeat the comparison. Check the release archive digest against the tagged [manifest](https://github.com/gofractally/wasm-toolchain/blob/v0.1.0-rc.1/release.json) before extracting. Each pack also has an inputs.json listing its tool digests.

## Native Wasmtime host

The [experimental Rust runner](../native) on `main` loads the RC1 compiler packs directly. On macOS arm64 and Linux x86-64, [the smoke test](../qa/native.sh) produced the following outputs using Wasmtime 51.0.2. Node.js 22.22.2 produced the same bytes. The browser tests on Chromium 159 and WebKit 27.2 matched the two compiler results. The browser optimizer test uses a different input.

| Input | Output bytes | SHA-256 |
|---|---:|---|
| [gray.cpp](../examples/gray.cpp) | 353 | `b13c40baa90afe299a4328b6d0d329ac350eff360f3f4295e50c1f3b348b32de` |
| [gray.rs](../examples/gray.rs) | 89 | `a4c22fdc8eae58e533eb0d682544ac828aaba1eef4cb502bdb356b83852a61ec` |
| Binaryen on the Rust output | 78 | `1bee0d1e052fce9d37bf3bd569712dbd6c41f24e669812ec2467d38836129223` |

On Linux, preparing Clang and LLD took 7.72 seconds with an empty cache and 384 ms in the next process. In a separate run, preparing rustc and its libraries took 6.98 seconds cold and 417 ms on restart. These individual timings include tool integrity checks and module preparation. They exclude compilation of the example itself. Exact times depend on the host and its load.

Replacing `gray.cpp` with a function returning 42 changed the output to 328 bytes while both JIT lookups still hit. Invalid C++ failed with those same hits. Altering a byte of the compiler itself failed the integrity check. The test starts with a fresh cache and does not share cached native code across machines.
