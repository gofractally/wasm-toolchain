// Run a sequence of optional WASI transforms, for example an SDK linker.
// Each tool sees just the current module and its explicitly listed inputs.
// It cannot launch a subprocess or read the main compiler filesystem.
import {createBuild,projectPath} from './runtime.mjs';

export async function transform(wasm,step,files,options) {
  const {tool,inputs=[]}=step;
  projectPath(tool);
  if (!Object.hasOwn(files,tool)) throw Error('Missing post-link tool '+tool);
  if (!Array.isArray(inputs)) throw Error('Expected a list of post-link input paths');
  const volume=Object.create(null);
  volume['input.wasm']=wasm;
  for (const file of inputs) {
    projectPath(file);
    if (!Object.hasOwn(files,file) || file==='input.wasm' || file==='output.wasm')
      throw Error('Invalid post-link input '+file);
    volume[file]=files[file];
  }
  options.onProgress?.('Running '+tool);
  const build=await createBuild('tools',volume,options);
  const {stdout,stderr}=await build.runModule(files[tool],
    [tool,'/work/input.wasm','/work/output.wasm',...inputs.map(projectPath)]);
  const bytes=build.fs.readFile('/work/output.wasm');
  if (!bytes?.length || !WebAssembly.validate(bytes)) throw Error('Invalid output from '+tool);
  return {wasm:bytes,diagnostics:[stdout.trim(),stderr.trim()].filter(Boolean)};
}
