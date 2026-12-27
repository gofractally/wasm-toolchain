// Resolve a portable Cargo build in memory. There is no registry or host process.
// Local sources are supplied by the caller. Registry packages require Cargo.lock
// and the corresponding cargo vendor directories alongside the project files.
import {parse} from './vendor/smol-toml/parse.js';

const decoder = new TextDecoder('utf-8', {fatal:true});
const dirname = p => p.includes('/') ? p.slice(0,p.lastIndexOf('/')) : '';
const ident = name => name.replaceAll('-', '_');
const list = (value, field) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) throw Error(`Expected ${field} to be a string array`);
  return value;
};

function join(base, path) {
  if (typeof path !== 'string' || !path || /(^\/|^[a-z]:|[\\\0])/i.test(path))
    throw Error(`Expected a relative project path, got ${path}`);
  const parts = base ? base.split('/') : [];
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.pop()) throw Error(`Path ${path} escapes uploaded project at ${base || '.'}`);
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

// Both the application and build-time programs use the same WASI compiler.
const cfg = new Map(Object.entries({
  target_abi:[''], target_arch:['wasm32'], target_env:['p1'], target_family:['wasm'],
  target_os:['wasi'], target_vendor:['unknown'], target_pointer_width:['32'], target_endian:['little'],
  target_has_atomic:['8','16','32','64','ptr'], target_thread_local:[''], panic:['abort'],
  target_feature:['bulk-memory','crt-static','multivalue','mutable-globals','nontrapping-fptoint','reference-types','sign-ext'],
}));

function targetsWasi(condition) {
  if (!/^cfg\s*\(/.test(condition)) return condition === 'wasm32-wasip1';
  // Recursive descent over cfg(all(...), any(...), not(...), equality, bare keys).
  const tokens = condition.match(/"[^"]*"|[a-zA-Z_]\w*|\S/g);
  let i = 0;
  const fail = () => { throw Error(`Unsupported Cargo target condition ${condition}`); };
  function predicate() {
    const key = tokens[i++];
    if (!key || !/^[a-zA-Z_]/.test(key)) fail();
    if (tokens[i] === '=') {
      i++;
      const value = tokens[i++];
      if (!value?.startsWith('"')) fail();
      return cfg.get(key)?.includes(value.slice(1,-1)) ?? false;
    }
    if (tokens[i] !== '(') return cfg.has(key);
    i++;
    const args = [];
    while (tokens[i] !== ')') {
      args.push(predicate());
      if (tokens[i] !== ',') break;
      i++;
    }
    if (tokens[i++] !== ')') fail();
    if (key === 'any') return args.some(Boolean);
    if (key === 'all') return args.every(Boolean);
    if (key === 'not' && args.length === 1) return !args[0];
    if (key === 'cfg' && args.length === 1) return args[0];
    fail();
  }
  const enabled = predicate();
  if (i !== tokens.length) fail();
  return enabled;
}

// Filter direct lockfile edges by the dependency's requirement, e.g. when two
// renamed dependencies point at different versions of the same package.
function accepts(version, requirement) {
  if (!requirement) return true;
  const release = version.split('+')[0];
  if (release.includes('-') && !requirement.includes('-')) return false;
  const parts = release.split('-')[0].split('.').map(Number);
  return requirement.split(',').every(raw => {
    const match = /^(>=|<=|>|<|=|\^|~)?\s*(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([\w.-]+))?(?:\+[\w.-]+)?$/.exec(raw.trim());
    if (!match) throw Error(`Unsupported Cargo version requirement ${requirement}`);
    const [,op,...spec] = match;
    if (spec[3]) {
      if (!op || op === '=' || op === '^') return release === spec.slice(0,3).join('.') + '-' + spec[3];
      throw Error(`Unsupported prerelease range ${requirement}`);
    }
    const nums = spec.slice(0,3).filter(v => v && /^\d+$/.test(v)).map(Number);
    const cmp = nums.map((v,i) => parts[i]-v).find(n => n !== 0) || 0;
    if (op === '>=') return cmp >= 0;
    if (op === '<=') return cmp <= 0;
    if (op === '>') return cmp > 0;
    if (op === '<') return cmp < 0;
    if (op === '=' || /[*xX]/.test(raw)) return cmp === 0;
    const firstNonzero = nums.findIndex(n => n !== 0);
    const fixed = op === '~' ? Math.min(2,nums.length) : firstNonzero < 0 ? nums.length : firstNonzero+1;
    return cmp >= 0 && nums.slice(0,fixed).every((v,i) => v === parts[i]);
  });
}

function dependencySpec(value) {
  if (!value || (typeof value !== 'string' && (typeof value !== 'object' || Array.isArray(value))))
    throw Error('Expected a Cargo dependency version or table');
  return typeof value === 'string' ? {version:value} : value;
}

function dependencies(manifest, workspace, dir) {
  const all = [];
  for (const [condition,section] of [['',manifest], ...Object.entries(manifest.target || {})]) {
    const active = !condition || targetsWasi(condition);
    for (const kind of ['dependencies','build-dependencies','build_dependencies']) {
      for (const [alias,value] of Object.entries(section[kind] || {})) {
        let spec = dependencySpec(value);
        let base = dir;
        if (spec.workspace) {
          const inherited = workspace?.manifest.workspace.dependencies?.[alias];
          if (!inherited) throw Error(`Missing [workspace.dependencies] entry for ${alias}`);
          const common = dependencySpec(inherited);
          spec = {...common,...spec,features:[...(common.features||[]), ...(spec.features||[])]};
          base = workspace.dir;
        }
        all.push({alias,spec,base,active,build:kind !== 'dependencies'});
      }
    }
  }
  return all;
}

function expandFeatures(pkg, requested) {
  const defined = pkg.manifest.features || Object.create(null);
  const implicit = new Set(pkg.deps.filter(d => d.spec.optional).map(d => d.alias));
  for (const values of Object.values(defined)) {
    for (const item of list(values,'[features]')) if (item.startsWith('dep:')) implicit.delete(item.slice(4));
  }
  const features = new Set(), active = new Set(), forwarded = new Map();
  const pending = new Set(requested);
  for (const key of pending) {
    const slash = key.indexOf('/');
    if (slash >= 0) {
      const weak = key[slash - 1] === '?';
      const alias = key.slice(0,weak ? slash-1 : slash);
      if (!pkg.deps.some(d => d.alias === alias)) throw Error(`${pkg.name}: missing dependency for feature ${key}`);
      if (!weak) {
        active.add(alias);
        if (implicit.has(alias)) pending.add(alias);
      }
      if (!forwarded.has(alias)) forwarded.set(alias,new Set());
      forwarded.get(alias).add(key.slice(slash+1));
    } else if (key.startsWith('dep:')) {
      if (!pkg.deps.some(d => d.alias === key.slice(4) && d.spec.optional))
        throw Error(`${pkg.name}: missing optional dependency for feature ${key}`);
      active.add(key.slice(4));
    } else {
      if (!Object.hasOwn(defined,key) && !implicit.has(key)) throw Error(`${pkg.name}: unknown feature ${key}`);
      features.add(key);
      if (implicit.has(key)) active.add(key);
      for (const item of defined[key] || []) pending.add(item);
    }
  }
  return {features:[...features].sort(),active,forwarded};
}

function readProject(files, options) {
  const exists = path => Object.hasOwn(files,path);
  const text = path => {
    if (!exists(path)) throw Error(`Missing project file ${path}`);
    if (typeof files[path] === 'string') return files[path];
    return decoder.decode(files[path]);
  };
  const tables = new Map();
  function read(path) {
    if (!tables.has(path)) {
      try { tables.set(path,parse(text(path), {maxDepth:128})); }
      catch (e) { throw Error(`${path}: ${e.message}`); }
    }
    return tables.get(path);
  }

  function findWorkspace(dir, manifest) {
    if (manifest.package.workspace) dir = join(dir,manifest.package.workspace);
    for (;;) {
      const path = join(dir,'Cargo.toml');
      if (exists(path) && read(path).workspace) return {dir,manifest:read(path)};
      if (!dir) break;
      dir = dirname(dir);
    }
  }
  const packages = new Map();
  function get(dir) {
    if (packages.has(dir)) return packages.get(dir);
    const path = join(dir,'Cargo.toml');
    const manifest = read(path);
    const meta = manifest.package;
    if (!meta?.name) throw Error(`${path} needs a [package]. Set manifestPath to a workspace member's Cargo.toml.`);
    const workspace = findWorkspace(dir,manifest);
    const field = (key, fallback) => {
      if (!meta[key]?.workspace) return meta[key] ?? fallback;
      const value = workspace?.manifest.workspace.package?.[key];
      if (!value) throw Error(`${path}: missing [workspace.package].${key}`);
      return value;
    };
    const lib = manifest.lib || {};
    const libPath = join(dir,lib.path || 'src/lib.rs');
    const build = typeof meta.build === 'string' ? join(dir,meta.build) : join(dir,'build.rs');
    const pkg = {
      dir, manifest, workspace, name:meta.name, version:field('version','0.0.0'), edition:field('edition','2015'),
      deps:dependencies(manifest,workspace,dir),
      build:meta.build !== false && (meta.build || exists(build)) ? build : undefined,
      lib:manifest.lib || (meta.autolib !== false && exists(libPath)) ? {
        source:libPath, name:lib.name || ident(meta.name),
        procMacro:lib['proc-macro'] || lib.proc_macro || lib['crate-type']?.includes('proc-macro'),
        cdylib:lib['crate-type']?.includes('cdylib'),
      } : undefined,
    };
    packages.set(dir,pkg);
    return pkg;
  }

  const path = join('', options.manifestPath || 'Cargo.toml');
  if (!/(^|\/)Cargo\.toml$/.test(path) || !exists(path)) throw Error(`Missing Cargo manifest at ${path}`);
  const top = read(path);
  const members = top.workspace?.['default-members'] ?? top.workspace?.members;
  const single = !top.package && members?.length === 1 && !/[*?]/.test(members[0]);
  const root = get(single ? join(dirname(path),members[0]) : dirname(path));
  const workspace = root.workspace?.manifest ?? root.manifest;
  if (workspace.patch || workspace.replace) throw Error('Cargo [patch] and [replace] require an explicit crate graph');
  const lock = options.lockPath ? join('',options.lockPath) : join(root.workspace?.dir ?? root.dir,'Cargo.lock');
  const vendor = join('',options.vendorDir || 'vendor');
  const locked = options.lockPath || exists(lock) ? read(lock).package : [];
  const verified = new Set();

  async function verify(dir, entry) {
    if (verified.has(dir) || !entry.checksum) return;
    const file = join(dir,'.cargo-checksum.json');
    const checks = JSON.parse(text(file));
    if (checks.package !== entry.checksum) throw Error(`${dir} package checksum does not match ${lock}`);
    const encoder = new TextEncoder();
    const entries = Object.entries(checks.files);
    for (let i = 0; i < entries.length; i += 16) {
      await Promise.all(entries.slice(i,i+16).map(async ([name,digest]) => {
        const path = join(dir,name);
        if (path !== dir+'/'+name || !exists(path)) throw Error(`Missing or invalid vendor file ${dir}/${name}`);
        const data = typeof files[path] === 'string' ? encoder.encode(files[path]) : files[path];
        const sha = await crypto.subtle.digest('SHA-256',data);
        const hash = Array.from(new Uint8Array(sha),b => b.toString(16).padStart(2,'0')).join('');
        if (digest !== hash) throw Error(`Vendored file checksum mismatch: ${path}`);
      }));
    }
    verified.add(dir);
  }

  async function resolve(from, {alias,spec,base}) {
    const name = spec.package || alias;
    if (spec.git || spec.registry || spec.artifact) throw Error(`${name}: use a path or locked crates.io dependency`);
    if (spec.path) {
      const pkg = get(join(base,spec.path));
      if (pkg.name !== name || !accepts(pkg.version,spec.version))
        throw Error(`Expected ${name} ${spec.version || '*'} at ${spec.path}, found ${pkg.name} ${pkg.version}`);
      return pkg;
    }
    if (!locked?.length) throw Error(`Need ${lock} and ${vendor}/ to build ${name} offline`);
    const parent = from.locked || locked.find(p => !p.source && p.name === from.name && p.version === from.version);
    const matches = locked.filter(p =>
      p.name === name && p.source === 'registry+https://github.com/rust-lang/crates.io-index' &&
      parent?.dependencies?.some(edge => [name,`${name} ${p.version}`,`${name} ${p.version} (${p.source})`].includes(edge)) &&
      accepts(p.version,spec.version));
    if (matches.length !== 1) throw Error(`${lock} must pin one matching ${name} ${spec.version || '*'} for ${from.name}`);
    const entry = matches[0];
    for (const folder of [`${name}-${entry.version}`,name]) {
      const dir = join(vendor,folder);
      if (!exists(join(dir,'Cargo.toml'))) continue;
      await verify(dir,entry);
      const pkg = get(dir);
      if (pkg.name !== name || pkg.version !== entry.version) throw Error(`${dir} does not match ${lock}`);
      pkg.locked = entry;
      return pkg;
    }
    throw Error(`Missing vendored ${name} ${entry.version} under ${vendor}/`);
  }
  return {exists,root,resolve};
}

function selectBin(pkg, files, exists, options) {
  if (options.lib && options.bin) throw Error('Choose either lib or bin');
  if (options.lib) return;
  const {dir,manifest,name} = pkg;
  const targets = new Map();
  const required = new Map();
  if (manifest.package.autobins !== false) {
    if (exists(join(dir,'src/main.rs'))) targets.set(name,'src/main.rs');
    const prefix = join(dir,'src/bin')+'/';
    for (const path of Object.keys(files)) {
      if (!path.startsWith(prefix)) continue;
      const match = /^([^/]+)(?:\.rs|\/main\.rs)$/.exec(path.slice(prefix.length));
      if (!match) continue;
      if (targets.has(match[1])) throw Error(`Ambiguous binary target ${match[1]}`);
      targets.set(match[1],'src/bin/'+path.slice(prefix.length));
    }
  }
  for (const bin of manifest.bin || []) {
    const path = bin.path || targets.get(bin.name) || (bin.name === name ? 'src/main.rs' : `src/bin/${bin.name}.rs`);
    for (const [key,auto] of targets) if (auto === path) targets.delete(key);
    targets.set(bin.name || name,path);
    required.set(bin.name || name,list(bin['required-features'],'required-features'));
  }
  let selected = options.bin ?? manifest.package['default-run'];
  if (!selected && targets.size > 1) throw Error(`Choose bin from ${[...targets.keys()].join(', ')}`);
  selected ??= targets.keys().next().value;
  if (!selected) return;
  const path = targets.get(selected);
  if (!path) throw Error(`No such binary ${selected} in ${name}`);
  const needed = required.get(selected);
  if (needed?.length) {
    const requested = new Set(list(options.features,'features'));
    if (!options.noDefaultFeatures && pkg.manifest.features?.default) requested.add('default');
    const {features} = expandFeatures(pkg,requested);
    for (const feature of needed)
      if (!features.includes(feature)) throw Error(`Binary ${selected} requires feature ${feature}`);
  }
  return {name:ident(selected), source:join(dir,path),type:'bin'};
}

/**
 * Convert an offline Cargo project into buildRust's explicit graph. Set
 * manifestPath for a workspace member, bin or lib for target selection,
 * features and noDefaultFeatures for the root. Local dependencies use paths
 * relative to their manifest. Registry dependencies use lockPath and vendorDir.
 */
export async function cargoProject(files, options={}) {
  const {root,resolve,exists} = readProject(files,options);
  const binary = selectBin(root,files,exists,options);
  const queue = new Set(), units = new Map(), crates = Object.create(null);

  function requireUnit(pkg, host, requested, defaults) {
    if (pkg.lib?.procMacro) host = true;
    const key = (host ? 'host:' : 'target:') + pkg.dir;
    if (!units.has(key)) {
      const id = units.size ? 'crate'+units.size : 'app';
      units.set(key,{id,pkg,host,requested:new Set()});
      queue.add(units.get(key));
    }
    const unit = units.get(key);
    const before = unit.requested.size;
    if (defaults && pkg.manifest.features?.default) unit.requested.add('default');
    for (const feature of requested) unit.requested.add(feature);
    if (before !== unit.requested.size) queue.add(unit);
    return unit.id;
  }
  const app = requireUnit(root,false,list(options.features,'features'),!options.noDefaultFeatures);
  // Feature requests may arrive through multiple paths. Separate normal target
  // features from those used by build scripts and procedural macros.
  for (const unit of queue) {
    queue.delete(unit);
    const {pkg,id,host,requested} = unit;
    const {features,active,forwarded} = expandFeatures(pkg,requested);
    const dependencies = Object.create(null), buildDependencies = Object.create(null);
    for (const dep of pkg.deps) {
      const {alias,spec,build} = dep;
      if (!dep.active || (build && !pkg.build) || (spec.optional && !active.has(alias))) continue;
      const target = await resolve(pkg,dep);
      if (!target.lib) throw Error(`Dependency ${alias} does not define a library`);
      const name = spec.package ? ident(alias) : target.lib.name;
      const map = build ? buildDependencies : dependencies;
      const deps = [...list(spec.features,'dependency features'), ...(forwarded.get(alias) || [])];
      const next = requireUnit(target,host || build,deps,(spec['default-features'] ?? spec.default_features) !== false);
      if (Object.hasOwn(map,name) && map[name] !== next) throw Error(`${pkg.name}: conflicting crate alias ${name}`);
      map[name] = next;
    }
    const common = {
      packageName:pkg.name, version:pkg.version, edition:pkg.edition, manifestDir:pkg.dir || '.',
      features, dependencies, buildDependencies,
    };
    if (pkg.locked) common.registry = true;
    if (pkg.build) {
      if (!exists(pkg.build)) throw Error(`Missing build script ${pkg.build}`);
      common.build = pkg.build;
    }
    const bin = id === app ? binary : undefined;
    const lib = pkg.lib;
    if (!bin && !lib) throw Error(`No usable target in ${pkg.name}. Supply src/main.rs or src/lib.rs.`);
    if (lib) {
      if (!exists(lib.source)) throw Error(`Missing source ${lib.source}`);
      const type = lib.procMacro ? 'proc-macro' : (id === app && !bin && lib.cdylib ? 'cdylib' : 'rlib');
      crates[bin ? 'app_lib' : id] = {...common,name:lib.name,source:lib.source,type};
    }
    if (bin) {
      if (!exists(bin.source)) throw Error(`Missing source ${bin.source}`);
      crates[id] = {...common,...bin};
      if (lib) {
        crates[id].dependencies = {...dependencies,[lib.name]:'app_lib'};
        if (common.build) crates[id].buildKey = 'app_lib';
      }
    }
  }

  const visiting = new Set(), done = new Set();
  function check(id) {
    if (done.has(id)) return;
    if (visiting.has(id)) throw Error(`Cyclic dependency involving ${crates[id].packageName}`);
    visiting.add(id);
    for (const dep of [...Object.values(crates[id].dependencies),...Object.values(crates[id].buildDependencies)]) check(dep);
    visiting.delete(id);
    done.add(id);
  }
  check(app);
  return {language:'rust',root:app,crates};
}
