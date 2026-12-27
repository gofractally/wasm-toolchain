import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {latest,stage} from '../tools/browser-pages.mjs';

const release=(id,tag,asset,draft=false)=>({id,tag_name:tag,draft,published_at:'2026-12-0'+id+'T00:00:00Z',
  assets:[{state:'uploaded',name:asset}]});
const releases=[release(1,'old','browser-modules.zip'),release(4,'draft','browser-modules.zip',true),
  release(3,'native','native.zip'),release(2,'browser-test','browser-modules.zip')];
assert.equal(latest(releases).release.tag_name,'browser-test');
assert.throws(()=>latest([releases[1],releases[2]]),/No published browser release/);
if(process.argv[2]) {
  const dir=mkdtempSync(join(tmpdir(),'wasm-pages-'));
  try {
    const data={repo:'example/wasm-toolchain',tag:'browser-test',id:2,bytes:readFileSync(process.argv[2])};
    const site=join(dir,'_site');
    stage(data,site);
    assert.match(readFileSync(join(site,'index.html'),'utf8'),/base href="\.\/release-2\/browser\/"/);
    assert(existsSync(join(site,'release-2/browser/packs/clang.bin')));
    assert.equal(JSON.parse(readFileSync(join(site,'release.json'))).tag,data.tag);
    assert.throws(()=>stage({...data,tag:'../../escape'},join(dir,'oops')),/Invalid repo/);
  } finally {rmSync(dir,{recursive:true,force:true});}
}
console.log('Browser release selection and staging passed');
