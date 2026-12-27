import {unzipSync,zipSync} from './vendor/fflate/fflate.mjs';
import {projectPath} from './runtime.mjs';

const encoder = new TextEncoder();

// Browser projects and optional SDKs use ordinary ZIP files, with their
// contents rooted directly inside the archive. Reject ambiguous names.
export function readZip(bytes) {
  const names = new Set();
  let total = 0;
  const files = unzipSync(bytes,{filter({name,originalSize}) {
    if (name.endsWith('/')) return false;
    projectPath(name);
    if (names.has(name) || ['__proto__','constructor','prototype'].includes(name))
      throw Error('Invalid or duplicate ZIP entry '+name);
    names.add(name);
    total += originalSize;
    if (total > 512*1024*1024 || names.size > 60000)
      throw Error('ZIP exceeds the 512 MiB or 60,000 file limit');
    return true;
  }});
  if (!names.size) throw Error('Empty ZIP');
  return files;
}

export function writeZip(files) {
  const archive = Object.create(null);
  for (const [path,data] of Object.entries(files)) {
    projectPath(path);
    archive[path] = typeof data==='string' ? encoder.encode(data) : data;
  }
  return zipSync(archive,{level:5,mtime:new Date(2000,0,1)});
}

export async function withSdk(files,sdk,pin) {
  if (!sdk) throw Error('This project needs a separate SDK. Choose its SDK ZIP first.');
  const bytes = sdk instanceof Uint8Array ? sdk : new Uint8Array(await sdk.arrayBuffer());
  if (pin !== true) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const digest = Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
    if (pin !== digest) throw Error('SDK checksum mismatch. Expected '+pin);
  }
  if (Object.keys(files).some(p=>p==='sdk'||p.startsWith('sdk/')))
    throw Error('The project already contains an sdk path');
  const merged = Object.assign(Object.create(null),files);
  for (const [path,data] of Object.entries(readZip(bytes))) merged['sdk/'+path]=data;
  return merged;
}
