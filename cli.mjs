#!/usr/bin/env node
import {readFile,writeFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {compile,optimize} from './src/index.mjs';
const [file,option,out,...rest]=process.argv.slice(2);
const usage='node cli.mjs INPUT.{cpp,c,rs,wasm} -o OUTPUT.wasm';
if (file==='--help') console.log(usage);
else try {
  if (!file || option!=='-o' || !out || rest.length) throw Error(usage);
  const ext=extname(file);
  const language=new Map([['.cpp','cpp'],['.c','c'],['.rs','rust']]).get(ext);
  if (!language && ext!=='.wasm') throw Error(usage);
  const {wasm,diagnostics}=language
    ? await compile({language,source:await readFile(file,'utf8')})
    : await optimize(await readFile(file));
  for (const line of diagnostics) console.error(line);
  await writeFile(out,wasm,{flag:'wx'});
  console.log(out,wasm.length,'bytes');
} catch(e) {
  console.error(e.message);
  process.exitCode=1;
}
