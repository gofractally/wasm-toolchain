#!/usr/bin/env python3
"""Verify the two final links from an existing trusted build's objects and archives."""

from pathlib import Path
import argparse
import shlex
import subprocess


def relink(root, dest):
    recipe = Path(__file__).resolve().parent
    build = root / "out"
    env = {
        "HOME": str(root),
        "PATH": "/usr/bin:/bin",
        "SOURCE_DATE_EPOCH": "946684800",
        "LANG": "C",
        "LC_ALL": "C",
        "TZ": "UTC",
        "ZERO_AR_DATE": "1",
    }
    dest.mkdir(parents=True, exist_ok=False)
    (dest / "bin").mkdir()
    for executable in ("clang-22", "lld"):
        target = "bin/" + executable
        record = subprocess.check_output(
            ["ninja", "-C", build, "-t", "commands", "-s", target], text=True, env=env
        )
        # CMake adds post-link symlink commands. Do not execute them or use a shell.
        argv = shlex.split(record)
        if argv[:3] != [":", "&&", str(root / "wasi/bin/clang++")]:
            raise ValueError("Unexpected CMake link command")
        argv = argv[2 : argv.index("&&", 2)]
        out = argv.index("-o") + 1
        if argv[out] != target:
            raise ValueError("Unexpected linker output")
        argv[out] = str(dest / target)
        if "--no-wasm-opt" not in argv:
            argv.append("--no-wasm-opt")
        subprocess.run(argv, check=True, cwd=build, env=env)
        subprocess.run(["cmp", "--", build / target, dest / target], check=True, env=env)

    subprocess.run(["bash", recipe / "optimize.sh", dest], check=True, cwd=root, env=env)
    for name in ("clang.wasm", "wasm-ld.wasm"):
        path = "release/" + name
        subprocess.run(["cmp", "--", build / path, dest / path], check=True, env=env)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trusted_build", type=Path)
    parser.add_argument("new_destination", type=Path)
    opts = parser.parse_args()
    relink(opts.trusted_build.resolve(strict=True), opts.new_destination.resolve())
