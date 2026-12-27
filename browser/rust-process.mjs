// The bundled Rust standard library imports psiserve_process for Command.
// Build scripts may probe the same Wasm rustc. No other executables, inherited
// file handles or nested spawning are available. A probe with piped input runs
// synchronously on the first read or wait, once its input has been written.
import {executeSync} from './runtime.mjs';

const pipe = 0xffffffff, discard = pipe - 1;
const invalid = 28, badFd = 8, missing = 44;
const limit = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true});

function request(buffer, start, size) {
  if (size > limit) throw Error('Oversized probe request');
  const data = new DataView(buffer, start, size);
  let cursor = 0;
  function number() {
    const value = data.getUint32(cursor, true);
    cursor += 4;
    return value;
  }
  function string() {
    const length = number();
    if (cursor + length > size) throw Error('Invalid probe string');
    const s = decoder.decode(new Uint8Array(buffer, start + cursor, length));
    cursor += length;
    if (s.includes('\0')) throw Error('Invalid probe string');
    return s;
  }
  function list() {
    const count = number();
    if (count > 65536) throw Error('Too many probe arguments');
    return Array.from({length: count}, string);
  }
  if (number() !== 1) throw Error('Unknown probe ABI');
  const args = list();
  const env = Object.create(null);
  for (const item of list()) {
    const i = item.indexOf('=');
    if (i < 1) throw Error('Invalid probe environment');
    env[item.slice(0, i)] = item.slice(i + 1);
  }
  const cwd = string();
  const streams = [number(), number(), number()];
  if (cursor !== size) throw Error('Invalid probe request');
  return {args, env, cwd, streams};
}

export function compilerProbes(rustc, base) {
  return (host, imports) => {
    const children = new Map();
    let next = 1;

    function run(job) {
      if (job.code !== undefined) return;
      const {args, env, cwd, streams, ports} = job;
      const dir = cwd.startsWith('/') ? cwd : base + '/' + cwd;
      if (!args.some(a => a === '--sysroot' || a.startsWith('--sysroot='))) {
        args.splice(1, 0, '--sysroot=/sysroot');
      }
      let result;
      try {
        result = executeSync(rustc, host.fs, args, {
          cwd: dir, env, stdin: ports[0].data, captureExit: true,
        });
      } catch (error) {
        // A negative feature probe can trap on an aborting Wasm compiler.
        result = {code: 1, stdout: '', stderr: error.message};
      }
      job.code = result.code;
      for (const [i, text] of [[1, result.stdout], [2, result.stderr]]) {
        if (streams[i] === discard) continue;
        const bytes = encoder.encode(text);
        if (streams[i] === pipe) ports[i].data = bytes;
        else {
          host._outputLeft -= bytes.length;
          if (host._outputLeft < 0) throw Error('WASI output limit exceeded');
          if (streams[i] === 1) host._bufOut('_outBuf', text, host._stdoutCb);
          else host._bufOut('_errBuf', text, host._stderrCb);
        }
      }
    }

    imports.psiserve_process = {
      spawn(ptr, size, result) {
        let job;
        try { job = request(host.memory.buffer, ptr >>> 0, size >>> 0); }
        catch { return invalid; }
        if (job.args[0] !== 'rustc') return missing;
        if (job.streams.some((fd, i) => fd !== pipe && fd !== discard &&
            (i === 0 ? fd !== 0 : fd !== 1 && fd !== 2))) return badFd;
        const id = next++;
        children.set(id, job);
        host._writeU32(result, id);
        job.ports = job.streams.map((stream, i) => {
          const port = {kind: 'probe', job, input: i === 0, data: new Uint8Array(), position: 0};
          const fd = stream === pipe ? host._allocFd() : pipe;
          if (fd !== pipe) host.fds.set(fd, port);
          host._writeU32(result + 4 * (i + 1), fd);
          return port;
        });
        if (job.streams[0] !== pipe) run(job);
        return 0;
      },
      wait(id, nohang, result) {
        const job = children.get(id);
        if (!job) return invalid;
        run(job);
        host._writeU32(result, 1);
        host._writeU32(result + 4, job.code);
        children.delete(id);
        return 0;
      },
      poll(out, err, result) {
        let ready = 0;
        for (const [fd, mask] of [[out, 1], [err, 2]]) {
          if ((fd >>> 0) === pipe) continue;
          const port = host.fds.get(fd);
          if (port?.kind !== 'probe' || port.input) return badFd;
          run(port.job);
          ready |= mask;
        }
        if (!ready) return invalid;
        host._writeU32(result, ready);
        return 0;
      },
      kill(id) {
        const job = children.get(id);
        if (!job || job.code !== undefined) return invalid;
        job.code = 137;
        return 0;
      },
    };

    const api = imports.wasi_snapshot_preview1;
    const {fd_read, fd_write} = api;
    api.fd_write = (fd, ptr, count, written) => {
      const port = host.fds.get(fd);
      if (port?.kind !== 'probe') return fd_write(fd, ptr, count, written);
      if (!port.input || port.job.code !== undefined) return badFd;
      const iovs = host._readIovs(ptr, count);
      if (iovs.reduce((n, v) => n + v.len, port.position) > limit) return invalid;
      const n = host._writeFile(port, port.position, iovs);
      port.position += n;
      host._writeU32(written, n);
      return 0;
    };
    api.fd_read = (fd, ptr, count, read) => {
      const port = host.fds.get(fd);
      if (port?.kind !== 'probe') return fd_read(fd, ptr, count, read);
      if (port.input) return badFd;
      run(port.job);
      const status = host._readIntoIovs(port.data, port.position, ptr, count, read);
      port.position += host._dv().getUint32(read, true);
      return status;
    };
  };
}
