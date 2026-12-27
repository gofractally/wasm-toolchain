// Run from the repository with PLAYWRIGHT_CORE (or playwright-core on
// NODE_PATH), an installed browser, and the staged tools as argv[2].
const {chromium,webkit}=require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const {readFile,stat}=require('node:fs/promises');
const {createReadStream}=require('node:fs');
const {createServer}=require('node:http');
const {join,resolve}=require('node:path');
const {strict:assert}=require('node:assert');
const {createHash}=require('node:crypto');

async function check(dir,packs) {
  const server=createServer(async(req,res)=>{
    try {
      if(req.url==='/project/'){
        res.writeHead(200,{'Content-Type':'text/html'});
        return res.end('<title>Worker test</title>');
      }
      const match=/^\/project\/tools\/([a-z0-9_./-]+)$/i.exec(req.url);
      if(!match || match[1].includes('..')) throw Error('Missing');
      const path=join(dir,match[1]);
      const info=await stat(path);
      if(!info.isFile()) throw Error('Missing');
      res.writeHead(200,{'Content-Type':path.endsWith('.mjs')?'text/javascript':'application/octet-stream',
        'Content-Length':info.size});
      createReadStream(path).pipe(res);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port+'/project/';
  let browser;
  try {
    const engine=process.env.BROWSER==='webkit'?webkit:chromium;
    browser=await engine.launch({headless:true, executablePath:engine===chromium?process.env.CHROME:process.env.WEBKIT});
    const page=await browser.newPage();
    await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    await page.goto(origin);
    for(const kind of packs) {
      assert(['cpp','rust','optimizer'].includes(kind));
      const {pathToFileURL}=require('node:url');
      const {compile,optimize}=await import(pathToFileURL(join(dir,kind,'src/index.mjs')).href);
      const request=kind==='optimizer'?{operation:'optimize',wasm:Uint8Array.from(
        [0,97,115,109,1,0,0,0,1,5,1,96,0,1,127,3,2,1,0,7,5,1,1,102,0,0,10,6,1,4,0,65,42,11]
      )}:{language:kind,source:await readFile(join(__dirname,'../examples/gray.'+(kind==='cpp'?'cpp':'rs')),'utf8')};
      const expected=kind==='optimizer'?await optimize(request.wasm):await compile(request);
      const browserHash=await page.evaluate(async({kind,request})=>{
        const data=await new Promise((resolve,reject)=>{
          const worker=new Worker('tools/'+kind+'/src/worker.mjs',{type:'module'});
          const timer=setTimeout(()=>{worker.terminate();reject(Error('worker timeout'))},90000);
          worker.onmessage=({data})=>{clearTimeout(timer);data.error?reject(Error(data.error)):resolve(data)};
          worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message))};
          if(request.wasm)request.wasm=Uint8Array.from(request.wasm);
          worker.postMessage(request);
        });
        const {exports}= (await WebAssembly.instantiate(data.wasm)).instance;
        if(kind==='optimizer'){
          if(exports.f()!==42)throw Error('optimization failed');
        } else for(let i=0;i<4096;i++){
          const r=(i>>8)*17,g=((i>>4)&15)*17,b=(i&15)*17;
          if(exports.gray(r,g,b)!==((77*r+150*g+29*b+128)>>8))throw Error('wrong result');
        }
        return [...new Uint8Array(await crypto.subtle.digest('SHA-256',data.wasm))]
            .map(n=>n.toString(16).padStart(2,'0')).join('');
      },{kind,request:{...request, ...(request.wasm?{wasm:Array.from(request.wasm)}:{})}});
      assert.equal(browserHash,createHash('sha256').update(expected.wasm).digest('hex'));
      console.log(engine.name(),browser.version(),kind,browserHash);
    }
  } finally {
    if(browser) await browser.close();
    server.close();
  }
}
const [root,...packs]=process.argv.slice(2);
if(!root||!packs.length)throw Error('node qa/browser.cjs TOOLS_DIR cpp rust optimizer');
check(resolve(root),packs).catch(e=>{console.error(e);process.exitCode=1;});
