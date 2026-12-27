// Build the GitHub Pages artifact from the newest published browser release.
// Download through the API at deploy time. Release-asset redirects do not
// grant cross-origin reads to a GitHub Pages worker.
import {execFileSync} from 'node:child_process';
import {closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {unzipSync} from '../browser/vendor/fflate/fflate.mjs';

const assetName = 'browser-modules.zip';
const hash = data => createHash('sha256').update(data).digest('hex');
export function latest(releases) {
  const release = releases.filter(r=>!r.draft && r.published_at &&
      r.assets.some(a=>a.name===assetName && a.state==='uploaded'))
    .sort((a,b)=>Date.parse(b.published_at)-Date.parse(a.published_at)||b.id-a.id)[0];
  if (!release) throw Error('No published browser release with '+assetName);
  return {release,asset:release.assets.find(a=>a.name===assetName)};
}

function download(repo) {
  const path='repos/'+repo+'/releases';
  const pages=JSON.parse(execFileSync('gh',['api',path+'?per_page=100','--paginate','--slurp'],
    {encoding:'utf8',maxBuffer:32*1024*1024}));
  const {release,asset}=latest(pages.flat());
  if (!Number.isSafeInteger(asset.id) || !Number.isSafeInteger(release.id) ||
      !/^sha256:[0-9a-f]{64}$/.test(asset.digest)) throw Error('Invalid release identity or missing SHA-256');
  const scratch=mkdtempSync(join(tmpdir(),'wasm-browser-'));
  try {
    const file=join(scratch,assetName);
    const fd=openSync(file,'wx');
    try {
      execFileSync('gh',['api',path+'/assets/'+asset.id,'-H','Accept: application/octet-stream'],
        {stdio:['ignore',fd,'inherit']});
    } finally {closeSync(fd);}
    const bytes=readFileSync(file);
    if (bytes.length!==asset.size || 'sha256:'+hash(bytes)!==asset.digest)
      throw Error('GitHub release digest mismatch');
    return {bytes,repo,tag:release.tag_name,id:release.id};
  } finally {rmSync(scratch,{recursive:true,force:true});}
}

export function stage({bytes,repo,tag,id},out) {
  if(!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/.test(tag) ||
      !Number.isSafeInteger(id)) throw Error('Invalid repository, release tag or ID');
  const root='wasm-toolchain/';
  const files=unzipSync(bytes);
  const get=path=>{
    const data=files[root+path];
    if (!data?.length) throw Error('Missing release input '+path);
    return data;
  };
  const text=path=>new TextDecoder().decode(get(path));
  const match=text('browser/pack-index.mjs').match(/export const packs = (\{[\s\S]*\});\s*$/);
  if (!match) throw Error('Malformed pack index');
  const pins=JSON.parse(match[1]);
  for (const tool of ['clang','rustc','llvm-ar','wasm-ld','wasm-opt','wasm-as','cpp-sysroot','rust-sysroot']) {
    const data=get('browser/packs/'+tool+'.bin');
    if(data.length!==pins[tool]?.bytes || hash(data)!==pins[tool].sha256)
      throw Error('Release input failed integrity check: '+tool);
  }
  for (const path of ['src/fs.mjs','src/wasi.mjs','browser/worker.mjs','browser/app.mjs',
      'browser/examples.json','browser/licenses.zip']) get(path);
  const site=resolve(out);
  mkdirSync(site);
  const base='release-'+id;
  for(const [name,content] of Object.entries(files)) {
    if (!name.startsWith(root)) throw Error('Unexpected release path');
    const rel=name.slice(root.length);
    if(!/^[a-zA-Z0-9_./+-]+$/.test(rel) || rel.split('/').some(s=>!s||s==='.'||s==='..'))
      throw Error('Invalid release path '+rel);
    if(!rel.startsWith('browser/') && !rel.startsWith('src/') && rel!=='LICENSE') continue;
    const dest=join(site,base,rel);
    mkdirSync(dirname(dest),{recursive:true});
    writeFileSync(dest,content,{flag:'wx'});
  }
  const url='https://github.com/'+repo+'/releases/tag/'+tag;
  const html=text('browser/index.html')
    .replace('<head>','<head>\n<base href="./'+base+'/browser/">')
    .replace('<span class="wide">⌘ / Ctrl + Enter to build</span>',
      '<a style="color:var(--accent)" target="_blank" rel="noopener noreferrer" href="'+url+'">'+tag+'</a>');
  if (!html.includes('<base href=')) throw Error('Missing demo base URL');
  writeFileSync(join(site,'index.html'),html);
  const info={tag,id,release:url,asset:assetName,sha256:hash(bytes)};
  writeFileSync(join(site,'release.json'),JSON.stringify(info,null,2)+'\n');
  console.log(info);
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [out,local]=process.argv.slice(2);
  if (!out) throw Error('Usage: node tools/browser-pages.mjs NEW_OUTPUT [LOCAL_BROWSER_ZIP]');
  const repo=process.env.GITHUB_REPOSITORY || 'gofractally/wasm-toolchain';
  stage(local ? {bytes:readFileSync(local),repo,tag:'preview',id:0} : download(repo),out);
}
