use super::*;
use std::os::unix::{
    fs::MetadataExt,
    net::{UnixListener, UnixStream},
};
fn private(path: &Path) -> Result<()> {
    if !path.is_absolute() {
        return Err("Expected absolute socket path".into());
    }
    let p = path.parent().ok_or("Expected a socket directory")?;
    let m = fs::symlink_metadata(p)?;
    if !m.is_dir() || m.mode() & 0o077 != 0 || m.uid() != rustix::process::geteuid().as_raw() {
        return Err("Use a private socket directory owned by you (mode 0700)".into());
    }
    Ok(())
}
fn send(s: &mut UnixStream, b: &[u8]) -> Result<()> {
    if b.len() > CAP {
        return Err("oversized compiler message".into());
    }
    s.write_all(&(b.len() as u32).to_le_bytes())?;
    s.write_all(b)?;
    Ok(())
}
fn recv(s: &mut UnixStream) -> Result<Vec<u8>> {
    let mut len = [0; 4];
    s.read_exact(&mut len)?;
    let n = u32::from_le_bytes(len) as usize;
    if n > CAP {
        return Err("oversized compiler message".into());
    }
    let mut bytes = vec![0; n];
    s.read_exact(&mut bytes)?;
    Ok(bytes)
}
fn request(s: &mut UnixStream) -> Result<Request> {
    let bytes = recv(s)?;
    if bytes.len() > 4 << 20 || bytes.iter().filter(|&&c| c == 0).count() > 131071 {
        return Err("argument list too long".into());
    }
    let fields = std::str::from_utf8(&bytes)?.split('\0').collect::<Vec<_>>();
    if fields.len() < 4 || fields.len() > 131072 || fields[0] != "WT1" {
        return Err("Invalid compiler request".into());
    }
    let n = fields[2].parse::<usize>()?;
    if n == 0 || n > fields.len() - 3 {
        return Err("Invalid argument count".into());
    }
    let args = fields[3..3 + n].iter().map(|s| s.to_string()).collect();
    let env = fields[3 + n..]
        .iter()
        .filter_map(|s| s.split_once('='))
        .map(|(k, v)| (k.into(), v.into()))
        .collect();
    Ok(Request {
        cwd: fields[1].into(),
        args,
        env,
        input: recv(s)?,
    })
}
pub(super) fn client(path: &Path, req: Request) -> Result<Reply> {
    private(path)?;
    let mut s = UnixStream::connect(path)?;
    let mut fields = vec![
        "WT1".to_string(),
        text(&req.cwd)?.into(),
        req.args.len().to_string(),
    ];
    fields.extend(req.args);
    fields.extend(req.env.into_iter().map(|(k, v)| format!("{k}={v}")));
    send(&mut s, fields.join("\0").as_bytes())?;
    send(&mut s, &req.input)?;
    let mut code = [0; 4];
    s.read_exact(&mut code)?;
    Ok(Reply {
        code: i32::from_le_bytes(code),
        out: recv(&mut s)?,
        err: recv(&mut s)?,
    })
}
pub(super) fn serve(path: &Path, host: Host) -> Result<()> {
    private(path)?;
    let jobs = env::var("WASM_TOOLCHAIN_JOBS")
        .unwrap_or_else(|_| "2".into())
        .parse::<usize>()?;
    if !(1..=64).contains(&jobs) {
        return Err("WASM_TOOLCHAIN_JOBS must be 1 to 64".into());
    }
    let listener = UnixListener::bind(path)?;
    eprintln!("Ready {}", path.display());
    for _ in 1..jobs {
        let socket = listener.try_clone()?;
        let worker = host.clone();
        std::thread::spawn(move || {
            if let Err(e) = serve_loop(socket, worker) {
                eprintln!("helper worker stopped: {e}")
            }
        });
    }
    serve_loop(listener, host)
}
fn serve_loop(listener: UnixListener, mut host: Host) -> Result<()> {
    for stream in listener.incoming() {
        let mut s = stream?;
        s.set_read_timeout(Some(Duration::from_secs(10)))?;
        s.set_write_timeout(Some(Duration::from_secs(30)))?;
        let reply = request(&mut s)
            .and_then(|q| host.run(q))
            .unwrap_or_else(|e| Reply {
                code: 1,
                out: vec![],
                err: format!("wasm-toolchain: {e}\n").into_bytes(),
            });
        if s.write_all(&reply.code.to_le_bytes()).is_ok() && send(&mut s, &reply.out).is_ok() {
            let _ = send(&mut s, &reply.err);
        }
    }
    Ok(())
}
