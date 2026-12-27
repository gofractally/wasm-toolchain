"""Produce order-stable portable archives with fixed times, modes and ownership."""
from hashlib import sha256
from pathlib import Path
import io, json, os, stat, tarfile, re

def digest(path):
    h=sha256()
    with path.open('rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''): h.update(b)
    return h.hexdigest()

def write_json(path,data):
    path.write_text(json.dumps(data,indent=2,sort_keys=True)+'\n',encoding='utf-8')

def archive(root,paths,out):
    # Use short canonical numeric fields independent of local uid and file mode.
    paths=sorted(paths)
    if not paths or len(set(paths))!=len(paths): raise ValueError('Bad file inventory')
    size=0
    with tarfile.open(out,'x:xz',format=tarfile.PAX_FORMAT,preset=2) as t:
        for rel in paths:
            p=root/rel
            mode=p.lstat().st_mode
            if not stat.S_ISREG(mode) or not p.resolve().is_relative_to(root.resolve()):
                raise ValueError('Bad archive input '+rel)
            b=p.read_bytes()
            if re.search(rb'/Users/(?!runner/)[A-Za-z0-9_.-]+/|/home/[^/\x00 ]+/(?:[.]cargo|[.]rustup|[.]ssh)/|-----BEGIN [A-Z ]*PRIVATE KEY-----|gh[pousr]_[a-zA-Z0-9]{32,}|github_pat_[A-Za-z0-9_]{50,}',b):
                raise ValueError('Review nonportable input '+rel)
            info=tarfile.TarInfo(rel)
            info.mtime=946684800
            info.mode=0o755 if mode & 0o111 and not rel.endswith('.wasm') else 0o644
            info.size=len(b)
            t.addfile(info,io.BytesIO(b))
            size+=info.size
    return dict(name=out.name,bytes=out.stat().st_size,sha256=digest(out),files=len(paths),expanded=size)
