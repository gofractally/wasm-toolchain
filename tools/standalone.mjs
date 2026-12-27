// Node and esbuild are maintainer tools only. The resulting file opens
// directly from disk, including both the worker and all compiler inputs.
import {build} from 'esbuild';
import {writeFileSync,readFileSync,readdirSync,statSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeZip} from '../browser/archive.mjs';
import {packs} from '../browser/pack-index.mjs';
const repo = fileURLToPath(new URL('../',import.meta.url));
const base = join(repo,'browser');
if(process.argv.length!==4) throw Error('Usage: node tools/standalone.mjs EXTRACTED_KIT OUTPUT.html');
const kit=resolve(process.argv[2]);
const output=resolve(process.argv[3]);
const files = (root,raw=false) => Object.fromEntries(readdirSync(root,{recursive:true}).sort()
  .filter(p=>statSync(join(root,p)).isFile()&&!p.endsWith('.DS_Store'))
  .map(p=>[p,readFileSync(join(root,p),raw?undefined:'utf8')]));
const examples = {cpp:files(join(base,'examples/cpp')),rust:files(join(base,'examples/rust'))};
delete examples.rust['project.json']; // Exercise Cargo.toml and path resolution.
writeFileSync(join(base,'examples.json'),JSON.stringify(examples,null,2)+'\n');
const notices = {'LICENSE':readFileSync(join(repo,'LICENSE'))};
for(const p of ['cpp','rust','binutils','optimizer']){
  const dir=join(kit,'compilers',p);
  for(const [key,value] of Object.entries(files(join(dir,'licenses'),true)))notices[p+'/licenses/'+key]=value;
  notices[p+'/NOTICE.md']=readFileSync(join(dir,'NOTICE.md'));
}
for(const p of ['smol-toml','fflate'])notices[p+'/LICENSE']=readFileSync(join(base,'vendor',p,'LICENSE'));
const licenseZip=writeZip(notices);
writeFileSync(join(base,'licenses.zip'),licenseZip);
async function bundle(name){
  const result=await build({entryPoints:[join(base,name+'.mjs')],bundle:true,platform:'browser',format:'iife',
    target:'es2022',write:false,minify:true,legalComments:'inline',define:{'import.meta.url':'"file:///unused"'}});
  return result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script');
}
const block=(name,text)=>'<script id="'+name+'" type="application/octet-stream">'+text+'</script>\n';
const embedded=[
  block('examples',JSON.stringify(examples).replaceAll('<','\\u003c')),
  block('worker-source',await bundle('worker')),
  block('pack-licenses',Buffer.from(licenseZip).toString('base64')),
];
for(const name of Object.keys(packs)){
  const data=readFileSync(join(base,'packs',name+'.bin'));
  embedded.push(block('pack-'+name,data.toString('base64')));
}
const app=await bundle('app');
const page=readFileSync(join(base,'index.html'),'utf8')
  .replace('<head>',`<head>\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; worker-src blob:; img-src data:">`)
  .replace('<!-- EMBED -->',()=>embedded.join(''))
  .replace('<script type="module" src="./app.mjs"></script>',()=>'<script>'+app+'</script>');
writeFileSync(output,page);
console.log('Wrote',statSync(output).size,'bytes to',output);
