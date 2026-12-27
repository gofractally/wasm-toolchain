// node tests/browser-rust.mjs [path/to/unpacked/serde-demo]
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {join, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cargoProject} from '../browser/cargo.mjs';
import {buildRust} from '../browser/rust.mjs';
import {runWasi} from '../browser/runtime.mjs';
import {nodeOptions} from './browser-node.mjs';

async function projectFiles(dir) {
  const files = Object.create(null);
  for (const file of await readdir(dir, {recursive: true, withFileTypes: true})) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    files[relative(dir, path).split(sep).join('/')] = new Uint8Array(await readFile(path));
  }
  return files;
}

async function command(project, files, stdout) {
  const {wasm} = await buildRust(project, files, nodeOptions);
  assert.deepEqual(await runWasi(wasm), {stdout, stderr: ''});
  return wasm;
}

const example = await projectFiles(fileURLToPath(new URL('../browser/examples/rust/', import.meta.url)));
const graph = JSON.parse(new TextDecoder().decode(example['project.json']));
await command(graph, example, '42\n');
await command(await cargoProject(example), example, '42\n');
await command(graph, {...example, 'math/src/lib.rs': 'pub fn sum(_: &[u32]) -> u32 { 99 }'}, '99\n');
console.log('PASS Rust std, build script, procedural macro and source edits');

// Probe the real bundled compiler through std::process::Command, including
// a failed probe, a piped source file and an unrelated executable.
const probes = {
  'src/main.rs': 'fn main() { println!("{}", env!("VERSION")); }',
  'build.rs': `
use std::{env, io::Write, process::{Command, Stdio}, path::PathBuf};
fn main() {
    let compiler = env::var("RUSTC").unwrap();
    let info = Command::new(&compiler).arg("-vV").output().unwrap();
    assert!(info.status.success());
    let version = String::from_utf8(info.stdout).unwrap();
    println!("cargo:rustc-env=VERSION={}", version.lines().next().unwrap());
    let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("probe.rmeta");
    let mut child = Command::new(&compiler)
        .args(["--crate-type=rlib", "--emit=metadata", "--target=wasm32-wasip1", "-o"])
        .arg(&out).arg("-").stdin(Stdio::piped()).spawn().unwrap();
    writeln!(child.stdin.take().unwrap(), "pub const TEST: u32 = 22;").unwrap();
    assert!(child.wait().unwrap().success());
    assert!(out.exists());
    let err = Command::new(&compiler).arg("--unsupported-flag").output().unwrap();
    assert!(!err.status.success());
    assert!(!err.stderr.is_empty());
    assert!(Command::new("/bin/sh").status().is_err());
}`,
};
await command({source: 'src/main.rs', build: 'build.rs'}, probes, 'rustc 1.100.0-dev\n');
console.log('PASS build script compiler version, stdin, exit status and command restrictions');

const common = {source: 'src/lib.rs'};
const library = {'src/lib.rs': '#[no_mangle] pub extern "C" fn answer() -> u32 { 42 }'};
const {wasm} = await buildRust({...common, type: 'cdylib'}, library, nodeOptions);
const {instance} = await WebAssembly.instantiate(wasm, {});
assert.equal(instance.exports.answer(), 42);
const {rlib} = await buildRust({...common, type: 'rlib'}, library, nodeOptions);
assert.equal(new TextDecoder().decode(rlib.subarray(0, 8)), '!<arch>\n');
const wrapped = await buildRust({
  root: 'wrapper', optLevel: '0', crates: {
    shared: common,
    wrapper: {
      source: 'wrapper.rs', type: 'cdylib', dependencies: {original: 'shared'},
      rustflags: ['-Copt-level=s', '-Ccodegen-units=1', '-Clto'],
    },
  },
}, {
  'src/lib.rs': 'pub fn value() -> u32 { 42 }',
  'wrapper.rs': '#[no_mangle] pub extern "C" fn answer() -> u32 { original::value() }',
}, nodeOptions);
assert.equal((await WebAssembly.instantiate(wrapped.wasm, {})).instance.exports.answer(), 42);
console.log('PASS cdylib, rlib and wrapper link with LTO');

// The compiler also uses readdir to discover transitive dependencies.
// A partially filled directory buffer must not be mistaken for EOF.
const listing = await buildRust({source: 'main.rs'}, {
  'main.rs': 'fn main() { println!("{}", std::fs::read_dir("/work/list").unwrap().count()); }',
}, nodeOptions);
const manyFiles = Object.fromEntries(Array.from({length: 2000}, (_, i) => ['list/libexample_' + i + '.rlib', '']));
assert.equal((await runWasi(listing.wasm, {files: manyFiles})).stdout, '2000\n');
console.log('PASS multi-buffer directory enumeration');

await assert.rejects(buildRust({...common, dependencies: {a: 'app'}}, library), /cycle/i);
await assert.rejects(buildRust({...common, dependencies: {a: 'missing'}}, library), /Unknown crate/);
await assert.rejects(buildRust({source: '../lib.rs'}, library), /path/);
await assert.rejects(buildRust({...common, build: 'build.rs'}, {
  ...library, 'build.rs': 'fn main() { println!("cargo::unknown=ignored"); }',
}, nodeOptions), /Unsupported build script directive/);
console.log('PASS malformed graphs and unsupported build directives');

if (process.argv[2]) {
  const files = await projectFiles(process.argv[2]);
  const project = await cargoProject(files);
  assert.equal(Object.keys(project.crates).length, 12);
  assert.equal(Object.values(project.crates).filter(c => c.build).length, 6);
  const app = await command(project, files, '42\n');
  console.log('PASS vendored serde_json round trip,', app.length, 'bytes');
}
