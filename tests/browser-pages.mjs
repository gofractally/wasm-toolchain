import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {packs} from '../browser/pack-index.mjs';
import {zipSync} from '../browser/vendor/fflate/fflate.mjs';
import {latest,stage} from '../tools/browser-pages.mjs';

const release=(id,tag,asset,draft=false)=>({id,tag_name:tag,draft,published_at:'2026-12-0'+id+'T00:00:00Z',
  assets:[{state:'uploaded',name:asset}]});
const releases=[release(1,'old','browser-modules.zip'),release(4,'draft','browser-modules.zip',true),
  release(3,'native','native.zip'),release(2,'browser-test','browser-modules.zip')];
assert.equal(latest(releases).release.tag_name,'browser-test');
assert.throws(()=>latest([releases[1],releases[2]]),/No published browser release/);

const dir=mkdtempSync(join(tmpdir(),'wasm-pages-'));
try {
  // Keep the normal CI test independent of a real compiler download.
  const src=join(dir,'checkout');
  mkdirSync(join(src,'browser'),{recursive:true});
  mkdirSync(join(src,'src'));
  const sourceFiles=['LICENSE','src/fs.mjs','src/wasi.mjs','browser/worker.mjs','browser/app.mjs',
    'browser/runtime.mjs','browser/examples.json','browser/index.html'];
  const files={};
  for(const path of sourceFiles) {
    writeFileSync(join(src,path),readFileSync(new URL('../'+path,import.meta.url)));
    files['wasm-toolchain/'+path]=Buffer.from('stale release file');
  }
  const root='wasm-toolchain/browser/';
  const pins={};
  for(const tool of Object.keys(packs)) {
    const data=Buffer.from(tool);
    files[root+'packs/'+tool+'.bin']=data;
    pins[tool]={bytes:data.length,raw:data.length,sha256:createHash('sha256').update(data).digest('hex')};
  }
  const index=Buffer.from('export const packs = '+JSON.stringify(pins)+';');
  writeFileSync(join(src,'browser/pack-index.mjs'),index);
  files[root+'pack-index.mjs']=index;
  files[root+'licenses.zip']=Buffer.from('compiler notices');
  files[root+'obsolete.mjs']=Buffer.from('obsolete release code');
  const data={repo:'example/wasm-toolchain',tag:'browser-test',id:2,bytes:zipSync(files)};
  const site=join(dir,'site');
  const metadata=path=>JSON.parse(readFileSync(join(path,'release.json')));
  stage(data,site,src);
  const info=metadata(site);
  assert.equal(info.tag,data.tag);
  assert.equal(info.directory,'release-2-'+info.uiSha256.slice(0,16));
  const html=readFileSync(join(site,'index.html'),'utf8');
  assert(html.includes('<base href="./'+info.directory+'/browser/">'));
  assert(html.includes('href="'+info.release+'">Packs '+data.tag+'</a>'));
  const base=join(site,info.directory);
  for(const path of sourceFiles)
    assert.deepEqual(readFileSync(join(base,path)),readFileSync(join(src,path)));
  assert(!existsSync(join(base,'browser/obsolete.mjs')));
  assert.equal(readFileSync(join(base,'browser/licenses.zip'),'utf8'),'compiler notices');
  assert.equal(readFileSync(join(base,'browser/packs/clang.bin'),'utf8'),'clang');

  writeFileSync(join(src,'browser/worker.mjs'),'// updated worker');
  const revised=join(dir,'revised');
  stage(data,revised,src);
  assert.notEqual(metadata(revised).directory,info.directory);
  const bad=join(dir,'bad');
  assert.throws(()=>stage({...data,tag:'../../escape'},bad,src),/Invalid repo/);
  const corrupt=zipSync({...files,[root+'packs/clang.bin']:Buffer.from('wrong')});
  assert.throws(()=>stage({...data,bytes:corrupt},bad,src),/integrity check: clang/);
  writeFileSync(join(src,'browser/pack-index.mjs'),index.toString().replace(pins.clang.sha256,'0'.repeat(64)));
  assert.throws(()=>stage(data,bad,src),/disagrees with checked-out compiler pins/);
  assert(!existsSync(bad));

  if(process.argv[2]) {
    const preview=join(dir,'preview');
    stage({...data,bytes:readFileSync(process.argv[2])},preview);
    const deployed=join(preview,metadata(preview).directory);
    for(const path of [...sourceFiles,'browser/vendor/fflate/fflate.mjs','browser/examples/rust/Cargo.toml'])
      assert.deepEqual(readFileSync(join(deployed,path)),readFileSync(new URL('../'+path,import.meta.url)));
  }
} finally {rmSync(dir,{recursive:true,force:true});}
console.log('Browser release selection and staging passed');
