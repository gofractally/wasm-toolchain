#!/usr/bin/env python3
"""Collect the locked wasm-toolchain executable's notices. Release maintainers only."""
import argparse
import hashlib
import html
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tomllib

NATIVE = Path(__file__).resolve().parents[1] / "native"
TARGETS = ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu"]
LICENSE = re.compile(r"^(?:UNLICENSE|LICEN[CS]E|NOTICE|COPYING|COPYRIGHT|PATENTS)(?:$|[-_.])", re.I)

# LICENSE in wasm-tools at wast 35.0.2's commit 61b23615e3784c6e1aad8904e3832bb55ce9356e
# is identical to the Wasmtime workspace's Apache-2.0 WITH LLVM-exception text.
LLVM_LICENSE = "268872b9816f90fd8e85db5a28d33f8150ebb8dd016653fb39ef1f94f2686bc5"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def command(*args):
    return subprocess.check_output(args, cwd=NATIVE, text=True)


def target_packages(target, offline):
    args = ["--locked", "--target", target, "--edges", "normal,build",
            "--prefix", "none", "--format", "{p}"]
    tree = command("cargo", "tree", *offline, *args)
    selected = {tuple(line.split()[:2]) for line in tree.splitlines()}
    info = command("cargo", "metadata", *offline, "--locked",
                   "--format-version", "1", "--filter-platform", target)
    for p in json.loads(info)["packages"]:
        key = (p["name"], "v" + p["version"])
        if key in selected:
            selected.remove(key)
            if p["source"]:
                yield p
            elif p["name"] != "wasm-toolchain":
                raise ValueError(f"Review local dependency {key}")
    if selected:
        raise ValueError(f"Unresolved dependencies: {sorted(selected)}")


def crate_texts(p, checksum):
    root = Path(p["manifest_path"]).parent
    archive = root.parents[2] / "cache" / root.parent.name / (root.name + ".crate")
    if sha(archive.read_bytes()) != checksum:
        raise ValueError(f"Source archive does not match Cargo.lock: {archive}")
    nested = {"zstd/lib/dictBuilder/divsufsort.h", "zstd/lib/common/xxhash.h"}
    required = nested | {"LICENSE", "LICENSE.BSD-2-Clause", "LICENSE.BSD-3-Clause", "zstd/LICENSE"}
    # Read the archive directly, without extracting paths from a dependency.
    with tarfile.open(archive, mode="r|gz") as tar:
        for member in tar:
            if not member.isfile():
                continue
            path = Path(member.name).relative_to(root.name)
            if p["name"] == "zstd-sys":
                required.discard(path.as_posix())
                # Use Zstandard's BSD option. Retain the additional notices
                # embedded in the bundled C sources and the legacy BSD terms.
                if path.as_posix() == "zstd/COPYING":
                    continue
                if path.as_posix() in nested:
                    header, end, _ = tar.extractfile(member).read().decode("utf8").partition("*/")
                    if not end or "Copyright" not in header:
                        raise ValueError(f"Review Zstandard notice at {path}")
                    yield header + end
            if LICENSE.match(path.name) and path.suffix not in (".rs", ".cc", ".h"):
                yield tar.extractfile(member).read().decode("utf8")
    if p["name"] == "zstd-sys" and required:
        raise ValueError(f"Missing Zstandard notices: {sorted(required)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--target", action="append", choices=TARGETS)
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    targets = sorted(set(args.target or TARGETS))
    offline = ["--offline"] if args.offline else []
    lock = (NATIVE / "Cargo.lock").read_bytes()
    checksums = {(p["name"], p["version"]): p["checksum"]
                 for p in tomllib.loads(lock.decode())["package"] if "checksum" in p}
    crates = {(p["name"], p["version"]): p
              for target in targets for p in target_packages(target, offline)}
    rust = command("rustc", "--version").strip()
    docs = Path(command("rustc", "--print", "sysroot").strip()) / "share/doc/rust"
    texts = {}

    def add(text):
        text = text.replace("\r\n", "\n").strip()
        if not text:
            raise ValueError("Empty license")
        return texts.setdefault(text, len(texts) + 1)

    lines = [
        "Native wasm-toolchain runner • third-party notices",
        "Targets: " + ", ".join(targets),
        f"Cargo.lock SHA-256: {sha(lock)}", rust,
        "The inventory includes build dependencies and supplementary notices.",
        "License choices and attribution remain with each upstream project.",
        "Each source URL below provides the exact unmodified Cargo source archive.",
        "The unmodified MPL-2.0 source for option-ext is available at its URL below.",
        "The bundled Zstandard C library uses its BSD licensing option.",
        "", "Cargo sources and notice references", "",
    ]
    rows = {}
    llvm = None
    for key, package in sorted(crates.items()):
        refs = set()
        for text in crate_texts(package, checksums[key]):
            ref = add(text)
            refs.add(ref)
            if sha(text.encode()) == LLVM_LICENSE:
                llvm = ref
        rows[key] = refs
    for key, package in sorted(crates.items()):
        name, version = key
        notices = rows[key]
        # Workspace members sometimes omit the shared text from their crates.
        if not notices and package["license"] == "Apache-2.0 WITH LLVM-exception" and llvm:
            if name.startswith(("cranelift-", "wasmtime-", "pulley-")) or key == ("wast", "35.0.2"):
                notices.add(llvm)
        if not notices:
            raise ValueError(f"Review missing attribution for {name} {version}")
        url = f"https://static.crates.io/crates/{name}/{name}-{version}.crate"
        ids = ", ".join(map(str, sorted(notices)))
        lines.extend([f"{name} {version}   {package['license']}   [{ids}]",
                      url, "SHA-256 " + checksums[key], ""])
    lines.append("Notice texts")
    for text, i in texts.items():
        lines.extend(["", f"---------- [{i}] ----------", text])
    lines.extend(["", "Rust Standard Library", ""])
    for name in ["MIT.txt", "Apache-2.0.txt"]:
        lines.append((docs / "licenses" / name).read_text(encoding="utf8"))
    body = (docs / "COPYRIGHT-library.html").read_text(encoding="utf8")
    plain = html.unescape(re.sub(r"<[^>]+>", "", body))
    lines.append(re.sub(r"\n(?: *\n)+", "\n\n", plain))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(("\n".join(lines) + "\n").encode())
    print(f"{len(crates)} Cargo packages, {len(texts)} notice texts, {sha(args.output.read_bytes())}")


if __name__ == "__main__":
    main()
