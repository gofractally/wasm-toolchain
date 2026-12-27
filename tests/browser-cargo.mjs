// node --test tests/browser-cargo.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cargoProject} from '../browser/cargo.mjs';

const manifest = name => `[package]
name = "${name}"
version = "0.1.0"
edition = "2021"
`;
const app = (extra='', files={}) => ({'Cargo.toml':manifest('app')+extra,'src/main.rs':'fn main() {}',...files});
const library = (name,extra='') => ({
  [name+'/Cargo.toml']:manifest(name)+extra, [name+'/src/lib.rs']:'',
});

test('path deps, renamed library and WASI build scripts with separate host features',async()=>{
  const files = app(`
[dependencies]
derive = { path = "derive" }
my-math = { package="helper", path = "helper", features = ["summation"] }
[build-dependencies]
helper = { path = "helper", default-features = false, features = ["codegen"] }
`,{
    'build.rs':'',
    ...library('derive',`[lib]
proc-macro = true
[dependencies]
helper = { path="../helper", default-features = false }
`),
    ...library('helper',`[lib]
name = "util"
[features]
default=["common"]
common=[]
summation=[]
codegen=[]
`),
  });
  const {crates} = await cargoProject(files);
  const root = crates.app;
  const procMacro = crates[root.dependencies.derive];
  assert.equal(root.build,'build.rs');
  assert.equal(procMacro.type,'proc-macro');
  assert.equal(procMacro.dependencies.util, root.buildDependencies.util);
  assert.deepEqual(crates[root.buildDependencies.util].features,['codegen']);
  assert.deepEqual(crates[root.dependencies.my_math].features,['common','default','summation']);
  assert.equal(crates[root.dependencies.my_math].name,'util');
});

test('workspace inheritance, UTF-8 bytes and matching target tables',async()=>{
  const files = {
    'Cargo.toml':`[workspace]
members = ["ui", "helper"]
[workspace.package]
version = "2.1.0"
edition = "2024"
[workspace.dependencies]
helper = {path = "helper", features = ["a"]}
`,
    'ui/Cargo.toml':new TextEncoder().encode(`[package]
name = "greeting"
edition.workspace = true
version.workspace = true
[target.'cfg(all(any(target_os="wasi", windows), not(unix), target_env="p1"))'.dependencies]
helper = {workspace=true, features=["b"]}
[target.'cfg(not(target_family="wasm"))'.dependencies]
unused = "2"
`),
    'ui/src/main.rs':'',
    ...library('helper','[features]\na=[]\nb=[]\n'),
  };
  const {crates} = await cargoProject(files,{manifestPath:'ui/Cargo.toml'});
  assert.equal(crates.app.edition,'2024');
  assert.equal(crates.app.version,'2.1.0');
  assert.equal(crates.app.manifestDir,'ui');
  const dep = crates[crates.app.dependencies.helper];
  assert.equal(dep.source,'helper/src/lib.rs');
  assert.deepEqual(dep.features,['a','b']);
  await assert.rejects(cargoProject(files),/workspace member/);
});

test('features close transitively and weak edges only apply to enabled dependencies',async()=>{
  const files = app(`[dependencies]
helper = { path = "helper", optional = true }
extra = { path = "extra", optional = true }
[features]
default = ["outer"]
outer = ["inner", "helper?/a"]
inner = ["outer", "dep:helper"]
weak = ["helper?/a"]
more = ["extra/b"]
`,{
    ...library('helper','[features]\na=[]\n'),
    ...library('extra','[features]\nb=[]\n'),
  });
  const {crates} = await cargoProject(files);
  assert.deepEqual(crates.app.features,['default','inner','outer']);
  assert.deepEqual(crates[crates.app.dependencies.helper].features,['a']);
  const {crates: others} = await cargoProject(files,{noDefaultFeatures:true,features:['weak','more']});
  assert.deepEqual(Object.keys(others.app.dependencies),['extra']);
  assert.deepEqual(others[others.app.dependencies.extra].features,['b']);
  await assert.rejects(cargoProject(files,{features:['helper']}),/unknown feature/);
});

test('bin and lib targets share one generated output directory',async()=>{
  const files = app('[lib]\ncrate-type=["cdylib","rlib"]\n',{'src/lib.rs':'','build.rs':''});
  const {crates} = await cargoProject(files);
  const bin = crates.app;
  assert.equal(bin.type,'bin');
  assert.equal(bin.buildKey,bin.dependencies.app);
  assert.equal(crates[bin.dependencies.app].type,'rlib');
  const {crates: lib} = await cargoProject(files,{lib:true});
  assert.equal(lib.app.type,'cdylib');
  assert.equal(lib.app.source,'src/lib.rs');
});

test('Cargo.lock disambiguates renamed vendored versions and checks file digests',async()=>{
  const registry = 'registry+https://github.com/rust-lang/crates.io-index';
  const hash = s => createHash('sha256').update(s).digest('hex');
  const files = app(`[dependencies]
first = {package="test-crate",version="1.1"}
second = {package="test-crate",version="~2.1"}
`);
  files['Cargo.lock'] = `version=4
[[package]]
name="app"
version="0.1.0"
dependencies=["test-crate 1.2.0", "test-crate 2.1.3"]
`;
  for (const version of ['1.2.0','2.1.3']) {
    const dir = 'vendor/test-crate-'+version+'/';
    const toml = manifest('test-crate').replace('0.1.0',version);
    files[dir+'Cargo.toml'] = toml;
    files[dir+'src/lib.rs'] = '';
    files[dir+'.cargo-checksum.json'] = JSON.stringify({
      package:hash(version),files:{'Cargo.toml':hash(toml),'src/lib.rs':hash('')},
    });
    files['Cargo.lock'] += `[[package]]
name="test-crate"
version="${version}"
source="${registry}"
checksum="${hash(version)}"
`;
  }
  const {crates} = await cargoProject(files);
  assert.equal(crates[crates.app.dependencies.first].version,'1.2.0');
  assert.equal(crates[crates.app.dependencies.second].version,'2.1.3');
  assert.equal(crates[crates.app.dependencies.first].registry,true);
  files['vendor/test-crate-1.2.0/src/lib.rs'] = 'edited';
  await assert.rejects(cargoProject(files),/checksum mismatch/);
  delete files['Cargo.lock'];
  await assert.rejects(cargoProject(files),/Cargo.lock/);
});

test('missing crates, invalid paths, cycles and malformed manifests fail during planning',async()=>{
  await assert.rejects(cargoProject(app('[dependencies]\nx={path="../x"}')),/escapes/);
  await assert.rejects(cargoProject(app('[dependencies]\nx={path="x"}')),/x\/Cargo.toml/);
  await assert.rejects(cargoProject(app('[dependencies]\nx={git="https:\/\/invalid"}')),/locked crates.io/);
  await assert.rejects(cargoProject(app('[dependencies]\na={path="a"}',{
    ...library('a','[dependencies]\nb={path="../b"}'),
    ...library('b','[dependencies]\na={path="../a"}'),
  })),/Cyclic dependency/);
  await assert.rejects(cargoProject(app('[invalid')),/Cargo.toml/);
});

test('single default workspace member and automatic binary discovery',async()=>{
  const files={
    'Cargo.toml':'[workspace]\nmembers=["helper","cli"]\ndefault-members=["cli"]\n',
    'cli/Cargo.toml':manifest('cli'),
    'cli/src/bin/test-tool/main.rs':'fn main() {}',
  };
  const {crates}=await cargoProject(files);
  assert.equal(crates.app.source,'cli/src/bin/test-tool/main.rs');
  assert.equal(crates.app.name,'test_tool');
  files['cli/src/bin/other.rs']='fn main() {}';
  await assert.rejects(cargoProject(files),/Choose bin/);
  const selected=await cargoProject(files,{bin:'other'});
  assert.equal(selected.crates.app.source,'cli/src/bin/other.rs');
});

test('named target aliases and explicit required-features',async()=>{
  const files=app(`
[features]
runtime = []
[[bin]]
name="custom"
path="src/main.rs"
required-features=["runtime"]
`);
  await assert.rejects(cargoProject(files),/requires feature runtime/);
  const {crates}=await cargoProject(files,{features:['runtime']});
  assert.equal(crates.app.name,'custom');
  assert.deepEqual(crates.app.features,['runtime']);
});
