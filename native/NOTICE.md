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

## Reproducing the inventory

From the repository root, use Python 3.11+ and the build's Rust toolchain with
the standard library documentation installed.

```sh
python3 tools/native-notices.py dist/THIRD-PARTY.txt
```

The default inventory combines `aarch64-apple-darwin` and
`x86_64-unknown-linux-gnu`. Add `--target x86_64-unknown-linux-gnu` for
Linux alone. Add `--offline` when the locked crate archives are already cached.
The generator checks each source archive against `native/Cargo.lock`. It
includes build dependencies as well as runtime dependencies. Review the
inventory when changing dependencies, targets or external library linkage.
