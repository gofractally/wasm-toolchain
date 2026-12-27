mod cache;
mod pins;
use sha2::{Digest, Sha256};
use std::{
    env,
    ffi::OsString,
    fs,
    io::{Read, Write},
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use wasmtime::{Engine, InstancePre, Linker, Module, Store};
use wasmtime_wasi::{
    FsPerms, I32Exit, WasiCtxBuilder,
    p1::{self, WasiP1Ctx},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
type Command = InstancePre<WasiP1Ctx>;
fn run(command: &Command, guest: &Path, argv: &[&str]) -> Result<Duration> {
    let mut builder = WasiCtxBuilder::new();
    builder
        .args(argv)
        .envs(&[
            ("LANG", "C"),
            ("PWD", "/work"),
            ("HOME", "/work"),
            ("TMPDIR", "/tmp"),
            ("SOURCE_DATE_EPOCH", "946684800"),
            ("BINARYEN_CORES", "1"),
            ("RUST_SYSROOT", "/sysroot"),
            ("PSISERVE_WASM_CWD", "/work"),
        ])
        .inherit_stderr()
        .allow_blocking_current_thread(true)
        .allow_ip_name_lookup(false)
        .allow_tcp(false)
        .allow_udp(false)
        .preopened_dir(guest, "/", FsPerms::ReadWrite)?;
    let mut store = Store::new(command.module().engine(), builder.build_p1());
    let instance = command.instantiate(&mut store)?;
    let start = instance.get_typed_func::<(), ()>(&mut store, "_start")?;
    let clock = Instant::now();
    let result = start.call(&mut store, ());
    let elapsed = clock.elapsed();
    if let Err(error) = result
        && !matches!(error.downcast_ref::<I32Exit>(), Some(I32Exit(0)))
    {
        return Err(error.into());
    }
    Ok(elapsed)
}
const MAX_BYTES: u64 = 64 << 20;
fn read(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !meta.is_file() || meta.len() > limit {
        return Err(format!(
            "expected a regular file within the size limit at {}",
            path.display()
        )
        .into());
    }
    let mut data = Vec::with_capacity(meta.len() as usize);
    fs::File::open(path)?
        .take(limit + 1)
        .read_to_end(&mut data)?;
    if data.len() as u64 > limit {
        return Err("file too large".into());
    }
    Ok(data)
}

impl pins::Input {
    fn verified(&self, tools: &Path) -> Result<Vec<u8>> {
        let bytes = read(&tools.join(self.file), self.size)?;
        if bytes.len() as u64 != self.size || format!("{:x}", Sha256::digest(&bytes)) != self.digest
        {
            return Err(format!("tool integrity check failed for {}", self.file).into());
        }
        Ok(bytes)
    }
}

struct Step {
    command: Command,
    args: &'static str,
}
struct Plan {
    source: &'static str,
    libraries: Vec<(&'static str, Vec<u8>)>,
    steps: Vec<Step>,
}

impl Plan {
    fn prepare(tools: &Path, ext: &str, cache: Option<wasmtime::Cache>) -> Result<Self> {
        let mut config = wasmtime::Config::new();
        // Binaryen 133 uses Wasm exceptions.
        config.wasm_exceptions(true).cache(cache);
        let engine = Engine::new(&config)?;
        let mut linker: Linker<WasiP1Ctx> = Linker::new(&engine);
        p1::add_to_linker_sync(&mut linker, |ctx| ctx)?;
        // Match the single-file browser host. Never spawn a host program.
        for name in ["poll", "wait", "spawn"] {
            linker.func_wrap("psiserve_process", name, |_: i32, _: i32, _: i32| 52i32)?;
        }
        linker.func_wrap("psiserve_process", "kill", |_: i32| 52i32)?;
        let step = |tool: &pins::Input, args| -> Result<Step> {
            let verified = tool.verified(tools)?;
            let module = Module::from_binary(&engine, &verified)?;
            Ok(Step {
                command: linker.instantiate_pre(&module)?,
                args,
            })
        };
        let mut libraries = vec![];
        let (source, steps) = match ext {
            "c" | "cpp" => {
                let (path, args) = if ext == "c" {
                    (
                        "main.c",
                        "clang --target=wasm32-unknown-unknown -std=c17 -ffreestanding -nostdinc -Werror=date-time -Os -flto=full -c /work/main.c -o /work/main.o",
                    )
                } else {
                    (
                        "main.cpp",
                        "clang++ --target=wasm32-unknown-unknown -std=c++20 -ffreestanding -fno-exceptions -fno-rtti -nostdinc -Werror=date-time -Os -flto=full -c /work/main.cpp -o /work/main.o",
                    )
                };
                (
                    path,
                    vec![
                        step(&pins::CLANG, args)?,
                        step(
                            &pins::WASM_LD,
                            "wasm-ld --threads=1 --no-entry --export-all --strip-all --lto-O2 /work/main.o -o /work/main.wasm",
                        )?,
                    ],
                )
            }
            "rs" => {
                for library in pins::SYSROOT {
                    let name = library
                        .file
                        .strip_prefix("rust/tools/")
                        .ok_or("invalid sysroot pin")?;
                    libraries.push((name, library.verified(tools)?));
                }
                (
                    "lib.rs",
                    vec![step(
                        &pins::RUSTC,
                        "rustc --sysroot /sysroot --target wasm32-wasip1 --edition 2021 --crate-type cdylib --color never -Cpanic=abort -Copt-level=z -Ccodegen-units=1 -Clinker-plugin-lto -Cstrip=symbols -Clink-arg=--lto-O2 -Clink-arg=--threads=1 -Clink-self-contained=no /work/lib.rs -o /work/main.wasm",
                    )?],
                )
            }
            "wasm" => (
                "input.wasm",
                vec![step(
                    &pins::WASM_OPT,
                    "wasm-opt /work/input.wasm -O2 --shrink-level=1 --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-simd --enable-wide-arithmetic --enable-multivalue -o /work/main.wasm",
                )?],
            ),
            _ => return Err("expected .cpp, .c, .rs or .wasm input".into()),
        };
        Ok(Self {
            source,
            libraries,
            steps,
        })
    }

    // Only compiled tools and immutable libraries survive between jobs.
    fn build(&self, input: &[u8]) -> Result<(Vec<u8>, Duration)> {
        let dir = tempfile::Builder::new()
            .prefix("wasm-toolchain-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir()?;
        let root = dir.path();
        let libs = root.join("sysroot/lib/rustlib/wasm32-wasip1/lib");
        fs::create_dir_all(&libs)?;
        fs::create_dir(root.join("tmp"))?;
        let work = root.join("work");
        fs::create_dir(&work)?;
        for (name, bytes) in &self.libraries {
            fs::write(libs.join(name), bytes)?;
        }
        fs::write(work.join(self.source), input)?;
        let mut guest = Duration::ZERO;
        for step in &self.steps {
            guest += run(
                &step.command,
                root,
                &step.args.split_whitespace().collect::<Vec<_>>(),
            )?;
        }
        let output = read(&work.join("main.wasm"), MAX_BYTES)?;
        wasmparser::Validator::new().validate_all(&output)?;
        Ok((output, guest))
    }
}

const USAGE: &str = "wasm-toolchain --tools DIR [--stats] [--no-cache] [--repeat N] INPUT.{cpp,c,rs,wasm} -o OUTPUT.wasm";

fn main() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let mut tools = None;
    let mut stats = false;
    let mut enable_cache = true;
    let mut repeat = 1usize;
    let mut files = Vec::<OsString>::new();
    while let Some(arg) = args.next() {
        match arg.to_str() {
            Some("--tools") => tools = Some(PathBuf::from(args.next().ok_or(USAGE)?)),
            Some("--stats") => stats = true,
            Some("--no-cache") => enable_cache = false,
            Some("--repeat") => {
                repeat = args
                    .next()
                    .and_then(|n| n.to_str()?.parse().ok())
                    .filter(|n| (1..=100).contains(n))
                    .ok_or("repeat must be between 1 and 100")?;
            }
            Some("--help" | "-h") => {
                println!("{USAGE}");
                return Ok(());
            }
            _ => files.push(arg),
        }
    }
    let [source, flag, output] = files.as_slice() else {
        return Err(USAGE.into());
    };
    if flag != "-o" {
        return Err(USAGE.into());
    }
    let tools = tools.ok_or(USAGE)?;
    let source = Path::new(source);
    let output = Path::new(output);
    if output.try_exists()? {
        return Err("output already exists".into());
    }
    let ext = source.extension().and_then(|e| e.to_str()).ok_or(USAGE)?;
    let bytes = read(source, MAX_BYTES)?;
    if ext == "wasm" {
        wasmparser::Validator::new().validate_all(&bytes)?;
    } else {
        std::str::from_utf8(&bytes)?;
    }
    let cache = if enable_cache {
        match cache::open() {
            Ok(cache) => Some(cache),
            Err(e) => {
                eprintln!("JIT cache disabled ({e})");
                None
            }
        }
    } else {
        None
    };
    let start = Instant::now();
    let plan = Plan::prepare(&tools, ext, cache.clone())?;
    if stats {
        if let Some(c) = cache {
            eprintln!(
                "jit hits={} misses={} prepare={:?} directory={}",
                c.cache_hits(),
                c.cache_misses(),
                start.elapsed(),
                c.directory().display()
            );
        } else {
            eprintln!("jit disk cache disabled prepare={:?}", start.elapsed());
        }
    }
    let mut result = None;
    for i in 1..=repeat {
        let start = Instant::now();
        let (wasm, guest) = plan.build(&bytes)?;
        if stats {
            eprintln!("build {i} elapsed={:?} guest={guest:?}", start.elapsed());
        }
        if result.as_ref().is_some_and(|first| first != &wasm) {
            return Err("repeated builds differed".into());
        }
        result = Some(wasm);
    }
    let wasm = result.ok_or("no output")?;
    let parent = output
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut staged = tempfile::NamedTempFile::new_in(parent)?;
    staged.write_all(&wasm)?;
    staged.persist_noclobber(output)?;
    println!("{} {} bytes", output.display(), wasm.len());
    Ok(())
}
