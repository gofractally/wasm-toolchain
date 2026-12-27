// No native command execution. The only persistent state is the verified
// module/pack cache owned by the caller's worker. A build owns its own files.
import {MemFS, normalize} from '../src/fs.mjs';
import {WASI, ExitError} from '../src/wasi.mjs';
import {packs} from './pack-index.mjs';

// The editor owns the request signal so it can cancel a pending response even
// while terminating the compiler worker. The pinned size is available before
// the server responds, including on servers that omit Content-Length.
export async function fetchPack(name,{signal,onBytes,idleMs=45000}={}) {
  if (!Object.hasOwn(packs,name)) throw Error('Unknown compiler input '+name);
  const total = packs[name].bytes;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  let timer, timedOut = false;
  function watch() {
    clearTimeout(timer);
    timer = setTimeout(()=>{timedOut=true;cancel();},idleMs);
  }
  signal?.throwIfAborted();
  signal?.addEventListener('abort',cancel,{once:true});
  try {
    onBytes?.(0,total);
    watch();
    const response = await fetch(new URL('./packs/'+name+'.bin',import.meta.url),
      {credentials:'omit',redirect:'error',signal:controller.signal});
    if (!response.ok) throw Error('HTTP '+response.status);
    const reader = response.body.getReader();
    const data = new Uint8Array(total);
    let offset = 0;
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      if (offset+value.length>total) throw Error('Unexpected extra bytes');
      data.set(value,offset);
      offset += value.length;
      watch();
      onBytes?.(offset,total);
    }
    if (offset!==total) throw Error('Incomplete download');
    return data;
  } catch (error) {
    cancel();
    signal?.throwIfAborted();
    const why = timedOut ? 'No data received for '+idleMs/1000+' seconds' : error.message;
    throw Error('Could not download '+name+'. '+why+'.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',cancel);
  }
}
const hex = bytes => Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');

async function unpack(name,load) {
  if (!Object.hasOwn(packs,name)) throw Error('Unknown compiler input '+name);
  const pin = packs[name];
  const data = await load(name);
  if (data.byteLength !== pin.bytes ||
      hex(new Uint8Array(await crypto.subtle.digest('SHA-256',data))) !== pin.sha256)
    throw Error('Integrity check failed for '+name);
  const stream = new ReadableStream({start(controller){controller.enqueue(data);controller.close();}}).pipeThrough(new DecompressionStream('gzip'));
  const raw = new Uint8Array(pin.raw);
  let offset = 0;
  const reader = stream.getReader();
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    raw.set(value,offset);
    offset += value.length;
  }
  if (offset !== pin.raw) throw Error('Truncated input '+name);
  if (!name.endsWith('-sysroot')) return WebAssembly.compile(raw);
  const end = 4 + new DataView(raw.buffer).getUint32(0,true);
  const table = JSON.parse(new TextDecoder().decode(raw.subarray(4,end)));
  return table.map(([path,start,length]) => [path,raw.subarray(end+start,end+start+length)]);
}

const caches = new WeakMap();
async function asset(name,{loadPack=fetchPack,onProgress,onPackReady}={}) {
  if (!caches.has(loadPack)) caches.set(loadPack,new Map());
  const cache = caches.get(loadPack);
  if (!cache.has(name)) {
    onProgress?.('Loading '+name);
    cache.set(name,unpack(name,loadPack).catch(error=>{cache.delete(name); throw error;}));
    const ready=await cache.get(name);
    onPackReady?.(name);
    return ready;
  }
  return cache.get(name);
}

export function projectPath(path) {
  if (typeof path !== 'string' || !path || /[\\\0]/.test(path) ||
      path.split('/').some(part=>!part || part==='.' || part==='..'))
    throw Error('Invalid project path '+path);
  return '/work/'+path;
}

function volume(files) {
  const fs = new MemFS();
  for (const dir of ['/work','/build','/tmp','/sysroot']) fs.mkdir(dir);
  for (const [key,data] of Object.entries(files)) {
    if (typeof data !== 'string' && !(data instanceof Uint8Array))
      throw TypeError('Expected text or Uint8Array for '+key);
    const path = projectPath(key);
    if (fs.exists(path)) throw Error('File conflicts with another project path '+key);
    fs.writeFile(path,data instanceof Uint8Array ? new Uint8Array(data) : data);
  }
  return fs;
}

export function executeSync(module,fs,args,{env={},cwd='/work',stdin='',deterministic=false,processAdapter,captureExit=false}={}) {
  cwd = normalize(cwd);
  if (fs.get(cwd)?.kind !== 'dir') throw Error('Missing WASI working directory '+cwd);
  const vars = {LANG:'C',HOME:'/work',TMPDIR:'/tmp',SOURCE_DATE_EPOCH:'946684800',
    BINARYEN_CORES:'1',RUST_SYSROOT:'/sysroot', ...env, PWD:cwd,PSISERVE_WASM_CWD:cwd};
  const lines = Object.entries(vars).map(([k,v])=>k+'='+v);
  if ([...args,...lines].some(a=>typeof a!=='string'||a.includes('\0'))) throw Error('Invalid WASI argument');
  let stdout='',stderr='';
  const host = new WASI({fs,args,env:lines,
    preopens:[{name:'.',path:cwd},'/','/work','/build','/tmp','/sysroot'],
    stdout:s=>{ stdout += s; },stderr:s=>{ stderr += s; },
    stdin:()=>{const data=stdin; stdin=null; return data;},
    outputLimit:4*1024*1024,
    readOnly:['/sysroot','/lib','/VERSION'],
  });
  const imports = host.imports();
  const unsupported = () => 52;
  imports.psiserve_process = {spawn:unsupported,kill:unsupported,wait:unsupported,poll:unsupported};
  processAdapter?.(host,imports);
  const api = imports.wasi_snapshot_preview1;
  api.fd_fdstat_set_rights = unsupported;
  if (deterministic) {
    let ticks=0n;
    api.random_get = (p,n) => { new Uint8Array(host.memory.buffer,p>>>0,n>>>0).fill(0); return 0; };
    api.clock_time_get = (_id,_precision,p) => {
      host._writeU64(p,946684800000000000n + (++ticks)*1000000n); return 0;
    };
  }
  const instance = new WebAssembly.Instance(module,imports);
  host.bind(instance);
  if (!instance.exports._start) throw Error('WASI command requires _start. Download reactor modules for use with their own host.');
  let failure;
  try { instance.exports._start(); }
  catch (error) { if (!(error instanceof ExitError && error.code===0)) failure=error; }
  finally { host._flush(); }
  if (captureExit && (!failure || failure instanceof ExitError)) return {stdout,stderr,code:failure?.code ?? 0};
  if (failure) throw Error(args[0]+' failed ('+failure.message+')\n'+stderr+stdout);
  return {stdout,stderr};
}

export async function createBuild(language,files,options={}) {
  const fs = volume(files);
  const logs = [];
  if (!['rust','cpp','c','tools'].includes(language)) throw Error('Unknown language '+language);
  if (language!=='tools') {
    const entries = await asset(language==='rust'?'rust-sysroot':'cpp-sysroot',options);
    for (const [path,bytes] of entries) fs.writeFile(path,bytes);
    if (language!=='rust') fs.mkdir('/sysroot/include/c++/v1');
  }
  async function run(command,args,settings) {
    const tool = command==='clang++' ? 'clang' : command==='llvm-ranlib' ? 'llvm-ar' : command;
    if (!['clang','llvm-ar','wasm-ld','rustc','wasm-opt','wasm-as'].includes(tool))
      throw Error('Unsupported compiler tool '+command);
    const module = await asset(tool,options);
    const output = executeSync(module,fs,[command,...args],{...settings,deterministic:tool==='wasm-opt'});
    if (output.stderr.trim()) logs.push(output.stderr.trim());
    return output;
  }
  const runModule = async (bytes,args,settings)=>executeSync(await WebAssembly.compile(bytes),fs,args,settings);
  return {fs,run,runModule,logs,getTool: name=>asset(name,options)};
}

// The command gets a new volume. It cannot see the compiler or build files.
export async function runWasi(wasm,{args=['app'],files={},...settings}={}) {
  return executeSync(await WebAssembly.compile(wasm),volume(files),args,settings);
}
