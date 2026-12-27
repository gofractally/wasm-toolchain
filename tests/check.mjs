// Run from an extracted pack, or pass the root of an extracted pack.
import {strict as assert} from 'node:assert';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const kit = process.argv[2] ? pathToFileURL(resolve(process.argv[2])+'/') : new URL('../',import.meta.url);
const {compile,optimize}=await import(new URL('src/index.mjs',kit));
const pins=JSON.parse(await readFile(new URL('inputs.json',kit)));
const reports=[];
for (const [path,pin] of Object.entries(pins)) {
  const b=await readFile(new URL('tools/'+path,kit));
  assert.equal(b.length,pin.bytes);
  assert.equal(createHash('sha256').update(b).digest('hex'),pin.sha256);
}
if (pins['wasm-opt.wasm']) {
  const sample=Uint8Array.from([0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,3,2,1,0,7,5,1,1,102,0,0,10,6,1,4,0,65,42,11]);
  const {wasm}=await optimize(sample);
  assert.equal((await WebAssembly.instantiate(wasm)).instance.exports.f(),42);
  assert.deepEqual(wasm,(await optimize(sample)).wasm);
  reports.push({tool:'optimizer',sha256:createHash('sha256').update(wasm).digest('hex')});
} else {
  const cpp=!!pins['clang.wasm'];
  for(const language of cpp?['c','cpp']:['rust']){
    const source=(await readFile(new URL('examples/gray.'+(cpp?'cpp':'rs'),kit),'utf8')).replace(/^extern "C" /,language==='c'?'':'extern "C" ');
    const {wasm}=await compile({language,source});
    const mod=await WebAssembly.compile(wasm);
    assert.deepEqual(WebAssembly.Module.imports(mod),[]);
    const {gray}=(await WebAssembly.instantiate(mod)).exports;
    for(let i=0;i<4096;i++){
      const r=(i>>8)*17,g=((i>>4)&15)*17,b=(i&15)*17;
      assert.equal(gray(r,g,b),(77*r+150*g+29*b+128)>>8);
    }
    assert.deepEqual(wasm,(await compile({language,source})).wasm);
    await assert.rejects(compile({language,source:'not valid source!'}),/failed|error/i);
    reports.push({language,cases:4096,sha256:createHash('sha256').update(wasm).digest('hex')});
  }
}
console.log(JSON.stringify(reports));
