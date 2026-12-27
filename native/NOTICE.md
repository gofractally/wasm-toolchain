# Native wasm-toolchain runner notices

The native launcher is distributed under this repository's MIT license. Include
`LICENSE`, this notice and the generated `THIRD-PARTY.txt` with native builds.
Keep the notices in each separately downloaded compiler or optimizer pack.

The launcher embeds Wasmtime and its Cranelift compiler. Wasmtime's cache uses
Zstandard via `zstd-sys`. The bundled Zstandard library uses its BSD licensing
option. The generated notices include the Rust bindings, legacy decoder terms,
libdivsufsort-lite and xxHash attributions.

The unmodified [option-ext 0.2.0 source](https://static.crates.io/crates/option-ext/option-ext-0.2.0.crate)
is available under the Mozilla Public License 2.0. See `THIRD-PARTY.txt` for its
source checksum and license text.

## Modified WASI implementation

The Wasmtime Project Developers provide
[wasmtime-wasi 51.0.2](https://static.crates.io/crates/wasmtime-wasi/wasmtime-wasi-51.0.2.crate)
under [Apache-2.0 WITH LLVM-exception](https://github.com/gofractally/wasm-toolchain/blob/272c235e64e8df410252074b05890eee100f7a5c/native/vendor/wasmtime-wasi/LICENSE).
[gofractally modified `src/p1.rs`](https://github.com/gofractally/wasm-toolchain/commit/28357fbf3621a3105c5b144a0bd028deec5a7aed)
to sort WASI Preview 1 directory entries by name and renumber the continuation
cookies before returning pages of results. A
[second patch](https://github.com/gofractally/wasm-toolchain/commit/272c235e64e8df410252074b05890eee100f7a5c)
lets compiler guests use bounded, per-invocation file IDs for directory
entries and file metadata.
The runner uses the vendored crate
in `native/vendor/wasmtime-wasi`. The inventory generator checks every
file of the patched crate, including the original license. Its SHA-256
covers sorted lines of the form `<file SHA-256>  <relative path>` with two
spaces, UTF-8 encoding and LF endings. The inventory also records the
SHA-256 of the unmodified upstream archive.

## Reproducing the inventory

From the repository root, use Python 3.11+ and the build's Rust toolchain with
the standard library documentation installed.

```sh
python3 tools/native-notices.py dist/THIRD-PARTY.txt
```

The default inventory combines `aarch64-apple-darwin` and
`x86_64-unknown-linux-gnu`. Add `--target x86_64-unknown-linux-gnu` for
Linux alone. Add `--offline` when the locked crate archives are already cached.
The generator checks registry archives against `native/Cargo.lock`. It
includes build dependencies as well as runtime dependencies. Review the
inventory when changing dependencies, targets or external library linkage.
