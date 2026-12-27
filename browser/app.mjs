import {readZip,writeZip} from './archive.mjs';
import {projectPath,fetchPack} from './runtime.mjs';
const $ = id=>document.getElementById(id);
const embedded = !!$('worker-source');
const workerUrl = embedded ? URL.createObjectURL(new Blob([$('worker-source').textContent],
  {type:'text/javascript'})) : new URL('./worker.mjs',import.meta.url);
const decode = new TextDecoder('utf8',{fatal:true});
const projects = [];
let current, selected, binary, result, job, sdk, tab='log';
const logs = {log:'',output:''};
const src=$('source');

function message(text,error=false) {
  $('status').className=error?'bad':'';
  $('status').textContent=text;
}
function show(which) {
  tab=which;
  for(const name of ['log','output']) $(name).setAttribute('aria-pressed',String(name===tab));
  $('console').textContent=logs[tab];
  $('console').scrollTop=$('console').scrollHeight;
}
function log(s) {logs.log+=s+'\n';show('log');}
function fail(error) {message('Error',true);log(error.message || String(error));}
function invalidate() {
  $('activity').hidden=true;
  $('retry').hidden=true;
  result=null;
  $('size').textContent='';
  $('run').disabled=$('download').disabled=true;
  $('download').textContent='Download';
  message('Ready');
}
const packLabels={
  'cpp-sysroot':'C++ standard library','rust-sysroot':'Rust standard library',
  clang:'Clang compiler',rustc:'Rust compiler','llvm-ar':'LLVM archiver',
  'wasm-ld':'WebAssembly linker','wasm-opt':'WebAssembly optimizer','wasm-as':'WebAssembly assembler',
};
const mib=n=>(n/1048576).toFixed(1);
function busy(active) {
  // Keep the project picker usable while a worker is running. Imports and
  // initial setup have no worker and must finish before editing the project.
  $('project').disabled=active&&!job;
  for(const id of ['open','folder','save','openSdk','clearSdk','add','remove','build'])
    $(id).disabled=active;
  $('run').disabled=active||!result?.canRun;
  $('download').disabled=active||!result;
  $('stop').hidden=!job;
  $('build').hidden=!!job;
  src.readOnly=active||binary;
}
function activity(title) {
  $('activity').hidden=false;
  $('retry').hidden=true;
  $('progress').hidden=false;
  $('progress').removeAttribute('value');
  $('phase').textContent=$('phase').title=title;
  $('phase').className='';
  $('detail').textContent='';
  message(title);
}
function retry(message,action,label='Retry build') {
  fail(Error(message));
  $('activity').hidden=false;
  $('phase').textContent=$('phase').title=message;
  $('phase').className='bad';
  $('detail').textContent='';
  $('progress').hidden=true;
  $('retry').textContent=label;
  $('retry').onclick=action;
  $('retry').hidden=false;
}
function renderProgress() {
  const now=performance.now();
  const elapsed=Math.floor((now-job.started)/1000);
  const clock=Math.floor(elapsed/60)+':'+String(elapsed%60).padStart(2,'0');
  const transfer=job.transfer;
  if (!transfer) {
    $('detail').textContent=clock;
    return;
  }
  const {loaded,total,lastByte}=transfer;
  const percent=Math.floor(100*loaded/total);
  $('progress').max=total;
  $('progress').value=loaded;
  const waiting=now-lastByte>5000?'Waiting for data · ':'';
  $('detail').textContent=waiting+mib(loaded)+' / '+mib(total)+' MiB · '+percent+'% · '+clock;
}
function finish(task) {
  if (task!==job) return;
  job=null;
  clearInterval(task.timer);
  task.controller.abort();
  task.handle.terminate();
  $('activity').hidden=true;
  busy(false);
}
function cancel() {
  if(!job)return;
  finish(job);
  message('Stopped');
  log('Stopped by user.');
}

function lineNumbers() {
  const n=src.value.split('\n').length;
  $('lines').textContent=Array.from({length:n},(_,i)=>i+1).join('\n');
  $('lines').scrollTop=src.scrollTop;
}
function position() {
  const prefix=src.value.slice(0,src.selectionStart);
  $('position').textContent=binary?'Read only':'Ln '+prefix.split('\n').length+'    Col '+(prefix.length-prefix.lastIndexOf('\n'));
}
function loadFile(name) {
  selected=name;
  const data=current.files[name];
  $('path').textContent=name||'';
  binary=!name;
  try {
    if(data?.length>2*1024*1024)throw Error('Large file');
    const text=typeof data==='string'?data:decode.decode(data);
    if(text.includes('\0'))throw Error('Binary file');
    src.value=text;
  } catch {
    binary=true;
    src.value='Binary or large file · '+data.length.toLocaleString()+' bytes';
  }
  src.readOnly=!!job||binary;
  src.scrollTop=src.scrollLeft=0;
  lineNumbers();
  position();
  for(const row of $('files').children) row.setAttribute('aria-current',String(row.title===name));
}
function fileList() {
  const names=Object.keys(current.files).sort((a,b)=>Number(a.startsWith('vendor/'))-Number(b.startsWith('vendor/'))||a.localeCompare(b));
  $('count').textContent=names.length;
  $('search').hidden=names.length<15;
  const q=$('search').value.toLowerCase();
  const items=document.createDocumentFragment();
  for(const name of names.filter(p=>p.toLowerCase().includes(q)).slice(0,600)) {
    const row=document.createElement('button');
    row.textContent=row.title=name;
    row.setAttribute('aria-current',String(selected===name));
    row.onclick=()=>loadFile(name);
    items.append(row);
  }
  $('files').replaceChildren(items);
}
function choose(index) {
  cancel();
  current=projects[index];
  $('project').value=String(index);
  const names=Object.keys(current.files);
  $('search').value='';
  fileList();
  loadFile(names.find(p=>['main.cpp','src/main.rs','main.c','main.rs'].includes(p))??
    names.find(p=>!p.startsWith('vendor/')&&/\.(cpp|cc|rs|c)$/.test(p))??names[0]);
  invalidate();
  logs.output='';
  logs.log='Ready to build '+current.name+'.\n';
  show('log');
}
function add(name,files) {
  const names=Object.keys(files);
  if(!names.length)throw Error('No source files found');
  for(const key of names)projectPath(key);
  const index=projects.push({name,files:Object.assign(Object.create(null),files)})-1;
  $('project').add(new Option(name,index));
  return index;
}
function edited() {
  if (!selected||binary||job)return;
  current.files[selected]=src.value;
  invalidate();lineNumbers();position();
}
src.oninput=edited;
src.onscroll=()=>$('lines').scrollTop=src.scrollTop;
src.onkeydown=e=>{
  if(e.key==='Tab'&&!src.readOnly) {
    e.preventDefault();
    src.setRangeText('    ',src.selectionStart,src.selectionEnd,'end');
    edited();
  }
};
document.addEventListener('selectionchange',position);
document.onkeydown=e=>{
  if(job && e.key==='Escape' && !$('help').open) {
    e.preventDefault();cancel();return;
  }
  if(!job && (e.metaKey||e.ctrlKey) && e.key==='Enter') {
    e.preventDefault();$('build').click();
  }
};
$('add').onclick=()=>{
  const name=prompt('Project-relative file name');
  if(!name)return;
  try {
    projectPath(name);
    if(Object.hasOwn(current.files,name))throw Error('File already exists');
    current.files[name]='';$('search').value='';
    fileList();loadFile(name);invalidate();src.focus();
  } catch(e){fail(e);}
};
$('remove').onclick=()=>{
  const names=Object.keys(current.files);
  if(names.length<=1 || !confirm('Remove '+selected+' from this project?'))return;
  delete current.files[selected];
  $('search').value='';fileList();loadFile(names.find(p=>p!==selected));invalidate();
};
$('search').oninput=fileList;
$('project').onchange=()=>choose(+$('project').value);
$('guide').onclick=()=>$('help').showModal();
$('closeHelp').onclick=()=>$('help').close();
$('output').onclick=()=>show('output');
$('log').onclick=()=>show('log');
$('open').onclick=()=>$('archive').click();
$('folder').onclick=()=>$('directory').click();
$('openSdk').onclick=()=>$('sdkFile').click();
$('clearSdk').onclick=()=>attach(null);
function attach(file) {
  sdk=file;
  $('openSdk').textContent=sdk?.name||'Attach SDK';
  $('openSdk').title=sdk?.name||'Choose a separate SDK ZIP';
  $('clearSdk').hidden=!sdk;
  invalidate();
}
$('sdkFile').onchange=e=>{if(e.target.files[0])attach(e.target.files[0]);e.target.value='';};
$('archive').onchange=async e=>{
  const file=e.target.files[0];
  if(!file)return;
  e.target.value='';
  busy(true);
  try {
    const files=readZip(new Uint8Array(await file.arrayBuffer()));
    const prefix=Object.keys(files)[0].split('/')[0]+'/';
    const flat=Object.keys(files).every(p=>p.startsWith(prefix)) && (files[prefix+'Cargo.toml']||files[prefix+'project.json']);
    choose(add(file.name,flat?Object.fromEntries(Object.entries(files).map(([k,v])=>[k.slice(prefix.length),v])):files));
  }catch(error){fail(error);}finally{busy(false);}
};
$('directory').onchange=async e=>{
  const entries=Array.from(e.target.files);
  if(!entries.length)return;
  e.target.value='';
  const files=Object.create(null);
  let bytes=0;
  busy(true);
  try {
    for(const file of entries) {
      const path=file.webkitRelativePath.split('/').slice(1).join('/');
      if(/(^|\/)(\.git|target|node_modules|\.DS_Store)(\/|$)/.test(path))continue;
      if((bytes+=file.size)>512*1024*1024)throw Error('Project exceeds 512 MiB');
      files[path]=new Uint8Array(await file.arrayBuffer());
    }
    choose(add(entries[0].webkitRelativePath.split('/')[0],files));
  }catch(error){fail(error);}finally{busy(false);}
};
function save(name,bytes) {
  const link=document.createElement('a');
  link.download=name;
  link.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}
$('save').onclick=()=>{try{save('project.zip',writeZip(current.files));}catch(e){fail(e);}};
$('download').onclick=()=>save(result.wasm?'app.wasm':'libapp.rlib',result.wasm??result.rlib);
$('stop').onclick=cancel;

function readPack(name) {
  const value=$('pack-'+name).textContent;
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(value);
  const data=atob(value), bytes=new Uint8Array(data.length);
  for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);
  return bytes;
}
async function sendPack(task,name) {
  const label=packLabels[name]||name;
  let pack;
  if (embedded) {
    activity('Reading '+label);
    pack=readPack(name);
  } else {
    activity('Downloading '+label);
    pack=await fetchPack(name,{
      signal:task.controller.signal,
      onBytes(loaded,total) {
        if (job!==task) return;
        task.transfer={loaded,total,lastByte:performance.now()};
        if (!loaded || loaded===total) renderProgress();
      },
    });
  }
  if(job!==task)return;
  task.transfer=null;
  activity('Verifying and preparing '+label);
  task.handle.postMessage({name,pack},[pack.buffer]);
}
async function launch(data,complete) {
  const running=data.operation==='run';
  let handle;
  try {
    handle=new Worker(workerUrl,embedded?{}:{type:'module'});
  } catch(error) {
    fail(error);return;
  }
  const task={handle,controller:new AbortController(),started:performance.now()};
  job=task;
  $('stop').textContent=running?'Stop':'Cancel build';
  busy(true);
  activity(running?'Running':data.options?.sdk?'Reading SDK':'Starting compiler');
  renderProgress();
  task.timer=setInterval(renderProgress,150);
  function failed(error,canRetry=false) {
    if(job!==task)return;
    finish(task);
    if(canRetry)retry(error.message,()=>$('build').click());
    else fail(error);
  }
  handle.onerror=e=>failed(Error(e.message||'Worker error'));
  handle.onmessageerror=()=>failed(Error('Could not read the worker response'));
  handle.onmessage=({data})=>{
    if(job!==task)return;
    try {
      if(data.request) {
        sendPack(task,data.request).catch(error=>failed(error,!embedded));
      } else if(data.prepared) {
        activity(task.stage || 'Preparing build');
      } else if(data.progress) {
        if (!data.progress.startsWith('Loading ')) task.stage=data.progress;
        activity(data.progress);log(data.progress);
      } else {
        if(data.error) {
          failed(Error(data.error),!embedded && /^Integrity check failed for /.test(data.error));
          return;
        }
        complete(data,((performance.now()-task.started)/1000).toFixed(2));
        finish(task);
      }
    } catch(error) {failed(error);}
  };
  try {
    // File-backed Blob reads in a file: worker fail in offline WebKit.
    const transfer=[];
    if (data.options?.sdk) {
      const bytes=new Uint8Array(await data.options.sdk.arrayBuffer());
      if (job!==task) return;
      data.options.sdk=bytes;
      transfer.push(bytes.buffer);
    }
    handle.postMessage({...data,providePacks:!running},transfer);
  } catch(error) {failed(error);}
}
$('build').onclick=()=>{
  invalidate();
  logs.log=logs.output='';
  log('Building '+current.name);
  launch({files:current.files,options:{sdk}},(data,elapsed)=>{
    result=data;
    if(data.diagnostics?.length)log(data.diagnostics.join('\n'));
    const size=(data.wasm??data.rlib).length.toLocaleString('en-US')+' bytes';
    const file=data.wasm?'app.wasm':'libapp.rlib';
    result.canRun=false;
    if(data.wasm) {
      const module=new WebAssembly.Module(data.wasm);
      result.canRun=WebAssembly.Module.exports(module).some(e=>e.name==='_start') &&
        WebAssembly.Module.imports(module).every(e=>e.module==='wasi_snapshot_preview1');
    }
    $('size').textContent=file+' · '+size;
    $('download').textContent='Download '+file;
    log('Built '+file+' · '+size+' · '+elapsed+' s');
    log(result.canRun?'Select Run to execute this command.':'Download this library or module for its own host.');
    message('Build complete');
  });
};
$('run').onclick=()=>{
  logs.output='';
  show('output');message('Running');
  const input=$('stdin').value;
  launch({operation:'run',wasm:result.wasm,settings:{stdin:input?input+'\n':''}},({output},elapsed)=>{
    logs.output=output.stdout+output.stderr || '(no output)';
    show('output');message('Exited successfully · '+elapsed+' s');
  });
};

async function start() {
  busy(true);
  activity('Opening examples');
  try {
    let examples;
    if(embedded) examples=JSON.parse($('examples').textContent);
    else {
      const response=await fetch('./examples.json',{signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw Error('HTTP '+response.status);
      examples=await response.json();
    }
    add('C++ · Static library',examples.cpp);
    add('Rust · Cargo project',examples.rust);
    choose(0);
    busy(false);
  } catch(error) {
    retry('Could not load examples. '+error.message,start,'Retry');
  }
}
start();
$('licenses').onclick=async()=>save('licenses.zip',embedded?readPack('licenses'):
  new Uint8Array(await (await fetch('./licenses.zip')).arrayBuffer()));
