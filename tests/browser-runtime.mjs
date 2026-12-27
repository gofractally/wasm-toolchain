import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {readZip,writeZip,buildProject,runWasi,createBuild} from '../browser/index.mjs';
import {nodeOptions} from './browser-node.mjs';

const sdk = writeZip({'inc/value.h':'#define RESULT 42\n'});
const pin = createHash('sha256').update(sdk).digest('hex');
const project = {language:'c',sdk:pin,sources:['main.c'],includeDirs:['sdk/inc'],optimize:'Oz'};
const files = {'main.c':'#include <stdio.h>\n#include "value.h"\nint main(){printf("%d\\n",RESULT);}'};
const options = {...nodeOptions,project,sdk};
assert.deepEqual(readZip(sdk)['inc/value.h'],new TextEncoder().encode('#define RESULT 42\n'));
await assert.rejects(buildProject(files,{...options,sdk:null}),/separate SDK/);
await assert.rejects(buildProject(files,{...options,sdk:sdk.slice(0,24)}),/checksum mismatch/);
await assert.rejects(buildProject({...files,'sdk/bad':'x'},options),/already contains/);
await assert.rejects(buildProject({'../unsafe':'x'},options),/Invalid project path/);
await assert.rejects(createBuild('cpp',{}, {loadPack:async()=>new Uint8Array([1])}),/Integrity check/);
const {wasm} = await buildProject(files,options);
assert.equal((await runWasi(wasm)).stdout,'42\n');
const fs = await createBuild('cpp',{},nodeOptions);
const once = await buildProject({'probe.c':`#include <stdio.h>
int main() {
  if(fopen("/sysroot/new","w"))return 2;
  if(fopen("/sysroot/include/wasm32-wasip1/stdio.h","w"))return 3;
  if(!remove("/sysroot/lib/wasm32-wasip1/libc.a"))return 4;
  char s[4];while(fgets(s,sizeof(s),stdin))fputs(s,stdout);return 0;
}`},nodeOptions);
const input='read in small pieces\n'.repeat(2000);
const read=await fs.runModule(once.wasm,['probe'],{stdin:input});
assert.equal(read.stdout,input);
assert.equal(fs.fs.get('/sysroot/new'),undefined);
console.log('SDK pinning, WASI isolation, input, optimizer and integrity tests passed');
