//! Process and filesystem limits. The supervising CLI owns all temporary
//! directories and the staged output, even if a limit stops the worker.
use crate::limits;
use anyhow::{Context, Result, bail, ensure};
use rustix::fs::{AtFlags, Dir, FileType, Mode, OFlags, open, openat, statat};
use std::{
    env,
    fs::{self, File},
    io,
    os::unix::fs::PermissionsExt,
    path::Path,
    process::{Command, Stdio},
};

#[derive(Default, Debug, Clone, Copy)]
pub struct Policy {
    pub memory: Option<u64>,
    pub disk: Option<u64>,
    pub cpu: Option<u64>,
    pub gas: Option<u64>,
    pub measure: bool,
}

fn positive(raw: &str) -> Result<u64> {
    ensure!(
        !raw.is_empty() && raw.bytes().all(|x| x.is_ascii_digit()),
        "expected a positive integer"
    );
    let n = raw.parse::<u64>()?;
    ensure!(n > 0, "expected a positive limit");
    Ok(n)
}

fn bytes(raw: &str) -> Result<u64> {
    let (n, suffix) = raw.split_at(raw.bytes().take_while(u8::is_ascii_digit).count());
    let factor = match suffix.to_ascii_lowercase().as_str() {
        "" | "b" => 1,
        "k" | "kib" => 1 << 10,
        "m" | "mib" => 1 << 20,
        "g" | "gib" => 1 << 30,
        "kb" => 1_000,
        "mb" => 1_000_000,
        "gb" => 1_000_000_000,
        _ => bail!("expected bytes or KiB, MiB, GiB"),
    };
    positive(n)?
        .checked_mul(factor)
        .context("byte limit overflow")
}

impl Policy {
    pub fn set(&mut self, key: &str, value: &str) -> Result<()> {
        let (slot, amount) = match key {
            "--max-memory" | "--max-mem" => (&mut self.memory, bytes(value)?),
            "--max-disk" => (&mut self.disk, bytes(value)?),
            "--max-cpu" => (&mut self.cpu, positive(value)?),
            "--gas-limit" => (&mut self.gas, positive(value)?),
            _ => bail!("unknown limit {key}"),
        };
        ensure!(slot.is_none(), "duplicate limit {key}");
        *slot = Some(amount);
        Ok(())
    }

    pub fn defaults(&mut self) {
        self.memory.get_or_insert(8 << 30);
        self.disk.get_or_insert(2 << 30);
        self.cpu.get_or_insert(600);
    }

    pub fn metered(self) -> bool {
        self.measure || self.gas.is_some()
    }

    pub fn guarded(self) -> bool {
        self.memory.is_some() || self.cpu.is_some() || self.disk.is_some()
    }

    pub fn activate(self) -> Result<()> {
        limits::enforce(self.cpu, self.memory)?;
        if let Some(disk) = self.disk {
            // Bound each file inside the kernel. The post-WASI checks apply
            // the aggregate budget before any subsequent guest instruction.
            // SAFETY: pass valid storage for both calls, in the worker only.
            unsafe {
                let mut limit: libc::rlimit = std::mem::zeroed();
                if libc::getrlimit(libc::RLIMIT_FSIZE, &mut limit) != 0 {
                    return Err(io::Error::last_os_error().into());
                }
                limit.rlim_cur = limit.rlim_cur.min(disk);
                if libc::setrlimit(libc::RLIMIT_FSIZE, &limit) != 0 {
                    return Err(io::Error::last_os_error().into());
                }
            }
        }
        Ok(())
    }

    pub fn check_process(self) -> Result<()> {
        let (cpu, peak) = limits::usage()?;
        ensure!(
            self.cpu.is_none_or(|n| cpu < n as f64),
            "process CPU time limit exceeded"
        );
        ensure!(
            self.memory.is_none_or(|n| peak <= n),
            "process memory limit exceeded"
        );
        Ok(())
    }

    pub fn check_disk(self, bytes: u64) -> Result<()> {
        if let Some(cap) = self.disk {
            ensure!(bytes <= cap, "disk limit exceeded ({bytes} > {cap} bytes)");
        }
        Ok(())
    }

    pub fn supervise(self, staged: &File) -> Result<()> {
        let scratch = tempfile::Builder::new()
            .prefix("wasm-toolchain-guard-")
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir()?;
        // The compiler cannot address the parent's output handle. WASI has
        // its own stdout sink and only sees a per-build subdirectory.
        let mut child = Command::new(env::current_exe()?)
            .arg("--build-worker")
            .args(env::args_os().skip(1))
            .env("TMPDIR", scratch.path())
            .stdin(Stdio::null())
            .stdout(staged.try_clone()?)
            // A caller may redirect stderr to a log file. Keep diagnostics
            // outside the worker's RLIMIT_FSIZE and stream without buffering.
            .stderr(Stdio::piped())
            .spawn()?;
        let mut diagnostics = child.stderr.take().expect("piped stderr");
        if let Err(error) = io::copy(&mut diagnostics, &mut io::stderr().lock()) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error.into());
        }
        let status = child.wait()?;
        scratch.close().context("cannot clean compiler scratch")?;
        if !status.success() {
            use std::os::unix::process::ExitStatusExt;
            if status.signal() == Some(libc::SIGXFSZ) {
                bail!("disk limit exceeded while writing compiler file");
            }
            bail!("compiler worker stopped ({status})");
        }
        self.check_disk(staged.metadata()?.len())
    }
}

const DIR: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::CLOEXEC)
    .union(OFlags::NOFOLLOW);

/// The pinned commands run synchronously. Walk only their own small directory
/// after writes, while guest execution is suspended. Never follow links.
#[derive(Clone)]
pub struct Scratch {
    root: std::sync::Arc<File>,
    cap: u64,
}

impl Scratch {
    pub fn new(path: &Path, cap: u64) -> Result<Self> {
        Ok(Self {
            root: std::sync::Arc::new(open(path, DIR, Mode::empty())?.into()),
            cap,
        })
    }

    pub fn check(&self) -> Result<u64> {
        fn inspect(dir: &File, left: &mut u64, depth: usize) -> Result<()> {
            ensure!(depth <= 32, "excessive compiler scratch nesting");
            for entry in Dir::read_from(dir)? {
                let entry = entry?;
                let name = entry.file_name();
                if matches!(name.to_bytes(), b"." | b"..") {
                    continue;
                }
                let stat = statat(dir, name, AtFlags::SYMLINK_NOFOLLOW)?;
                match FileType::from_raw_mode(stat.st_mode) {
                    FileType::Directory => {
                        let child = openat(dir, name, DIR, Mode::empty())?;
                        inspect(&child.into(), left, depth + 1)?;
                    }
                    // rustc briefly hard-links its own files inside this preopen.
                    // Charge every name conservatively. Never follow symlinks.
                    FileType::RegularFile => {
                        *left = left
                            .checked_sub(u64::try_from(stat.st_size)?)
                            .context("disk limit exceeded in compiler scratch")?;
                    }
                    _ => bail!("unexpected symlink or special file in compiler scratch: {name:?}"),
                }
            }
            Ok(())
        }
        let mut left = self.cap;
        inspect(&self.root, &mut left, 0)?;
        Ok(self.cap - left)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_are_independent_and_override_sandbox() -> Result<()> {
        let mut p = Policy::default();
        p.set("--gas-limit", "123")?;
        assert!(p.metered() && !p.guarded());
        p.set("--max-mem", "1GiB")?;
        assert!(p.set("--max-memory", "10").is_err());
        p.defaults();
        assert_eq!(
            (p.memory, p.disk, p.cpu, p.gas),
            (Some(1 << 30), Some(2 << 30), Some(600), Some(123))
        );
        assert_eq!(bytes("20MiB")?, 20 << 20);
        assert_eq!(bytes("8KiB")?, 8192);
        for raw in ["", "0", "-1", "10s", "0.5GiB", "18446744073709551615G"] {
            assert!(bytes(raw).is_err());
        }
        Ok(())
    }

    #[test]
    fn checks_combined_live_size_and_rejects_links() -> Result<()> {
        let root = tempfile::tempdir()?;
        let budget = Scratch::new(root.path(), 8)?;
        fs::create_dir(root.path().join("work"))?;
        fs::write(root.path().join("work/a"), b"aaaa")?;
        fs::write(root.path().join("b"), b"bbbb")?;
        assert_eq!(budget.check()?, 8);
        fs::write(root.path().join("b"), b"bbbbb")?;
        assert!(budget.check().is_err());
        fs::remove_file(root.path().join("b"))?;
        assert_eq!(budget.check()?, 4);
        std::os::unix::fs::symlink("work/a", root.path().join("link"))?;
        assert!(budget.check().is_err());
        Ok(())
    }
}
