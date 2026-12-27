// Run after packing the browser assets.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildProject, readZip, runWasi} from '../browser/index.mjs';
import {nodeOptions} from './browser-node.mjs';

const samples = new URL('../browser/examples/cpp/', import.meta.url);
const files = Object.fromEntries(await Promise.all(
  ['project.json', 'main.cpp', 'src/series.c', 'include/series.h'].map(async name =>
    [name, await readFile(new URL(name, samples), 'utf8')])
));

function compile(project, files, options = {}) {
  return buildProject(files, {...nodeOptions, ...options, project});
}

const first = await buildProject(files, nodeOptions);
assert.deepEqual(await runWasi(first.wasm), {stdout:'C++20 · 6 samples · sum 42\n',stderr:''});
assert.deepEqual((await buildProject(files, nodeOptions)).wasm, first.wasm);
console.log('C++20 and static C library passed, including repeat build');

// Library members with equal basenames must survive archiving as distinct
// objects. This also exercises per-library flags and LTO through Wasm LLD.
const c = await compile({
  language:'c', sources:['main.c'], compileFlags:['-flto=full'], linkFlags:['--lto-O2'],
  libraries:[{name:'both', sources:['a/lib.c','b/lib.c'], cflags:['-DLEFT=40']}],
}, {
  'main.c':'#include <stdio.h>\nint a(void); int b(void); int main(){printf("%d\\n",a()+b());}',
  'a/lib.c':'int a(void) {return LEFT;}',
  'b/lib.c':'int b(void) {return 2;}',
});
assert.equal((await runWasi(c.wasm)).stdout, '42\n');

const reactor = await compile({
  language:'cpp', sources:['a.c','b.cpp'], kind:'reactor', exports:['answer'],
}, {
  'a.c':'int value(void){return 41;}',
  'b.cpp':'extern "C" int value(); extern "C" int answer(){return value()+1;}',
});
const api = (await WebAssembly.instantiate(reactor.wasm, {})).instance.exports;
api._initialize();
assert.equal(api.answer(), 42);

const standalone = await compile({
  language:'cpp', kind:'freestanding', sources:['src.cpp'], exports:['answer'],
}, {'src.cpp':'extern "C" int answer(){return 42;}'});
assert.equal((await WebAssembly.instantiate(standalone.wasm, {})).instance.exports.answer(), 42);
console.log('C17 LTO, mixed C/C++ reactor and freestanding export passed');

const project = JSON.parse(files['project.json']);
await assert.rejects(compile({...project, sources:['../hidden.cpp']}, files), /Invalid project path/);
await assert.rejects(compile({...project, sources:['missing.c']}, files), /Missing input/);
await assert.rejects(compile({...project, libraries:[...project.libraries,...project.libraries]}, files),
                     /Duplicate library/);
await assert.rejects(compile({language:'cpp',sources:['main.cpp']}, {'main.cpp':'#include "series.h"'}),
                     /series\.h/);
console.log('Input validation and separation between builds passed');
