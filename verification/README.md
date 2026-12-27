# Compiler verification for v0.1.0-rc.1

The [release packs](https://github.com/gofractally/wasm-toolchain/releases/tag/v0.1.0-rc.1) were assembled twice with identical archive hashes. A fresh anonymous Linux installation downloaded, tested and repacked all three with the same hashes. Browser workers on Chromium and WebKit produced the same sample outputs as Node.

| Report | Linux comparison |
|---|---|
| [Clang and LLD 22.1.2](clang-lld-22.1.2.json) | 102 static libraries, raw links and both optimized tools matched across two separate builds. A separate relink also matched. |
| [Rust 1.100.0-dev](rust-linux.json) | 1,984 cross LLVM object files, the raw and optimized compiler and 301 target library files matched. |
| [Binaryen 133](binaryen-133.json) | Two clean builds, including the compatibility links, reproduced the shipped optimizer. Both optimizer profiles matched native output on the two Tickets services. |

Each component was built in separate paths on one Linux host for that component. The reports establish repeatability under the specified prerequisites. They do not establish reproducibility across arbitrary operating system or tool versions. Compiler source builds are independent of the [full SDK integration tests](https://github.com/gofractally/psisdk/tree/main/verification).

Use the language-specific commands in [build](../build) to repeat the comparison. Check the release archive digest against the tagged [manifest](https://github.com/gofractally/wasm-toolchain/blob/v0.1.0-rc.1/release.json) before extracting. Each pack also has an inputs.json listing its tool digests.
