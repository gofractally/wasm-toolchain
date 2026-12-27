// Usage: node tests/browser-download.mjs [chromium|firefox|webkit]
// Real editor and workers, with slow HTTP responses in place of compiler packs.
import {strict as assert} from 'node:assert';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {packs} from '../browser/pack-index.mjs';

const pw=await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const engine=process.argv[2] || 'chromium';
const browser=await pw[engine].launch({headless:true});
const requests=[], chunk=Buffer.alloc(128*1024);
let failNext=false, active;
const server=createServer(async (req,res)=>{
  const {pathname}=new URL(req.url,'http://localhost');
  res.setHeader('Cache-Control','no-store');
  const name=pathname.match(/^\/browser\/packs\/(cpp-sysroot|rust-sysroot)\.bin$/)?.[1];
  if(name) {
    requests.push(name);
    if(failNext) {
      failNext=false;
      res.writeHead(503).end();
      return;
    }
    active=res;
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':packs[name].bytes});
    const timer=setInterval(()=>res.write(chunk),150);
    res.on('close',()=>clearInterval(timer));
    return;
  }
  const type={html:'text/html',mjs:'text/javascript',js:'text/javascript',json:'application/json'}[pathname.split('.').pop()];
  try {
    if(!type || !/^\/(browser|src)\//.test(pathname)) throw Error();
    const bytes=await readFile(new URL('..'+pathname,import.meta.url));
    res.writeHead(200,{'Content-Type':type}).end(bytes);
  } catch {res.writeHead(404).end();}
});

try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const page=await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/browser/index.html');
  await page.waitForFunction(()=>document.querySelector('#project').length===2);
  assert.deepEqual(requests,[]);
  const edited=(await page.inputValue('#source'))+'\n// retained edit';
  await page.fill('#source',edited);

  async function downloading(name,button='#build') {
    await page.click(button);
    const meter=page.locator('#progress');
    await meter.waitFor({state:'visible'});
    await page.waitForFunction(max=>{
      const p=document.querySelector('#progress');
      return p.max===max && p.value>0 && p.value<max;
    },packs[name].bytes);
    const first=await meter.evaluate(p=>p.value);
    await page.waitForFunction(n=>document.querySelector('#progress').value>n,first);
    assert(await page.isEnabled('#project'));
    assert(await page.isEnabled('#stop'));
    assert(await page.isHidden('#retry'));
  }
  async function cancel(action) {
    // The server never ends a pack response. A close proves the client aborted it.
    const closed=once(active,'close',{signal:AbortSignal.timeout(5000)});
    await Promise.all([action(),closed]);
    assert(await page.isHidden('#activity'));
    assert(await page.isEnabled('#build'));
    assert(await page.isDisabled('#run'));
    assert(await page.isDisabled('#download'));
  }
  await downloading('cpp-sysroot');
  await cancel(()=>page.click('#stop'));
  assert.equal(await page.innerText('#status'),'Stopped');
  await downloading('cpp-sysroot');
  await cancel(()=>page.selectOption('#project','1'));
  failNext=true;
  await page.click('#build');
  await page.waitForSelector('#retry');
  await downloading('rust-sysroot','#retry');
  await cancel(()=>page.selectOption('#project','0'));
  assert.equal(await page.inputValue('#source'),edited);
  assert.deepEqual(requests,['cpp-sysroot','cpp-sysroot','rust-sysroot','rust-sysroot']);
  // A stalled transfer must time out even without a user cancellation.
  const timeout=await page.evaluate(async()=>{
    const {fetchPack}=await import('./runtime.mjs');
    try {await fetchPack('cpp-sysroot',{idleMs:80});}
    catch(error) {return error.message;}
  });
  assert.match(timeout,/No data received/);
  await downloading('cpp-sysroot');
  await cancel(()=>page.keyboard.press('Escape'));
  assert.equal(await page.innerText('#status'),'Stopped');
  assert.deepEqual(errors,[]);
  console.log(engine,'passed progress, stop, switch, HTTP retry and edit preservation');
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections();
}
