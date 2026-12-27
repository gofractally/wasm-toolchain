// Combine the checked-out editor with the newest published compiler packs.
// Download through the API at deploy time. Release-asset redirects do not
// grant cross-origin reads to a GitHub Pages worker.
import {execFileSync} from 'node:child_process';
import {closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {unzipSync} from '../browser/vendor/fflate/fflate.mjs';

const assetName = 'browser-modules.zip';
const checkout = fileURLToPath(new URL('../',import.meta.url));
const tools = ['clang','rustc','llvm-ar','wasm-ld','wasm-opt','wasm-as','cpp-sysroot','rust-sysroot'];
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

function editorSources(dir) {
  const paths=['LICENSE','src/fs.mjs','src/wasi.mjs'];
  function collect(folder) {
    for(const entry of readdirSync(join(dir,folder),{withFileTypes:true})) {
      if(!/^[\w-][\w.+-]*$/.test(entry.name)) continue;
      const path=folder+'/'+entry.name;
      if(entry.isDirectory() && (folder!=='browser' || ['examples','vendor'].includes(entry.name)))
        collect(path);
      if(entry.isFile() && /^(LICENSE|.*\.(m?js|html|css|json|md|toml|rs|c|cpp|h))$/.test(entry.name))
        paths.push(path);
    }
  }
  collect('browser');
  const files=Object.fromEntries(paths.sort().map(path=>[path,readFileSync(join(dir,path))]));
  for(const path of ['browser/index.html','browser/app.mjs','browser/worker.mjs',
      'browser/runtime.mjs','browser/pack-index.mjs','browser/examples.json']) {
    if(!files[path]?.length) throw Error('Missing editor input '+path);
  }
  return files;
}

// Parse both inventories as data. Never import code from a release archive.
function inventory(data) {
  const match=new TextDecoder().decode(data).match(/export const packs = (\{[\s\S]*\});\s*$/);
  if (!match) throw Error('Malformed pack index');
  return JSON.parse(match[1]);
}

function compilerFiles(bytes,pins) {
  const root='wasm-toolchain/';
  const index='browser/pack-index.mjs';
  const paths=['browser/licenses.zip',...tools.map(tool=>'browser/packs/'+tool+'.bin')];
  const accepted=new Set([index,...paths].map(path=>root+path));
  const zip=unzipSync(bytes,{filter:({name})=>accepted.has(name)});
  for(const name of accepted) {
    if(!zip[name]?.length) throw Error('Missing release input '+name);
  }
  if(!isDeepStrictEqual(inventory(zip[root+index]),pins))
    throw Error('Release pack index disagrees with checked-out compiler pins');
  for (const tool of tools) {
    const data=zip[root+'browser/packs/'+tool+'.bin'];
    if(data.length!==pins[tool]?.bytes || hash(data)!==pins[tool].sha256)
      throw Error('Release input failed integrity check: '+tool);
  }
  return Object.fromEntries(paths.map(path=>[path,zip[root+path]]));
}

export function stage({bytes,repo,tag,id},out,dir=checkout) {
  if(!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/.test(tag) ||
      !Number.isSafeInteger(id)) throw Error('Invalid repository, release tag or ID');
  const editor=editorSources(dir);
  const packs=compilerFiles(bytes,inventory(editor['browser/pack-index.mjs']));
  const uiSha256=hash(JSON.stringify(Object.entries(editor).map(([path,content])=>[path,hash(content)])));
  const base='release-'+id+'-'+uiSha256.slice(0,16);
  const url='https://github.com/'+repo+'/releases/tag/'+tag;
  const html=editor['browser/index.html'].toString('utf8')
    .replace('<head>','<head>\n<base href="./'+base+'/browser/">')
    .replace('<span class="wide">⌘ / Ctrl + Enter to build</span>',
      '<a class="wide" style="color:var(--accent)" target="_blank" rel="noopener noreferrer" href="'+url+'">Packs '+tag+'</a>');
  if (!html.includes('<base href=') || !html.includes('href="'+url+'"')) throw Error('Missing demo base URL or pack release link');
  const site=resolve(out);
  mkdirSync(site);
  for(const [rel,content] of Object.entries({...editor,...packs})) {
    const dest=join(site,base,rel);
    mkdirSync(dirname(dest),{recursive:true});
    writeFileSync(dest,content,{flag:'wx'});
  }
  writeFileSync(join(site,'index.html'),html);
  const info={tag,id,release:url,asset:assetName,sha256:hash(bytes),uiSha256,directory:base};
  writeFileSync(join(site,'release.json'),JSON.stringify(info,null,2)+'\n');
  console.log(info);
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [out,local]=process.argv.slice(2);
  if (!out) throw Error('Usage: node tools/browser-pages.mjs NEW_OUTPUT [LOCAL_BROWSER_ZIP]');
  const repo=process.env.GITHUB_REPOSITORY || 'gofractally/wasm-toolchain';
  stage(local ? {bytes:readFileSync(local),repo,tag:'preview',id:0} : download(repo),out);
}
