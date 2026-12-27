// The Node tests only provide static asset bytes to the browser runtime.
import {readFile} from 'node:fs/promises';
export const nodeOptions = {
  loadPack: name => readFile(new URL('../browser/packs/'+name+'.bin',import.meta.url)),
};
