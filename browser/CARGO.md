# Build a Cargo project offline

Open a folder or ZIP with `Cargo.toml` at its root. Choose **Build** to compile a single application or library. For command-line programs, select **Run** to execute the resulting Wasm in the browser. Download `cdylib` modules for their intended host or `rlib` archives for use as Rust libraries.

The browser reads TOML in JavaScript, resolves the dependencies supplied with the project and invokes the bundled Wasm compiler and linker. Build scripts and procedural macros run in WebAssembly. The target and build host both use `wasm32-wasip1`. All paths are relative to the uploaded files. Keep the entire project and its dependencies inside that directory.

## A minimal project

Place this manifest at `Cargo.toml`.

```toml
[package]
name = "sample"
version = "0.1.0"
edition = "2021"
```

Place this source at `src/main.rs`.

```rust
fn main() {
    let values = vec![12, 30];
    println!("{}", values.iter().sum::<i32>());
}
```

This program prints `42`. It needs no package registry or lockfile. The [larger example](examples/rust/) uses two path dependencies, a procedural macro and a build script. To exercise manifest resolution with that example, use the Cargo files and sources alone. An explicit `project.json` takes precedence when present.

## Choose a target

For a virtual workspace with one default member, the browser selects that member automatically. For multiple packages, binaries or feature choices, add `project.json` at the root. For example, a project containing `apps/cli/Cargo.toml` can select its `convert` binary with

```json
{
  "language": "cargo",
  "cargo": {
    "manifestPath": "apps/cli/Cargo.toml",
    "bin": "convert",
    "features": ["csv"],
    "noDefaultFeatures": true
  }
}
```

| Field inside `cargo` | Effect |
| --- | --- |
| `manifestPath` | Path to the package manifest. Defaults to `Cargo.toml`. |
| `bin` | Select one binary by name. The resolver recognizes `src/main.rs`, `src/bin/name.rs`, `src/bin/name/main.rs` and `[[bin]]` entries. |
| `lib` | Set to `true` to choose the library instead. A library declaring `cdylib` produces a Wasm module. A regular library produces an rlib. |
| `features` | Array of root feature names. For a selected binary, include its required features. |
| `noDefaultFeatures` | Set to `true` to skip the root package's default features. |
| `lockPath` | Override the location of `Cargo.lock`. The default is beside the workspace manifest or package manifest. |
| `vendorDir` | Directory of offline registry sources. Defaults to `vendor` at the upload root. |

## Supply dependencies

- **Local crates** use relative `path` entries in dependency tables. The resolver handles package renames, workspace inheritance of package version, edition and dependencies, and common `cfg` selectors for the WASI target.
- **Registry crates** require a Cargo lockfile with explicit crates.io package versions and a matching Cargo vendor tree. Both `vendor/name-version/` and `vendor/name/` layouts work. Include hidden `.cargo-checksum.json` files and every file listed in them. ZIP archives help preserve hidden files. Use an existing vendor archive or prepare a reusable one with `cargo vendor --locked --versioned-dirs vendor` in a trusted environment with the dependencies available. Once the source bundle is prepared, the browser build runs offline.
- **Shared dependencies** can live in an SDK ZIP. Add `"sdk": true` at the top level of `project.json`, attach the ZIP and use `"vendorDir": "sdk/vendor"` for an SDK containing `vendor/`. The `sdk` field can also hold the exact SHA-256 digest of that ZIP. Keep local path references consistent with the mounted `sdk/` directory.

The resolver follows the lockfile's direct dependency edges and checks matching versions and supplied Cargo checksums. Checks compare the vendor metadata with the lock and file contents. Use a trusted source archive. A lockfile alone contains no Rust sources.

The browser activates default, optional and forwarded features, including `dep:crate` and `crate?/feature`. Feature requests accumulate separately for ordinary target libraries and build-time dependencies. Build scripts can generate files in `OUT_DIR` and query the pinned Wasm rustc. See [Rust projects and build scripts](RUST.md) for the supported directives and process limits.

## JavaScript API

Run builds inside a worker so a long compile can be stopped. The input keys are project-relative paths with slash separators. Values can be UTF-8 strings or `Uint8Array` file contents.

```js
import {buildProject, cargoProject, runWasi} from './index.mjs';

const files = {
  'Cargo.toml': '[package]\nname="adder"\nversion="0.1.0"\nedition="2021"\n',
  'src/main.rs': 'fn main() { println!("{}", 40 + 2); }'
};
const graph = await cargoProject(files);
const {wasm} = await buildProject(files, {project: graph});
const {stdout} = await runWasi(wasm);
```

Calling `buildProject(files)` directly also resolves the manifest. Use `cargoProject(files, options)` when inspecting or adapting the graph before compilation.

## Scope

This is an offline build subset. It does not generate or update locks, fetch registry packages, run Cargo subcommands, build every workspace target, run tests or interpret arbitrary Cargo configuration. Cargo profiles, workspace lints, dev dependencies and many publish-time fields have no effect. The default build uses the browser Rust driver's settings. Complex prerelease requirements, platform selectors outside the supported WASI configuration, workspace globs, Git dependencies, alternative registries, `[patch]` and `[replace]` can require a prepared source bundle and an [explicit graph](RUST.md). Build scripts that require a native compiler, shell, network or operating system services need portable alternatives.

The manifest reader uses [smol-toml](vendor/smol-toml/README.md). The [resolver tests](../tests/browser-cargo.mjs) cover target choices, aliases, features, lockfiles, vendor checksums and rejected graphs.
