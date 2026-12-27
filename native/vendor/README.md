# Stable WASI directory order

The two native compiler hosts use the same [Wasmtime WASI 51.0.2](https://static.crates.io/crates/wasmtime-wasi/wasmtime-wasi-51.0.2.crate) source. The original archive has SHA-256 `bb8978b83085c49866e6801e28e4edde0dbd30867688958dfc14314302a066c6`. The upstream [license](wasmtime-wasi/LICENSE) applies. The original import is the parent of the change to `src/p1.rs`.

Rust searches for dependencies via WASI Preview 1. The same files can arrive in a different order on different filesystems. This changes the instructions executed and the amount of Wasmtime fuel charged. The local change to `fd_readdir` sorts the collected entries by name before pagination and assigns new continuation cookies. The `.` and `..` entries keep their original positions. The patch uses the existing validated descriptors and directory reads. No capability or host file access changes.

To update, compare the next upstream implementation, remove the local change if upstream supplies deterministic enumeration, run the cookie test and compare the full cross-host compiler reports. The runner depends on the path here. PsiSDK pins the exact repository revision.
