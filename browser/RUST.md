# Build Rust applications in the browser

The browser kit compiles for `wasm32-wasip1` with Rust 1.100.0-dev, its matching system and standard libraries and the compiler's embedded LLD. The compiler, build scripts, procedural macros and application all run as WebAssembly. No local Rust installation, Python, native linker or compiler server is needed.

## Try the example

Open the Rust example, build it and run the result. It prints `42`.

- [build.rs](examples/rust/build.rs) calls a Rust library, writes a file to `OUT_DIR`, enables a configuration flag and sets an environment variable.
- A [procedural macro](examples/rust/make/src/lib.rs) calls the [same library](examples/rust/math/src/lib.rs) during compilation. It checks that the macro itself was compiled for WASI.
- The [application](examples/rust/src/main.rs) reads the generated file and environment variable, expands the macro, uses a vector and prints the sum.

Change `[16, 24]` to `[16, 25]` in the build script and rebuild. The result changes to `43`. Each build starts with fresh files.

## Choose a project format

- A file named `main.rs` at the project root builds as a WASI command.
- For a project with `Cargo.toml`, follow [the Cargo guide](CARGO.md) to provide the sources and any vendored dependencies.
- A root `project.json` takes precedence. Use the explicit graph below for precise crate and compiler settings. The sample contains both this graph and Cargo manifests. Remove `project.json` from a copy to use Cargo resolution instead.

Here is a two-crate project. The ID `lib-v1` names an entry in the graph. The application refers to the library as `math`.

```json
{
  "language": "rust",
  "root": "app",
  "optLevel": "s",
  "crates": {
    "app": {
      "type": "bin",
      "source": "src/main.rs",
      "dependencies": { "math": "lib-v1" }
    },
    "lib-v1": {
      "name": "arithmetic",
      "manifestDir": "math",
      "source": "math/src/lib.rs"
    }
  }
}
```

Use `fn main() { println!("{}", math::sum(&[17, 25])); }` as `src/main.rs` and `pub fn sum(values: &[u32]) -> u32 { values.iter().sum() }` as `math/src/lib.rs`. For one crate, place its fields directly on the project, for example `{"language":"rust","source":"hello.rs"}`.

## Graph fields

The root ID defaults to `app`. The builder follows only reachable entries, rejects cycles and compiles dependencies first. `optLevel` accepts `0`, `1`, `2`, `3`, `s` or `z` and defaults to `s`. Paths in the graph are relative to the project root, even for nested packages. Use forward slashes and omit parent segments.

| Crate field | Meaning |
| --- | --- |
| `source` | Required path to the crate root. Rust resolves its modules and source includes normally. |
| `type` | Root outputs are `bin` (default), `cdylib` or `rlib`. Dependency types are `rlib` (default) or `proc-macro`. |
| `name`, `packageName` | Rust crate name and package name. The compiler uses `name`, then `packageName`, then the ID. Crate names use ASCII identifiers with hyphens converted to underscores. |
| `version`, `edition` | Default to `0.1.0` and `2021`. |
| `manifestDir` | Package working directory and `CARGO_MANIFEST_DIR`. Defaults to the project root. |
| `dependencies` | Map each source-level alias to an entry ID. Include procedural macros here when the crate uses them. |
| `build`, `buildDependencies` | Path to a build script and a separate dependency map for compiling that script. |
| `buildKey` | Shared ID for a package's library and binary when they use the same build script, dependency set and features. Omit for independent builds. |
| `features` | Array of feature names enabled for this crate and its build script. Supply the final enabled set per graph entry. |
| `cfg`, `rustflags` | Additional configuration predicates and compiler arguments for the crate. Each array element is a single argument. Build scripts use their own compiler invocation. |
| `registry` | The Cargo resolver marks registry dependencies to apply Cargo's `--cap-lints=allow` convention. |

For a library wrapper, set `type` to `cdylib` on the root, put the underlying `rlib` in its dependency map and use `"rustflags":["-Ccodegen-units=1","-Clto"]` for link-time optimization. A precompiled Wasm archive can also be linked explicitly, for example `"rustflags":["-Lnative=/work/lib","-lstatic=answer"]` with `lib/libanswer.a` in the project.

## Build scripts and macros

The script runs in the package directory with a private output directory. Both `HOST` and `TARGET` are `wasm32-wasip1`. Available variables include `OUT_DIR`, `PROFILE=release`, `OPT_LEVEL`, `DEBUG=false`, `NUM_JOBS=1`, the package name and version, manifest paths, feature variables and target configuration queried from rustc.

The builder reads both `cargo:` and `cargo::` output. It supports `rustc-cfg`, `rustc-check-cfg`, `rustc-env`, `warning` and `error`. It ignores `rerun-if-changed` and `rerun-if-env-changed` because every invocation rebuilds from source. Other directives, including native library discovery and linking directives, fail with an explicit diagnostic.

A script can probe `RUSTC` with `std::process::Command`. The adapter invokes a fresh instance of the bundled compiler, supports version queries and piped compile probes, and reports output and exit status. It runs synchronously. The adapter cannot launch other programs, open shell commands, inherit arbitrary file descriptors or spawn recursively. Build scripts that require a host OS tool, native dynamic library or concurrent subprocesses need a portable implementation. Ordinary built applications have no compiler access.

Procedural macros are compiled as Wasm from source using `-Zwasm-proc-macros`. Upstream macros with restrictions against Wasm targets may need changes. A panicking macro can terminate the current compile. Scripts and macros operate on the build's virtual files, so review third-party sources. Large dependency graphs can consume substantial memory. Use a disposable worker so a build can be stopped.

## JavaScript and verification

Use [the browser API](index.mjs) in a worker. The input is a map of project paths to strings or `Uint8Array` values. The toolkit loads the compiler and libraries from the browser packs. The app receives a separate filesystem when run.

```js
import {buildProject, runWasi} from "./index.mjs";

const files = {"main.rs": 'fn main() { println!("{}", 6 * 7); }'};
const {wasm, diagnostics} = await buildProject(files);
const {stdout, stderr} = await runWasi(wasm);
```

`bin` and `cdylib` return `wasm` bytes. Run a command with `runWasi` or give a `cdylib` to a host providing its imports. An `rlib` root returns `rlib` bytes for linking into another Rust build.

The source repository includes Node tests against the same browser modules. With the browser packs in `browser/packs/`, run these commands from the repository root. Node provides the test harness and local files. Compilation and linking use the browser modules.

```sh
node --test tests/browser-cargo.mjs
node tests/browser-rust.mjs
```

For the optional Serde integration test, pass the extracted directory containing the demo's `Cargo.toml`, `Cargo.lock`, `src` and `vendor`. This also exercises six build scripts, a derive macro and a JSON round trip.

```sh
node tests/browser-rust.mjs /absolute/path/to/serde-demo
```
