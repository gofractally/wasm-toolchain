# Wasm Toolchain for browsers

## Use the hosted editor

[Open the editor](https://gofractally.github.io/wasm-toolchain/). Select **Build** to fetch the compiler and libraries for that project. The first C++ example needs 48.5 MiB of compressed files and the Rust example needs 54.6 MiB. The bar shows the current file’s compressed bytes and percentage. The clock shows elapsed build time. Verification and compilation show an animated bar.

**Cancel build** or **Esc** aborts the active download and stops the worker. You can switch projects directly during a build or run. The editor keeps each project’s edits in the tab. Select **Build** to start the newly selected project. After five seconds without data the editor reports the wait. After 45 seconds without data it stops the request and offers **Retry build**. A retry starts a new build and can reuse files in the browser’s HTTP cache.

## Open the standalone file

Open `Wasm-Toolchain.html` in a desktop browser. Both language packs and the compiler worker are embedded. The file works with networking disabled. It needs no installed SDK, package manager, Python, native linker, extension or local server. The target is single-threaded `wasm32-wasip1`.

1. Choose the C++ or Rust example. Select **Build**, then **Run**. Both examples compute 42. Edit `build.rs` in the Rust project to change the generated value and build again.
2. Use **Open ZIP** or **Open folder** to import a project. An archive should contain files at its root. Include all sources and vendored dependencies. Folder import skips `.git`, `node_modules` and `target`. For Cargo projects, keep `.cargo-checksum.json` in every vendor directory. ZIP import preserves hidden files.
3. Use **Attach SDK** only if the manifest declares a separate SDK. Build a command, a library or a module with application-specific imports. Download the resulting `app.wasm` or `libapp.rlib`. Only WASI commands with `_start` and supported imports run in the workspace.
4. Use **Save project** to save edits before closing. The SDK remains a separate file. The page does not save projects to a server or to permanent browser storage.

A recent 64-bit browser with WebAssembly, Web Crypto, gzip decompression streams and workers is required. Browser memory use depends on project size. Use **Cancel build** or **Stop** to terminate the current task. A compiler can exhaust a tab's resources. Use trusted projects and SDKs. Each build receives the provided project files and the selected SDK. Commands run separately with a fresh filesystem. The included WASI implementation covers compiler and example requirements, including files, standard input and output. It does not provide sockets or arbitrary OS processes.

## Language support

The six compiler tools run as Wasm. The packs include Clang and LLD 22.1.2, LLVM ar with ranlib mode, Rust 1.100.0-dev with embedded LLD, Binaryen 133 wasm-opt and wasm-as. SHA-256 pins cover the compressed tool bytes and both target images. The toolchain mounts Clang headers and compiler builtins, WASI SDK 33 startup files, libc, libc++ and libc++abi, or the matching Rust sysroot with standard libraries and metadata. No application SDK is mounted by default.

- [Rust graph and build scripts](RUST.md) explains libraries, build-time code and procedural macros. [Offline Cargo projects](CARGO.md) explains the manifest and lockfile subset. The browser resolver is implemented in JavaScript. Arbitrary native build dependencies, system command execution and multidestination Cargo workflows are outside this interface.
- C and C++ use a direct Clang, archive and LLD build plan. For a small program, open a folder of C and C++ sources. For include directories, flags or libraries add `project.json`. CMake and shell commands are not interpreted. Wasm C++ defaults to C++20 without exceptions and C defaults to C17.

```json
{
  "language": "cpp",
  "includeDirs": ["include"],
  "sources": ["main.cpp"],
  "libraries": [{"name": "series", "sources": ["src/series.c"]}],
  "optimize": "Os"
}
```

`compileFlags`, `cflags`, `cxxflags` and `linkFlags` are arrays of arguments. Link flags go to LLD directly. Library entries can also be paths to Wasm objects or static archives. `kind` accepts `command`, `reactor` or `freestanding`. A reactor takes `exports`, an array of C symbol names. A freestanding project supplies its own runtime. An optional `optimize` applies Binaryen with `O1`, `O2`, `O3`, `Os` or `Oz`.

## Separate application SDKs

Application frameworks own their headers, dependencies, service runtimes and link rules. An SDK is a ZIP whose entries appear under `sdk/` inside the project volume at build time. Put `"sdk": true` in `project.json` to require one, or specify the lowercase SHA-256 digest of the SDK ZIP in place of `true` to require a specific version. A mismatch fails before any compiler runs. Project and SDK archives each have a 512 MiB expanded-size limit and a 60,000-file limit. Manifest paths are project-relative. A compiler argument that requires an absolute path can use `/work/sdk/...`.

A `postLink` sequence can apply a WASI command supplied in the SDK or project, then optimize the module. A command receives the current module at `/work/input.wasm` and must write `/work/output.wasm`. Its arguments are those two paths followed by the listed input paths. It has access to just these files and its own temporary directories. Each step must return valid Wasm. The top-level `optimize`, if set, runs last.

```json
{
  "language": "rust",
  "source": "src/lib.rs",
  "type": "cdylib",
  "sdk": true,
  "postLink": [
    {"tool": "sdk/tools/link.wasm", "inputs": ["sdk/lib/adapter.wasm"]},
    {"optimize": "Os"}
  ]
}
```

## Embed in another web application

The browser distribution ZIP contains an importable version. Keep `browser/` and `src/` beside each other. Serve static files from a secure origin with the JavaScript module MIME type. The worker fetches the compiler packs from that origin on demand. A build sends no source or credentials over the network. A consuming application may provide `loadPack(name)` returning the compressed bytes in a Uint8Array to use its own offline store. The runtime checks those bytes against the same pins.

```js
const worker = new Worker(new URL('./browser/worker.mjs', import.meta.url), {type:'module'});
worker.onmessage = ({data}) => {
  if (data.progress) console.log(data.progress);
  else if (data.error) console.error(data.error);
  else console.log('Compiled bytes', (data.wasm ?? data.rlib).length);
};
worker.postMessage({files: {
  'main.cpp': '#include <cstdio>\nint main() { std::puts("Hello"); }'
}});
```

For a command run, start another worker and send `{operation:'run', wasm, settings:{stdin:'...'}}`. For the project API use `buildProject(files, options)` from `browser/index.mjs`. It accepts project-relative paths mapped to UTF-8 strings or Uint8Arrays. Options include `project` for an explicit manifest, `sdk` for a ZIP as a File or Uint8Array, `onProgress` and `loadPack`. The lower-level `createBuild` exposes the virtual filesystem and compiler commands. Use a worker for each build and terminate it on cancellation.

## Maintainer checks

For local development, download `browser-modules.zip` from the [matching browser release](https://github.com/gofractally/wasm-toolchain/releases). Verify it against the published `SHA256SUMS`. Extract `wasm-toolchain/browser/packs/` and `wasm-toolchain/browser/licenses.zip` into your checkout's `browser/` directory, keeping the `packs/` subdirectory. Serve the checkout on localhost and open `/browser/`. The packs must match `browser/pack-index.mjs`.

The end-user standalone file needs no assembly. To regenerate from source, use an extracted native kit with the pinned target files. `tools/pack-browser.mjs` only reads compiler Wasm modules and target files. `tools/standalone.mjs` also reads the licenses. The tested packaging environment used Node 25.9.0 and esbuild 0.28.2. The browser ZIP already includes the generated packs, licenses and both examples. The browser page includes a **Download licenses** action in **Quick guide**.

```sh
node tools/pack-browser.mjs "$kit"
node tools/standalone.mjs "$kit" Wasm-Toolchain.html
node --test tests/browser-cargo.mjs
node tests/browser-runtime.mjs
node tests/browser-cpp.mjs
node tests/browser-rust.mjs
node tests/browser-download.mjs chromium
node tests/browser-offline.mjs Wasm-Toolchain.html chromium
```

The last two tests require Playwright Core and its installed browser executable. The download test uses a local HTTP server to simulate slow and failed transfers and verifies that cancellation closes the stream. The offline test loads the file with networking disabled, checks downloads, runs the programs, modifies the build script, rebuilds and cancels a build. Use `webkit` or `firefox` in place of `chromium` to test those engines. The source tree includes smol-toml 1.9.1 and fflate 0.8.4 under `browser/vendor/` with their license files.
