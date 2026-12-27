// Build each translation unit in its own Clang invocation. Explicit archiving
// and linking avoid the driver's subprocess path, which browsers cannot run.
import {createBuild, projectPath} from './runtime.mjs';

const target = 'wasm32-wasip1';
const resources = '/lib/clang/22';
const builtins = resources + '/lib/wasm32-unknown-wasip1/libclang_rt.builtins.a';
const syslib = '/sysroot/lib/' + target;
const cxxHeaders = '/sysroot/include/' + target + '/noeh/c++/v1';

function strings(values = [], name) {
  if (!Array.isArray(values) || values.some(s => typeof s !== 'string' || !s || s.includes('\0'))) {
    throw new TypeError(`${name} must be an array of nonempty strings`);
  }
  return values;
}

function compileOptions(group) {
  return {
    common: [
      ...strings(group.includeDirs, 'includeDirs').map(dir => '-I' + (dir === '.' ? '/work' : projectPath(dir))),
      ...strings(group.compileFlags, 'compileFlags'),
    ],
    c: strings(group.cflags, 'cflags'),
    cpp: strings(group.cxxflags, 'cxxflags'),
  };
}

function sources(group, label) {
  const files = strings(group.sources, 'sources');
  if (!files.length) throw new Error('No sources for ' + label);
  return files.map(name => {
    const cpp = /\.(C|cc|cpp|cxx|c\+\+|CC|CPP|CXX)$/.test(name);
    if (!cpp && !name.endsWith('.c')) throw new Error('Unsupported C/C++ source: ' + name);
    return {name, file: projectPath(name), cpp};
  });
}

function libraries(entries = []) {
  if (!Array.isArray(entries)) throw new TypeError('libraries must be an array');
  const names = new Set();
  return entries.map(entry => {
    if (typeof entry === 'string') {
      if (!/\.(a|o)$/.test(entry) || entry.includes('\0')) {
        throw new Error('Expected an archive (.a) or object (.o): ' + entry);
      }
      return {file: projectPath(entry)};
    }
    const name = entry?.name;
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.+-]*$/.test(name)) {
      throw new Error('Invalid library name: ' + name);
    }
    if (names.has(name)) throw new Error('Duplicate library: ' + name);
    names.add(name);
    return {name, sources: sources(entry, name), flags: compileOptions(entry)};
  });
}

export async function buildCpp(project, files, options = {}) {
  const {kind = 'command'} = project;
  if (!['command', 'reactor', 'freestanding'].includes(kind)) {
    throw new Error('Expected kind command, reactor or freestanding');
  }
  const app = sources(project, 'application');
  const flags = compileOptions(project);
  const libs = libraries(project.libraries);
  const exports = strings(project.exports, 'exports');
  const linkFlags = strings(project.linkFlags, 'linkFlags');
  const build = await createBuild('cpp', files, options);
  const {fs} = build;
  const out = '/build/cpp';
  fs.mkdir(out);

  function requireFile(file) {
    if (fs.get(file)?.kind !== 'file') throw new Error('Missing input: ' + file);
    return file;
  }

  // Give every object a distinct basename, including members from source
  // files in different directories that happen to share the same name.
  let objectCount = 0;
  let linkCxx = project.language === 'cpp';
  async function compile(units, local = {}) {
    const objects = [];
    for (const {name, file, cpp} of units) {
      requireFile(file);
      options.onProgress?.('Compiling ' + name);
      const object = `${out}/unit-${++objectCount}.o`;
      const key = cpp ? 'cpp' : 'c';
      linkCxx ||= cpp;
      const languageFlags = cpp
        ? ['-std=c++20', '-fno-exceptions', '-nostdinc++', '-isystem', cxxHeaders]
        : ['-std=c17'];
      await build.run(cpp ? 'clang++' : 'clang', [
        '--target=' + target, '--sysroot=/sysroot', '-resource-dir=' + resources,
        '-Os', '-Werror=date-time', ...languageFlags,
        ...flags.common, ...flags[key], ...(local.common ?? []), ...(local[key] ?? []),
        '-c', file, '-o', object,
      ]);
      objects.push(requireFile(object));
    }
    return objects;
  }

  const inputs = await compile(app);
  for (const lib of libs) {
    if (lib.file) {
      inputs.push(requireFile(lib.file));
      continue;
    }
    const objects = await compile(lib.sources, lib.flags);
    const archive = `${out}/lib${lib.name}.a`;
    options.onProgress?.(`Archiving lib${lib.name}.a`);
    await build.run('llvm-ar', ['rcsD', archive, ...objects]);
    inputs.push(requireFile(archive));
    for (const object of objects) fs.unlink(object);
  }

  // Match Clang's WASI startup model. Freestanding services supply their own
  // runtime, can choose an explicit entry point and still get LLVM builtins.
  const startup = [];
  const runtime = [];
  if (kind === 'freestanding') {
    if (!linkFlags.some(f => /^(--entry|-e|--no-entry)(=|$)/.test(f))) startup.push('--no-entry');
  } else {
    startup.push(`${syslib}/crt1-${kind}.o`);
    if (kind === 'reactor') startup.push('--entry=_initialize');
    if (linkCxx) runtime.push(syslib + '/noeh/libc++.a', syslib + '/noeh/libc++abi.a');
    runtime.push(syslib + '/libc.a');
  }
  const output = out + '/app.wasm';
  options.onProgress?.('Linking app.wasm');
  await build.run('wasm-ld', [
    '-m', 'wasm32', '--threads=1', '--strip-debug', '-L' + syslib,
    ...startup, ...exports.map(symbol => '--export=' + symbol), ...inputs,
    ...linkFlags, ...runtime, builtins, '-o', output,
  ]);
  const wasm = fs.readFile(output);
  if (!wasm?.length || !WebAssembly.validate(wasm)) {
    throw new Error('Invalid WebAssembly output from wasm-ld');
  }
  return {wasm, diagnostics: build.logs};
}
