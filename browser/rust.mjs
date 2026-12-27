// Build an explicit crate graph. Both the host and the target are WASI, so
// build scripts, their dependencies and procedural macros use this same rustc.
import {createBuild, projectPath} from './runtime.mjs';
import {compilerProbes} from './rust-process.mjs';

const target = 'wasm32-wasip1';
const deps = '/build/deps';
const targetArgs = ['--target', target, '--sysroot', '/sysroot'];
const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;

function identifier(name) {
  if (typeof name !== 'string' || !ident.test(name.replaceAll('-', '_'))) {
    throw new Error('Invalid Rust crate name: ' + name);
  }
  return name.replaceAll('-', '_');
}

function strings(values = []) {
  if (!Array.isArray(values) || values.some(s => typeof s !== 'string' || !s || s.includes('\0'))) {
    throw new TypeError('Expected an array of nonempty strings');
  }
  return values;
}

// Validate and order the graph before loading the compiler. IDs are separate
// from crate names to allow renamed dependencies and multiple versions.
function plan(project) {
  const root = project.root ?? 'app';
  const crates = project.crates ?? {[root]: project};
  const ordered = new Map();
  const visiting = new Set();

  function externs(map = {}) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      throw new Error('Expected a mapping from dependency names to crate IDs');
    }
    const args = [];
    for (const alias of Object.keys(map).sort()) {
      const dep = visit(map[alias]);
      args.push('--extern', identifier(alias) + '=' + dep.output);
    }
    return args;
  }

  function visit(id) {
    if (typeof id !== 'string' || !id || !Object.hasOwn(crates, id)) {
      throw new Error('Unknown crate ID: ' + id);
    }
    if (visiting.has(id)) throw new Error('Dependency cycle: ' + [...visiting, id].join(' -> '));
    if (ordered.has(id)) return ordered.get(id);
    visiting.add(id);

    const spec = crates[id];
    const type = spec.type ?? (id === root ? 'bin' : 'rlib');
    const types = id === root ? ['bin', 'cdylib', 'rlib'] : ['rlib', 'proc-macro'];
    if (!types.includes(type)) throw new Error(`Unsupported type ${type} for crate ${id}`);
    const name = identifier(spec.name ?? spec.packageName ?? id);
    const dir = spec.manifestDir;
    const cwd = !dir || dir === '.' ? '/work' : projectPath(dir);
    const source = projectPath(spec.source);
    const build = spec.build && projectPath(spec.build);
    const args = externs(spec.dependencies);
    const buildArgs = externs(spec.buildDependencies);
    if (!build && buildArgs.length) throw new Error('Missing build script for ' + id);

    const index = ordered.size + 1;
    const output = type === 'rlib' ? `${deps}/lib${name}-${index}.rlib` : `${deps}/${name}-${index}.wasm`;
    const entry = {id, spec, type, name, cwd, source, build, args, buildArgs, index, output};
    ordered.set(id, entry);
    visiting.delete(id);
    return entry;
  }

  visit(root);
  return [...ordered.values()];
}

function packageEnv({spec, name, cwd}) {
  const version = spec.version ?? '0.1.0';
  const [major, minor, patch, pre = ''] = version.split(/[.+-]/);
  return {
    CARGO_MANIFEST_DIR: cwd, CARGO_MANIFEST_PATH: cwd + '/Cargo.toml',
    CARGO_PKG_NAME: spec.packageName ?? name, CARGO_PKG_VERSION: version,
    CARGO_PKG_VERSION_MAJOR: major, CARGO_PKG_VERSION_MINOR: minor,
    CARGO_PKG_VERSION_PATCH: patch, CARGO_PKG_VERSION_PRE: pre,
    CARGO_CRATE_NAME: name,
  };
}

// Use the compiler's configuration rather than duplicating target features.
async function targetEnv(build, flags) {
  const {stdout} = await build.run('rustc', [...targetArgs, ...flags, '--print', 'cfg']);
  const env = Object.create(null);
  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    const [name, value] = line.split('=');
    const key = 'CARGO_CFG_' + name.toUpperCase();
    const item = value ? JSON.parse(value) : '';
    env[key] = env[key] ? env[key] + ',' + item : item;
  }
  return env;
}

// Only interpret directives whose effects are implemented by this build.
// Each invocation is a fresh build, so file invalidation hints are redundant.
function directives(stdout, logs) {
  const env = Object.create(null);
  const args = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith('cargo:')) continue;
    const match = /^cargo::?([^=]+)=(.*)$/.exec(line);
    if (!match || line.includes('\0')) throw new Error('Malformed build directive: ' + line);
    const [, key, value] = match;
    switch (key) {
      case 'rustc-cfg': args.push('--cfg', value); break;
      case 'rustc-check-cfg': args.push('--check-cfg', value); break;
      case 'rustc-env': {
        const i = value.indexOf('=');
        if (i < 1 || !ident.test(value.slice(0, i))) throw new Error('Invalid rustc-env: ' + value);
        env[value.slice(0, i)] = value.slice(i + 1);
        break;
      }
      case 'warning': logs.push('warning: ' + value); break;
      case 'error': throw new Error('Build script error: ' + value);
      case 'rerun-if-changed':
      case 'rerun-if-env-changed': break;
      default: throw new Error('Unsupported build script directive: ' + key);
    }
  }
  return {env, args};
}

export async function buildRust(project, files, options = {}) {
  const ordered = plan(project);
  const opt = String(project.optLevel ?? 's');
  if (!/^[0123sz]$/.test(opt)) throw new Error('Invalid Rust optLevel');
  const flags = ['-Copt-level=' + opt, '-Cdebug-assertions=off', '-Cstrip=symbols'];
  const build = await createBuild('rust', files, options);
  build.fs.mkdir(deps);
  const scripts = new Map();
  const cfg = ordered.some(c => c.build) ? await targetEnv(build, flags) : {};

  for (const crate of ordered) {
    const {id, spec, type, name, cwd, source, output, index} = crate;
    const features = strings(spec.features);
    const env = packageEnv(crate);
    const common = [
      ...targetArgs, ...flags, '--edition=' + (spec.edition ?? '2021'), '--color=never',
      '-Zwasm-proc-macros', '-Ldependency=' + deps,
      // Cargo caps registry lints so a dependency's deny policy for older
      // compilers cannot prevent a build on this toolchain.
      ...(spec.registry ? ['--cap-lints=allow'] : []),
      ...features.flatMap(feature => ['--cfg', 'feature=' + JSON.stringify(feature)]),
    ];
    async function compile(crateName, kind, input, artifact, extras) {
      if (!build.fs.readFile(input)) throw new Error('Missing Rust source: ' + input);
      options.onProgress?.(`Compiling ${input.slice(6)} (${kind})`);
      await build.run('rustc', [
        ...common, '--crate-name', crateName, '--crate-type', kind,
        '-Cmetadata=' + index, ...extras, input, '-o', artifact,
      ], {cwd, env: {...env, CARGO_CRATE_NAME: crateName, RUSTC_BOOTSTRAP: '1'}});
      if (!build.fs.readFile(artifact)?.length) throw new Error('Missing rustc output: ' + artifact);
    }

    let generated = [];
    if (crate.build) {
      // The library and binary targets of a package can share one build.
      const key = spec.buildKey ?? id;
      if (!scripts.has(key)) {
        const dir = `/build/scripts/${index}`;
        const executable = dir + '/build.wasm';
        const out = dir + '/out';
        build.fs.mkdir(out);
        await compile('build_script_build', 'bin', crate.build, executable, crate.buildArgs);
        const scriptEnv = {
          ...env, ...cfg, RUSTC: 'rustc', TARGET: target, HOST: target, NUM_JOBS: '1', OUT_DIR: out,
          PROFILE: 'release', OPT_LEVEL: opt, DEBUG: 'false', CARGO_ENCODED_RUSTFLAGS: '',
        };
        for (const feat of features) {
          scriptEnv['CARGO_FEATURE_' + feat.toUpperCase().replaceAll('-', '_')] = '1';
        }
        options.onProgress?.('Running ' + crate.build.slice(6));
        const processAdapter = compilerProbes(await build.getTool('rustc'), cwd);
        const {stdout, stderr} = await build.runModule(build.fs.readFile(executable), [executable],
          {cwd, env: scriptEnv, processAdapter});
        if (stderr.trim()) build.logs.push(stderr.trim());
        build.fs.unlink(executable);
        scripts.set(key, {...directives(stdout, build.logs), out});
      }
      const result = scripts.get(key);
      Object.assign(env, result.env, {OUT_DIR: result.out});
      generated = result.args;
    }

    if (type === 'bin') env.CARGO_BIN_NAME = spec.name ?? spec.packageName ?? name;
    await compile(name, type, source, output, [
      ...crate.args, ...generated,
      ...strings(spec.cfg).flatMap(value => ['--cfg', value]),
      ...(type === 'proc-macro' ? ['--extern', 'proc_macro', '-Clink-arg=--import-undefined'] : []),
      ...strings(spec.rustflags),
    ]);
  }

  const root = ordered.at(-1);
  const result = build.fs.readFile(root.output);
  if (root.type === 'rlib') return {rlib: result, diagnostics: build.logs};
  if (!WebAssembly.validate(result)) throw new Error('Invalid WebAssembly output from rustc');
  return {wasm: result, diagnostics: build.logs};
}
