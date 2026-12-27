// One build or app run per disposable worker. The optional packs callback
// transfers verified compressed assets from the standalone page on demand.
import {buildProject,runWasi} from './index.mjs';

function embeddedPack(name) {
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
      if (data.embedded) options.loadPack = embeddedPack;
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
