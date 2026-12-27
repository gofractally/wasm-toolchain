// One build or app run per disposable worker. The optional packs callback
// transfers compressed bytes from the page. The runtime verifies each pack.
import {buildProject,runWasi} from './index.mjs';

function requestPack(name) {
  return new Promise((resolve,reject)=>{
    self.onmessage = ({data})=>{
      self.onmessage = null;
      if (data.name !== name || !data.pack) reject(Error('Missing embedded input '+name));
      else resolve(data.pack);
    };
    self.postMessage({request:name});
  });
}

self.onmessage = async ({data}) => {
  self.onmessage = null;
  try {
    if (data.operation==='run') {
      const output = await runWasi(data.wasm,data.settings);
      self.postMessage({output});
    } else {
      const options = {...data.options,onProgress:message=>self.postMessage({progress:message})};
      if (data.embedded || data.providePacks) options.loadPack = requestPack;
      if (data.providePacks) options.onPackReady=name=>self.postMessage({prepared:name});
      const result = await buildProject(data.files,options);
      const kind = result.wasm ? 'wasm' : 'rlib';
      // Exclude spare capacity from the transferred buffer.
      const bytes = new Uint8Array(result[kind]);
      self.postMessage({[kind]:bytes,diagnostics:result.diagnostics},[bytes.buffer]);
    }
  } catch (error) {
    self.postMessage({error:String(error.message ?? error)});
  } finally {
    self.close();
  }
};
