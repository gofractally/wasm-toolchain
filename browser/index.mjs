import {createBuild, projectPath} from './runtime.mjs';
import {buildCpp} from './cpp.mjs';
import {buildRust} from './rust.mjs';
import {cargoProject} from './cargo.mjs';
import {transform} from './post-link.mjs';
import {withSdk} from './archive.mjs';

export {createBuild,runWasi} from './runtime.mjs';
export {readZip,writeZip} from './archive.mjs';
export {cargoProject,buildRust,buildCpp};

const text = src => typeof src==='string' ? src : new TextDecoder('utf8',{fatal:true}).decode(src);
export function manifest(files) {
  if (Object.hasOwn(files,'project.json')) return JSON.parse(text(files['project.json']));
  if (Object.hasOwn(files,'Cargo.toml')) return {language:'cargo'};
  const sources = Object.keys(files).filter(p=>/\.(c|cpp|cc|cxx)$/i.test(p));
  if (sources.length) return {language:'cpp',sources};
  if (Object.hasOwn(files,'main.rs')) return {language:'rust',source:'main.rs'};
  throw Error('Open a project with Cargo.toml, project.json, C/C++ sources or main.rs');
}

export async function optimize(wasm,level='Os',options={}) {
  if (!['O1','O2','O3','Os','Oz'].includes(level)) throw Error('Unknown optimization level '+level);
  const build = await createBuild('tools',{'app.wasm':wasm},options);
  options.onProgress?.('Optimizing app.wasm');
  await build.run('wasm-opt',['/work/app.wasm','-'+level,'--enable-sign-ext',
    '--enable-nontrapping-float-to-int','--enable-simd','--enable-bulk-memory',
    '--enable-wide-arithmetic','--enable-multivalue','-o','/build/small.wasm']);
  const result=build.fs.readFile('/build/small.wasm');
  if (!result?.length || !WebAssembly.validate(result)) throw Error('Invalid optimizer output');
  return {wasm:result,diagnostics:build.logs};
}

export async function buildProject(files,options={}) {
  for (const path of Object.keys(files)) projectPath(path);
  let project = options.project ?? manifest(files);
  if (project.sdk) {
    options.onProgress?.('Mounting SDK');
    files = await withSdk(files,options.sdk,project.sdk);
  }
  const level = options.optimize ?? project.optimize;
  const steps = project.postLink ?? [];
  if (!Array.isArray(steps) || steps.length>32) throw Error('Expected at most 32 post-link steps');
  if (project.language==='cargo') {
    options.onProgress?.('Resolving Cargo dependencies');
    project = await cargoProject(files,project.cargo ?? {});
  }
  let result;
  switch (project.language) {
    case 'c': case 'cpp': result=await buildCpp(project,files,options); break;
    case 'rust': result=await buildRust(project,files,options); break;
    default: throw Error('Unknown project language '+project.language);
  }
  for (const step of level ? [...steps,{optimize:level}] : steps) {
    if (!result.wasm) throw Error('Post-link steps require Wasm output');
    const next = step.optimize ? await optimize(result.wasm,step.optimize,options)
      : await transform(result.wasm,step,files,options);
    result = {wasm:next.wasm,diagnostics:result.diagnostics.concat(next.diagnostics)};
  }
  return result;
}
