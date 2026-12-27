#!/usr/bin/env python3
"""Package an independently supplied compiler family. No network or compilation."""
import argparse, json, shutil, tempfile
from pathlib import Path
from archive import archive,digest,write_json
repo=Path(__file__).resolve().parents[1]

def pack(kind,inputs,dest):
    source={'rust':'rustc.wasm','optimizer':'wasm-opt.wasm','cpp':'clang.wasm'}[kind]
    binaries=[inputs/source]
    if kind=='cpp': binaries.append(inputs/'wasm-ld.wasm')
    if kind=='rust':
        for lib in ('core','compiler_builtins'):
            for ext in ('rlib','rmeta'):
                candidates=list(inputs.glob('lib'+lib+'-*.'+ext))
                if len(candidates)!=1: raise ValueError('Expected one '+lib+' '+ext)
                binaries+=candidates
    if any(f.is_symlink() or not f.is_file() for f in binaries): raise ValueError('Missing tool inputs')
    dest.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)/kind
        (root/'tools').mkdir(parents=True)
        shutil.copytree(repo/'src',root/'src')
        pins={}
        for p in binaries:
            if p.suffix=='.wasm' and p.read_bytes()[:8]!=b'\0asm\1\0\0\0':
                raise ValueError('Invalid Wasm input '+p.name)
            shutil.copyfile(p,root/'tools'/p.name)
            pins[p.name]={'sha256':digest(p),'bytes':p.stat().st_size}
        write_json(root/'inputs.json',pins)
        (root/'src/inputs.mjs').write_text('export const inputs = '+json.dumps(pins,sort_keys=True,indent=2)+';\n')
        for name in ('cli.mjs','LICENSE','NOTICE.md','README.md'):
            shutil.copyfile(repo/name,root/name)
        (root/'cli.mjs').chmod(0o755)
        shutil.copytree(repo/'examples',root/'examples')
        shutil.copytree(repo/'tests',root/'tests',ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
        notices=repo/'licenses/optimizer' if kind=='optimizer' else repo/'build'/kind/'licenses'
        if not notices.exists() or not list(notices.rglob('*')): raise RuntimeError('Missing notices')
        shutil.copytree(notices,root/'licenses')
        files=[p.relative_to(tmp).as_posix() for p in root.rglob('*') if p.is_file()]
        record = archive(Path(tmp),files,dest/('wasm-'+kind+'.tar.xz'))
        write_json(dest/(kind+'.json'),record)
        print(json.dumps(record))
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('kind',choices=['cpp','rust','optimizer'])
    p.add_argument('input',type=Path)
    p.add_argument('out',type=Path)
    a=p.parse_args()
    pack(a.kind,a.input,a.out)
