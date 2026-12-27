// Usage: node tests/browser-offline.mjs FILE.html chromium [OPTIONAL.zip]
// Playwright tests the actual standalone distribution without a local server.
import {strict as assert} from 'node:assert';
import {resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const [file,engine='chromium',extra]=process.argv.slice(2);
const browser=await pw[engine].launch({headless:true});
try {
  const context=await browser.newContext({offline:true,acceptDownloads:true});
  const page=await context.newPage();
  const errors=[],requests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{ if (/^https?:/.test(request.url()))requests.push(request.url()); });
  await page.goto(pathToFileURL(resolve(file)).href,{timeout:90000});
  await page.waitForFunction(()=>document.querySelector('#project').length===2);
  async function compile(expected) {
    await page.click('#build');
    await page.waitForFunction(()=>/^(Build complete|Error)$/.test(document.querySelector('#status').textContent),
      null,{timeout:240000});
    assert.equal(await page.innerText('#status'),'Build complete',await page.innerText('#console'));
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#download')]);
    const data=await readFile(await download.path());
    assert(WebAssembly.validate(data));
    await page.click('#run');
    await page.waitForFunction(()=>/Exited successfully|Error/.test(document.querySelector('#status').textContent));
    assert.match(await page.innerText('#console'),expected);
    console.log(engine,data.length,createHash('sha256').update(data).digest('hex'));
  }
  await compile(/sum 42/);
  await page.selectOption('#project','1');
  await compile(/^42\s*$/);
  await page.locator('#files button[title="build.rs"]').click();
  const script=await page.inputValue('#source');
  await page.fill('#source',script.replace('[16, 24]','[16, 25]'));
  assert(await page.isDisabled('#download'));
  await compile(/^43\s*$/);
  await page.click('#build');
  await page.click('#stop');
  assert.equal(await page.innerText('#status'),'Stopped');
  assert(await page.isDisabled('#run'));
  if (extra) {
    await page.setInputFiles('#archive',resolve(extra));
    await page.waitForFunction(()=>document.querySelector('#project').value==='2');
    await compile(/^42\s*$/);
  }
  assert.deepEqual(requests,[]);
  assert.deepEqual(errors,[]);
  console.log(engine,'passed with network disabled');
} finally {await browser.close();}
