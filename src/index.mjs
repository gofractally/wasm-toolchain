// One source per build. The caller chooses a trusted kit by importing its module.
// The selected compiler only receives the in-memory WASI filesystem below.
import {MemFS} from './fs.mjs';
import {WASI, ExitError} from './wasi.mjs';
import {inputs} from './inputs.mjs';

async function bytes(name) {
  const pin = inputs[name];
  if (!pin) throw Error('Missing tool input ' + name + '. Install the matching language pack.');
  const url = new URL('../tools/' + name, import.meta.url);
  let data;
  if (url.protocol === 'file:') {
    const {readFile} = await import('node:fs/promises');
    data = await readFile(url);
  } else {
    const response = await fetch(url, {credentials: 'omit', redirect: 'error'});
    if (!response.ok) throw Error('Tool download failed ' + name + ' (' + response.status + ')');
    data = new Uint8Array(await response.arrayBuffer());
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  const hex = Array.from(digest, n => n.toString(16).padStart(2,'0')).join('');
  if (data.byteLength !== pin.bytes || hex !== pin.sha256) throw Error('Tool integrity check failed for '+name);
  return data;
}

async function execute(tool, fs, args) {
  const module = await WebAssembly.compile(await bytes(tool));
  let log = '';
  const write = text => { if (log.length < 65536) log += text; };
  const host = new WASI({
    args, fs, stdout:write, stderr:write, preopens:['/','/work','/sysroot','/tmp'],
    env:['LANG=C','PWD=/work','HOME=/work','TMPDIR=/tmp','SOURCE_DATE_EPOCH=946684800',
      'BINARYEN_CORES=1','RUST_SYSROOT=/sysroot','PSISERVE_WASM_CWD=/work'],
  });
  const imports = host.imports();
  // The freestanding compiler uses embedded LLD. Optional subprocess probes
  // receive WASI ENOSYS. Never pass them through to the operating system.
  const unsupported = () => 52;
  imports.psiserve_process = {spawn:unsupported, kill:unsupported, wait:unsupported, poll:unsupported};
  imports.wasi_snapshot_preview1.fd_fdstat_set_rights = unsupported;
  if (tool === 'wasm-opt.wasm') {
    const api = imports.wasi_snapshot_preview1;
    api.random_get = (ptr,len) => {
      new Uint8Array(host.memory.buffer,ptr>>>0,len>>>0).fill(0);
      return 0;
    };
    let ticks=0n;
    api.clock_time_get = (_clock, _precision, ptr) => {
      host._writeU64(ptr,946684800000000000n + ++ticks * 1000000n);
      return 0;
    };
  }
  const instance = await WebAssembly.instantiate(module,imports);
  host.bind(instance);
  let failure;
  try { instance.exports._start(); }
  catch (err) {
    if (!(err instanceof ExitError && err.code === 0)) failure = err;
  } finally { host._flush(); }
  if (failure) throw Error(args[0]+' failed\n'+(log.trim() || failure.message));
  return log.trim();
}

function volume() {
  const fs = new MemFS();
  for (const dir of ['/work','/sysroot','/tmp']) fs.mkdir(dir);
  return fs;
}
function result(fs, diagnostics) {
  const wasm = fs.readFile('/work/main.wasm');
  if (!wasm?.length || !WebAssembly.validate(wasm)) throw Error('No valid output. '+diagnostics);
  return {wasm, diagnostics:diagnostics.filter(Boolean)};
}

export async function compile({language,source}) {
  if (typeof source !== 'string') throw TypeError('Expected source text');
  const fs=volume(), log=[];
  if (language === 'cpp' || language === 'c') {
    const c = language === 'c';
    const path = c ? '/work/main.c' : '/work/main.cpp';
    fs.writeFile(path,source);
    log.push(await execute('clang.wasm',fs,[c?'clang':'clang++','--target=wasm32-unknown-unknown',
      c?'-std=c17':'-std=c++20','-ffreestanding',...(c?[]:['-fno-exceptions','-fno-rtti']),
      '-nostdinc','-Werror=date-time','-Os','-flto=full','-c',path,'-o','/work/main.o']));
    log.push(await execute('wasm-ld.wasm',fs,['wasm-ld','--threads=1','--no-entry','--export-all',
      '--strip-all','--lto-O2','/work/main.o','-o','/work/main.wasm']));
  } else if (language === 'rust') {
    const target='wasm32-wasip1';
    for (const name of Object.keys(inputs).filter(n=>/\.(rlib|rmeta)$/.test(n))) {
      fs.writeFile('/sysroot/lib/rustlib/'+target+'/lib/'+name,await bytes(name));
    }
    fs.writeFile('/work/lib.rs',source);
    log.push(await execute('rustc.wasm',fs,['rustc','--sysroot','/sysroot','--target',target,
      '--edition','2021','--crate-type','cdylib','--color','never','-Cpanic=abort','-Copt-level=z',
      '-Ccodegen-units=1','-Clinker-plugin-lto','-Cstrip=symbols','-Clink-arg=--lto-O2',
      '-Clink-arg=--threads=1','-Clink-self-contained=no','/work/lib.rs','-o','/work/main.wasm']));
  } else throw Error('Expected language c, cpp or rust');
  return result(fs,log);
}

export async function optimize(input) {
  if (!(input instanceof Uint8Array) || !WebAssembly.validate(input)) throw Error('Expected WebAssembly bytes');
  const fs=volume();
  fs.writeFile('/work/input.wasm',input);
  const log=await execute('wasm-opt.wasm',fs,['wasm-opt','/work/input.wasm','-O2','--shrink-level=1',
    '--enable-bulk-memory','--enable-nontrapping-float-to-int','--enable-sign-ext','--enable-simd',
    '--enable-wide-arithmetic','--enable-multivalue','-o','/work/main.wasm']);
  return result(fs,[log]);
}
