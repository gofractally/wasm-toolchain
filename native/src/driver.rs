//! Compiler-driver mode. A resident process owns the verified modules, never
//! the guest state. Each request gets fresh WASI descriptors and memory.
use crate::{
    Budget, Command, Engine, Job, Linker, Module, Policy, Result, cache, compiler_config, pins,
};
use std::{
    collections::BTreeMap,
    env, fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use wasmtime_wasi::{
    FsPerms, I32Exit, WasiCtxBuilder, p1,
    p2::pipe::{MemoryInputPipe, MemoryOutputPipe},
};
mod ipc;
mod plan;

const CAP: usize = 32 << 20;
const NAMES: &[&str] = &[
    "clang",
    "clang++",
    "wasm-ld",
    "rustc",
    "wasm-opt",
    "wasm-as",
    "llvm-ar",
    "llvm-ranlib",
];
struct Request {
    cwd: PathBuf,
    args: Vec<String>,
    env: Vec<(String, String)>,
    input: Vec<u8>,
}
struct Reply {
    code: i32,
    out: Vec<u8>,
    err: Vec<u8>,
}

fn allowed_env(k: &str) -> bool {
    matches!(
        k,
        "CARGO_CRATE_NAME"
            | "CARGO_MANIFEST_DIR"
            | "CARGO_BIN_NAME"
            | "CARGO_PRIMARY_PACKAGE"
            | "OUT_DIR"
            | "SOURCE_DATE_EPOCH"
            | "RUSTC_BOOTSTRAP"
    ) || k.starts_with("CARGO_PKG_")
        || k.starts_with("CARGO_FEATURE_")
}
fn text(p: &Path) -> Result<&str> {
    p.to_str().ok_or_else(|| "non-UTF-8 path".into())
}
// The build system may pass either the configured spelling (e.g. a
// Homebrew symlink) or its canonical name to the compiler. Pin the actual
// directory at startup and expose both spellings of that same capability.
#[derive(Clone)]
struct Root {
    host: PathBuf,
    alias: Option<PathBuf>,
}
impl Root {
    fn new(dir: PathBuf) -> Result<Self> {
        let host = dir.canonicalize()?;
        if host.parent().is_none() {
            return Err("Refusing to preopen the filesystem root".into());
        }
        let clean = dir.components().all(|x| {
            matches!(
                x,
                std::path::Component::Normal(_) | std::path::Component::RootDir
            )
        });
        let alias = (clean && dir != host).then_some(dir);
        Ok(Self { host, alias })
    }
    fn mount(&self, wasi: &mut WasiCtxBuilder, access: FsPerms) -> Result<()> {
        wasi.preopened_dir(&self.host, text(&self.host)?, access)?;
        if let Some(alias) = &self.alias {
            wasi.preopened_dir(&self.host, text(alias)?, access)?;
        }
        Ok(())
    }
}
fn roots(name: &str) -> Result<Vec<Root>> {
    let mut dirs = Vec::new();
    if let Some(v) = env::var_os(name) {
        for dir in env::split_paths(&v) {
            if !dir.is_absolute() || !dir.is_dir() {
                return Err(format!(
                    "{name} requires existing absolute directories: {}",
                    dir.display()
                )
                .into());
            }
            dirs.push(Root::new(dir)?);
        }
    }
    Ok(dirs)
}
#[derive(Clone)]
struct Host {
    tools: PathBuf,
    engine: Engine,
    loaded: Arc<Mutex<BTreeMap<&'static str, Command>>>,
    sysroot: Arc<Mutex<bool>>,
    read: Vec<Root>,
    write: Vec<Root>,
}
impl Host {
    fn new() -> Result<Self> {
        let tools = env::var_os("WASM_TOOLCHAIN_ROOT")
            .map(PathBuf::from)
            .unwrap_or(env::current_exe()?.parent().unwrap().join("../compilers"))
            .canonicalize()
            .map_err(|e| {
                format!("Set WASM_TOOLCHAIN_ROOT to the extracted compiler packs ({e})")
            })?;
        let mut config = compiler_config(false);
        config.wasm_exceptions(true).cache(
            cache::open()
                .map_err(|e| eprintln!("JIT cache disabled: {e}"))
                .ok(),
        );
        let mut write = roots("WASM_TOOLCHAIN_WRITE")?;
        let cwd = env::current_dir()?.canonicalize()?;
        if cwd.parent().is_none() {
            return Err("Run from a project directory".into());
        }
        write.push(Root::new(cwd)?);
        Ok(Self {
            engine: Engine::new(&config)?,
            tools,
            loaded: Default::default(),
            sysroot: Default::default(),
            read: roots("WASM_TOOLCHAIN_READ")?,
            write,
        })
    }
    fn load(&mut self, name: &str) -> Result<Command> {
        let pin = match name {
            "clang" | "clang++" => &pins::CLANG,
            "wasm-ld" => &pins::WASM_LD,
            "rustc" => &pins::RUSTC,
            "wasm-opt" => &pins::WASM_OPT,
            "wasm-as" => &pins::WASM_AS,
            "llvm-ar" | "llvm-ranlib" => &pins::LLVM_AR,
            _ => return Err("unknown tool".into()),
        };
        let mut loaded = self.loaded.lock().map_err(|_| "driver lock unavailable")?;
        if let Some(m) = loaded.get(pin.file) {
            return Ok(m.clone());
        }
        let bytes = pin.verified(&self.tools)?;
        let module = Module::from_binary(&self.engine, &bytes)?;
        let mut linker: Linker<Job> = Linker::new(&self.engine);
        p1::add_to_linker_sync(&mut linker, |j| &mut j.wasi)?;
        for key in ["poll", "wait", "spawn"] {
            linker.func_wrap("psiserve_process", key, |_: i32, _: i32, _: i32| 52i32)?;
        }
        linker.func_wrap("psiserve_process", "kill", |_: i32| 52i32)?;
        let m = linker.instantiate_pre(&module)?;
        loaded.insert(pin.file, m.clone());
        if env::var_os("WASM_TOOLCHAIN_TRACE").is_some() {
            eprintln!("Loaded {}", pin.file)
        }
        Ok(m)
    }
    // This distribution ships the freestanding standard-library subset. Use
    // it only when rustc has not been given its own sysroot.
    fn rust_sysroot(&self) -> Result<PathBuf> {
        let mut slot = self
            .sysroot
            .lock()
            .map_err(|_| "sysroot lock unavailable")?;
        if !*slot {
            for pin in pins::SYSROOT {
                pin.verified(&self.tools)?;
            }
            *slot = true;
        }
        Ok(self.tools.join("rust/tools"))
    }
    fn run(&mut self, mut req: Request) -> Result<Reply> {
        let tmp = tempfile::tempdir()?;
        if plan::needs_plan(&req.args) {
            req.args.insert(1, "-###".into());
            let input = std::mem::take(&mut req.input);
            let plan = self.invoke(&mut req, tmp.path())?;
            if plan.code != 0 {
                return Ok(plan);
            }
            req.input = input;
            req.args.remove(1);
            let steps = plan::steps(&plan.err)?;
            if !steps.is_empty() {
                let mut reply = Reply {
                    code: 0,
                    out: vec![],
                    err: plan::diagnostics(&plan.err, req.args.iter().any(|a| a == "-v"))?,
                };
                for args in steps {
                    req.args = args;
                    let step = self.invoke(&mut req, tmp.path())?;
                    if reply.out.len() + step.out.len() > CAP
                        || reply.err.len() + step.err.len() > CAP
                    {
                        return Err("driver output too large".into());
                    }
                    reply.out.extend(step.out);
                    reply.err.extend(step.err);
                    reply.code = step.code;
                    if reply.code != 0 {
                        break;
                    }
                }
                return Ok(reply);
            }
        }
        self.invoke(&mut req, tmp.path())
    }
    fn invoke(&mut self, req: &mut Request, tmp: &Path) -> Result<Reply> {
        let cwd = req.cwd.canonicalize()?;
        if !self.write.iter().any(|r| cwd.starts_with(&r.host)) {
            return Err("Working directory outside helper's writable roots".into());
        }
        let name = req.args.first().ok_or("No driver")?.as_str();
        let module = self.load(name)?;

        let out = MemoryOutputPipe::new(CAP);
        let err = MemoryOutputPipe::new(CAP);
        let mut w = WasiCtxBuilder::new();
        let builtin = name == "rustc"
            && !req
                .args
                .iter()
                .any(|arg| arg == "--sysroot" || arg.starts_with("--sysroot="));
        if builtin {
            w.preopened_dir(
                self.rust_sysroot()?,
                "/sysroot/lib/rustlib/wasm32-wasip1/lib",
                FsPerms::ReadOnly,
            )?;
            w.env("RUST_SYSROOT", "/sysroot");
        }
        let input = if plan::reads_stdin(&req.args) {
            std::mem::take(&mut req.input)
        } else {
            Vec::new()
        };
        let path = text(&cwd)?;
        if builtin {
            w.arg(&req.args[0])
                .arg("--sysroot=/sysroot")
                .args(&req.args[1..]);
        } else {
            w.args(&req.args);
        }
        w.envs(&[
            ("PWD", path),
            ("PSISERVE_WASM_CWD", path),
            ("HOME", "/tmp"),
            ("TMPDIR", "/tmp"),
            ("LANG", "C"),
            ("BINARYEN_CORES", "1"),
        ])
        .allow_blocking_current_thread(true)
        .allow_ip_name_lookup(false)
        .allow_tcp(false)
        .allow_udp(false)
        .stdout(out.clone())
        .stderr(err.clone())
        .stdin(MemoryInputPipe::new(input));
        for (k, v) in &req.env {
            if allowed_env(k) {
                w.env(k, v);
            }
        }
        w.preopened_dir(&cwd, ".", FsPerms::ReadWrite)?;
        for root in &self.read {
            root.mount(&mut w, FsPerms::ReadOnly)?;
        }
        for root in &self.write {
            root.mount(&mut w, FsPerms::ReadWrite)?;
        }
        w.preopened_dir(tmp, "/tmp", FsPerms::ReadWrite)?;
        let mut wasi = w.build_p1();
        if matches!(name, "clang" | "clang++") {
            wasi.use_compiler_file_ids();
        }
        let result = Budget::new(Policy::default()).invoke(&module, wasi, None);
        let mut reply = Reply {
            code: 0,
            out: out.contents().to_vec(),
            err: err.contents().to_vec(),
        };
        if let Err(e) = result {
            if let Some(I32Exit(code)) = e.downcast_ref::<I32Exit>() {
                reply.code = *code
            } else {
                reply.code = 1;
                writeln!(reply.err, "{name}: {e:#}")?
            }
        }
        Ok(reply)
    }
}
pub fn dispatch() -> Result<Option<i32>> {
    let mut args = env::args_os()
        .map(|s| {
            s.into_string()
                .map_err(|_| "driver arguments must be valid UTF-8")
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let exe = Path::new(&args[0])
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_owned();
    if !NAMES.contains(&exe.as_str()) && args.get(1).is_some_and(|s| s == "--help" || s == "-h") {
        println!(
            "{}\n\nCompiler commands: {}\nRun a named command directly, or use wasm-toolchain COMMAND ARGS...\nResident helper: wasm-toolchain serve PRIVATE_SOCKET\nSee DRIVERS.md for workspace access and helper setup.",
            crate::USAGE,
            NAMES.join(", ")
        );
        return Ok(Some(0));
    }
    if NAMES.contains(&exe.as_str()) {
        args[0] = exe
    } else if args.get(1).is_some_and(|s| s == "serve") {
        if args.len() != 3 {
            return Err("Usage: wasm-toolchain serve /private/path/socket".into());
        }
        ipc::serve(Path::new(&args[2]), Host::new()?)?;
        return Ok(Some(0));
    } else if args.get(1).is_some_and(|s| NAMES.contains(&s.as_str())) {
        args.remove(0);
    } else {
        return Ok(None);
    }
    let mut input = Vec::new();
    if plan::reads_stdin(&args) {
        io::stdin().take(CAP as u64 + 1).read_to_end(&mut input)?;
        if input.len() > CAP {
            return Err("compiler stdin exceeds 32 MiB".into());
        }
    }
    let req = Request {
        cwd: env::current_dir()?,
        args,
        input,
        env: env::vars_os()
            .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
            .filter(|(k, _)| allowed_env(k))
            .collect(),
    };
    let reply = if let Some(path) = env::var_os("WASM_TOOLCHAIN_SOCKET") {
        ipc::client(Path::new(&path), req)?
    } else {
        Host::new()?.run(req)?
    };
    io::stdout().write_all(&reply.out)?;
    io::stderr().write_all(&reply.err)?;
    Ok(Some(reply.code))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mounts_keep_the_configured_name_and_resolve_the_target_once() -> Result<()> {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir()?;
        let target = dir.path().join("modules C++");
        let alias = dir.path().join("cmake");
        fs::create_dir(&target)?;
        symlink(&target, &alias)?;
        let root = Root::new(alias.clone())?;
        fs::remove_file(&alias)?;
        symlink("/", &alias)?;
        assert_eq!(root.host, target.canonicalize()?);
        assert_eq!(root.alias.as_ref(), Some(&alias));
        assert!(Root::new(alias).is_err());
        root.mount(&mut WasiCtxBuilder::new(), FsPerms::ReadOnly)?;
        Ok(())
    }
}
