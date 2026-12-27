import {readZip,writeZip} from './archive.mjs';
import {projectPath} from './runtime.mjs';
const $ = id=>document.getElementById(id);
const embedded = !!$('worker-source');
const workerUrl = embedded ? URL.createObjectURL(new Blob([$('worker-source').textContent],
  {type:'text/javascript'})) : new URL('./worker.mjs',import.meta.url);
const decode = new TextDecoder('utf8',{fatal:true});
const projects = [];
let current, selected, binary, result, worker, sdk, tab='log';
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
  result=null;
  $('size').textContent='';
  $('run').disabled=$('download').disabled=true;
  $('download').textContent='Download';
  message('Ready');
}
function busy(active) {
  for(const id of ['project','open','folder','save','openSdk','clearSdk','add','remove','build'])
    $(id).disabled=active;
  $('run').disabled=active||!result?.canRun;
  $('download').disabled=active||!result;
  $('stop').hidden=!active;
  src.readOnly=active||binary;
}
function cancel() {
  if(!worker)return;
  worker.terminate();
  worker=null;
  busy(false);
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
  src.readOnly=!!worker||binary;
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
  if (!selected||binary||worker)return;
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
  if(!worker && (e.metaKey||e.ctrlKey) && e.key==='Enter') {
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
async function launch(data,complete) {
  const start=performance.now();
  const handle=new Worker(workerUrl,embedded?{}:{type:'module'});
  worker=handle;busy(true);
  function done(){
    handle.terminate();worker=null;busy(false);
  }
  handle.onerror=e=>{done();fail(Error(e.message||'Worker error'));};
  handle.onmessage=({data})=>{
    if(worker!==handle)return;
    try {
      if(data.request) {
        const pack=readPack(data.request);
        handle.postMessage({name:data.request,pack},[pack.buffer]);
      } else if(data.progress) {
        message(data.progress);log(data.progress);
      } else {
        if(data.error)throw Error(data.error);
        complete(data,((performance.now()-start)/1000).toFixed(2));
        done();
      }
    } catch(error) {done();fail(error);}
  };
  try {
    // File-backed Blob reads in a file: worker fail in offline WebKit.
    // Read the explicitly selected SDK in the page, transfer only its bytes.
    const transfer=[];
    if (data.options?.sdk) {
      const bytes=new Uint8Array(await data.options.sdk.arrayBuffer());
      if (worker!==handle) return;
      data.options.sdk=bytes;
      transfer.push(bytes.buffer);
    }
    handle.postMessage({...data,embedded},transfer);
  } catch(error) { if(worker===handle){done();fail(error);} }
}
$('build').onclick=()=>{
  invalidate();
  logs.log=logs.output='';
  log('Building '+current.name);
  message('Starting compiler');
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
  try {
    const examples=embedded?JSON.parse($('examples').textContent):await (await fetch('./examples.json')).json();
    add('C++ · Static library',examples.cpp);
    add('Rust · Cargo project',examples.rust);
    choose(0);
  } catch(error){fail(error);}finally{busy(false);}
}
start();
$('licenses').onclick=async()=>save('licenses.zip',embedded?readPack('licenses'):
  new Uint8Array(await (await fetch('./licenses.zip')).arrayBuffer()));
