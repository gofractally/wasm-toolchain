import {compile, optimize} from './index.mjs';
// One compiler invocation per worker. Do not execute the output here.
self.onmessage = async ({data}) => {
  self.onmessage = null;
  try {
    const result = data.operation === 'optimize' ? await optimize(data.wasm) : await compile(data);
    self.postMessage(result, [result.wasm.buffer]);
  } catch (error) {
    self.postMessage({error:String(error.message ?? error)});
  } finally { self.close(); }
};
