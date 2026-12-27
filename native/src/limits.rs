//! Adapted from gofractally/psisdk native/src/limits.rs (MIT).
//! Process-wide budgets for the native CLI. Install once before starting
//! compiler workers. Both CPU time and resident memory include all threads.
use anyhow::{Context, Result, ensure};
use std::{io, mem, ptr, thread, time::Duration};

const CPU: &[u8] = b"wasm-toolchain: process CPU time limit exceeded\n";
const MEMORY: &[u8] = b"wasm-toolchain: process memory limit exceeded (peak RSS)\n";

/// Cumulative user + kernel CPU seconds and peak resident bytes.
pub fn usage() -> Result<(f64, u64)> {
    // SAFETY: getrusage writes to a live, correctly sized rusage structure.
    let mut r: libc::rusage = unsafe { mem::zeroed() };
    if unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut r) } != 0 {
        return Err(io::Error::last_os_error()).context("Cannot measure process resource usage");
    }
    let seconds = |t: libc::timeval| t.tv_sec as f64 + t.tv_usec as f64 / 1_000_000.0;
    // Darwin reports bytes. Linux reports KiB.
    let peak = u64::try_from(r.ru_maxrss).context("Invalid process peak RSS")?;
    #[cfg(target_os = "linux")]
    let peak = peak
        .checked_mul(1024)
        .context("Process peak RSS overflow")?;
    Ok((seconds(r.ru_utime) + seconds(r.ru_stime), peak))
}

// Also called from SIGXCPU. Use only async-signal-safe operations, without
// allocation, formatting, flushing or attempting to take Rust's stderr lock.
fn stop(message: &'static [u8], code: i32) -> ! {
    // SAFETY: message has static storage and a valid length.
    unsafe {
        libc::write(libc::STDERR_FILENO, message.as_ptr().cast(), message.len());
        libc::_exit(code);
    }
}

extern "C" fn cpu_exceeded(_: libc::c_int) {
    stop(CPU, 124)
}

fn cpu_limit(seconds: u64) -> Result<()> {
    ensure!(seconds < libc::RLIM_INFINITY, "Invalid CPU time limit");
    // SAFETY: both structures are initialized before passing them to libc.
    // The signal handler has process lifetime and the C signal-handler ABI.
    unsafe {
        let mut limit: libc::rlimit = mem::zeroed();
        if libc::getrlimit(libc::RLIMIT_CPU, &mut limit) != 0 {
            return Err(io::Error::last_os_error()).context("Cannot read process CPU limit");
        }
        let mut action: libc::sigaction = mem::zeroed();
        action.sa_sigaction = cpu_exceeded as *const () as libc::sighandler_t;
        libc::sigemptyset(&mut action.sa_mask);
        if libc::sigaction(libc::SIGXCPU, &action, ptr::null_mut()) != 0 {
            return Err(io::Error::last_os_error()).context("Cannot handle SIGXCPU");
        }
        // Preserve stricter inherited limits. Give SIGXCPU a chance to report
        // the failure before the hard limit takes effect.
        limit.rlim_cur = limit.rlim_cur.min(seconds);
        limit.rlim_max = limit.rlim_max.min(limit.rlim_cur + 1);
        if libc::setrlimit(libc::RLIMIT_CPU, &limit) != 0 {
            return Err(io::Error::last_os_error()).context("Cannot set process CPU limit");
        }
    }
    Ok(())
}

pub fn enforce(cpu_seconds: Option<u64>, max_memory_bytes: Option<u64>) -> Result<()> {
    if cpu_seconds.is_none() && max_memory_bytes.is_none() {
        return Ok(());
    }
    let (used, peak) = usage()?;
    if let Some(limit) = max_memory_bytes {
        ensure!(limit > 0, "The process memory limit must be positive");
        ensure!(
            peak <= limit,
            "Process memory limit exceeded at startup ({peak} > {limit} bytes)"
        );
    }
    if let Some(seconds) = cpu_seconds {
        ensure!(seconds > 0, "The CPU time limit must be positive");
        ensure!(
            used < seconds as f64,
            "Process CPU time limit exceeded at startup"
        );
        cpu_limit(seconds)?;
    }

    // Virtual address space includes large, uncommitted Wasmtime/V8
    // reservations. Sample the process RSS high-water mark instead. This
    // detects transient peaks but cannot prevent allocations between samples.
    thread::Builder::new()
        .name("wasm-limits".into())
        .spawn(move || {
            loop {
                let Ok((cpu, rss)) = usage() else {
                    stop(b"wasm-toolchain: process resource monitoring failed\n", 125);
                };
                if max_memory_bytes.is_some_and(|cap| rss > cap) {
                    stop(MEMORY, 125);
                }
                // Also cover inherited signal masks and parallel CPU bursts.
                if cpu_seconds.is_some_and(|cap| cpu >= cap as f64) {
                    stop(CPU, 124);
                }
                thread::sleep(Duration::from_millis(10));
            }
        })
        .context("Cannot start process resource monitor")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_process_usage() -> Result<()> {
        let before = usage()?;
        let mut buffer = vec![0u8; 2 << 20];
        for page in buffer.chunks_mut(4096) {
            page[0] = 1;
        }
        std::hint::black_box(&buffer);
        let after = usage()?;
        assert!(after.0 >= before.0 && after.1 >= before.1 && after.1 >= buffer.len() as u64);
        Ok(())
    }

    #[test]
    fn rejects_invalid_budgets_before_monitors_start() {
        assert!(enforce(None, None).is_ok());
        assert!(enforce(Some(0), None).is_err());
        assert!(enforce(None, Some(0)).is_err());
        assert!(enforce(None, Some(1)).is_err());
        assert!(enforce(Some(u64::MAX), None).is_err());
    }
}
