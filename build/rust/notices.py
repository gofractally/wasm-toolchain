#!/usr/bin/env python3
"""Recover package notices for target dependencies from the exact locked crate archives."""
import argparse
import hashlib
from pathlib import Path
import re
import tarfile
import tomllib
import urllib.request


def dependencies(native_build):
    names = set()
    for stage in ('stage1-std', 'stage2-rustc'):
        for dep in (native_build / stage / 'wasm32-wasip1').rglob('*.d'):
            names.update(re.findall(
                r'/registry/src/index\.crates\.io-[a-f0-9]+/([a-zA-Z0-9_.+-]+)',
                dep.read_text(errors="replace")))
    if not names:
        raise SystemExit(f'No WASI compiler dependency files under {native_build}')
    return names


def collect(root, names):
    registry = {}
    for lock in ('rust/Cargo.lock', 'rust/library/Cargo.lock'):
        for pkg in tomllib.loads((root / lock).read_text())['package']:
            if pkg.get("source") == "registry+https://github.com/rust-lang/crates.io-index":
                registry[pkg["name"] + "-" + pkg["version"]] = pkg
    notices = {}
    index = []
    for crate in sorted(names):
        pkg = registry[crate]
        url = f'https://static.crates.io/crates/{pkg["name"]}/{crate}.crate'
        cache = root / "home/.cargo/registry/cache"
        source = next(cache.glob(f"index.crates.io-*/{crate}.crate"), root / "inputs" / (crate + ".crate"))
        if not source.exists():
            with urllib.request.urlopen(url, timeout=60) as response:
                source.write_bytes(response.read())
        if hashlib.sha256(source.read_bytes()).hexdigest() != pkg["checksum"]:
            raise ValueError(f"Archive checksum mismatch for {crate}")
        with tarfile.open(source) as archive:
            metadata = tomllib.loads(archive.extractfile(f"{crate}/Cargo.toml").read().decode())['package']
            files = []
            for member in archive.getmembers():
                if not member.isfile():
                    continue
                file = Path(member.name)
                if not file.name.lower().startswith(("license", "licence", "notice", "copyright", "copying")):
                    continue
                if file.suffix.lower() in ('.rs', '.py', '.toml', '.js', '.json'):
                    continue
                text = archive.extractfile(member).read().decode(errors="replace").strip()
                if not text:
                    continue
                ref = notices.setdefault(text, [])
                ref.append(member.name)
                files.append(file.name)
            code = metadata.get('license', metadata.get('license-file', ''))
            info = f"{crate}  {code}\n  {url}\n  SHA-256 {pkg['checksum']}"
            if not files:
                info += "\n  No separate license file in archive."
                print(f"{crate}: {code}")
            if metadata.get("authors"):
                info += '\n  ' + ', '.join(metadata["authors"])
            index.append(info)
    header = ("Registry dependencies observed in the Rust WASI compiler and standard library builds.\n"
              "The archives are verified using the Rust compiler and library Cargo.lock files.\n"
              "Some licenses apply to build inputs only. Identical notices are grouped below.")
    details = ['\n'.join(sorted(entries)) + '\n\n' + text for text, entries in notices.items()]
    return '\n\n'.join([header, *index, *details]) + '\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work', type=Path)
    parser.add_argument('--list', type=Path, help='Existing crate name-version inventory')
    args = parser.parse_args()
    work = args.work
    names = (set(args.list.read_text().splitlines()) if args.list else
             dependencies(work / "build/native-build/x86_64-unknown-linux-gnu"))
    content = collect(work, names)
    (work / 'rust-dependencies.txt').write_text(content)
    print(f"Collected {len(names)} crate records")


if __name__ == '__main__':
    main()
