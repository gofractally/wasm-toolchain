"""Build PsiDE's wasm-opt with CMake, Ninja and the WASI SDK.

Run this maintainer-only step in a fresh scratch directory. No network
access is used. Sources come from the same locked crate as cargo-psibase.
The service pass list is in ../../src/index.mjs.
"""
import argparse
import hashlib
from pathlib import Path
import os
import subprocess
import tarfile

# wasm-opt-sys 0.133.0 in the Psibase Rust workspace's Cargo.lock.
CHECKSUM = "03c1c931b77fa3387f8e71af53b4e01ab7f886b00174a5142a0ead5ef47d9158"
ABI_CHECKSUM = "937aa087aa29ac168bc251efdddef07e09b6ec0be10c02de095ee43320fa393e"
HOME = Path(__file__).resolve().parent


def canonicalize_diagnostics(data):
    """Apply PsiDE's fixed-width remap to two libc++abi diagnostic paths."""
    for name in (b"private_typeinfo.cpp", b"fallback_malloc.cpp"):
        suffix = b"/work/wasi-sdk/wasi-sdk/src/llvm-project/libcxxabi/src/" + name + b"\0"
        old = b"/Users/runner" + suffix
        new = b"/src/________" + suffix
        if len(new) != len(old) or data.count(old) != 1:
            raise ValueError("Unexpected libc++abi diagnostic layout")
        data = data.replace(old, new)
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("crate", type=Path, help="wasm-opt-sys-0.133.0.crate in the local Cargo registry cache")
    parser.add_argument("sdk", type=Path, help="wasi-sdk-33.0")
    parser.add_argument("output", type=Path, help="output path for wasm-opt.wasm")
    parser.add_argument("--pside-abi", type=Path,
                        help="WASI SDK 33 Wasm libc++abi.a used by the original PsiDE build")
    parser.add_argument("-j", "--jobs", type=int, default=2, help="parallel compiler processes (default 2)")
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("jobs must be positive")
    if hashlib.sha256(args.crate.read_bytes()).hexdigest() != CHECKSUM:
        raise ValueError("Binaryen source differs from the pinned wasm-opt-sys crate.")
    native = subprocess.check_output(["wasm-opt", "--version"], text=True).strip()
    if native not in ("wasm-opt version 133", "wasm-opt version 133 (version_133)"):
        raise ValueError("The SDK tool itself must be normalized with Binaryen 133.")
    folder = Path("wasm-opt-sys-0.133.0")
    build = Path("wasm-opt-build")
    if folder.exists() or build.exists() or args.output.exists():
        raise FileExistsError("Use a clean build directory and a new output path.")
    with tarfile.open(args.crate, "r:gz") as archive:
        archive.extractall(filter="data")
    binaryen = folder / "binaryen"
    # The published crate omits lit tests. Upstream CMake unconditionally
    # expects the directory even with BUILD_TESTS disabled.
    tests = binaryen / "test/lit"
    tests.mkdir(parents=True, exist_ok=True)
    (tests / "CMakeLists.txt").touch()
    toolchain = args.sdk.resolve(strict=True) / "share/cmake/wasi-sdk-p1.cmake"
    flags = "-fwasm-exceptions -lunwind -Wl,--strip-all,-z,stack-size=8388608"
    if args.pside_abi:
        abi = args.pside_abi.read_bytes()
        if hashlib.sha256(abi).hexdigest() != ABI_CHECKSUM:
            raise ValueError("Unexpected ABI library. Check the WASI SDK target archive.")
        # Give the linker a directory containing only that single Wasm library.
        compat = Path("pside-abi").resolve()
        compat.mkdir()
        (compat / "libc++abi.a").write_bytes(abi)
        flags += f" -L{compat}"
    subprocess.run([
        "cmake", "-S", binaryen, "-B", build, "-G", "Ninja",
        f"-DCMAKE_TOOLCHAIN_FILE={toolchain}",
        "-DCMAKE_BUILD_TYPE=Release",
        "-DCMAKE_CXX_FLAGS=-fwasm-exceptions -w",
        "-DCMAKE_CXX_FLAGS_RELEASE=-O1 -DNDEBUG",
        f"-DCMAKE_EXE_LINKER_FLAGS={flags}",
        "-DBUILD_LLVM_DWARF=OFF", "-DBUILD_TESTS=OFF", "-DBUILD_SHARED_LIBS=OFF",
        "-DBYN_ENABLE_ASSERTIONS=OFF", "-DBYN_ENABLE_LTO=OFF",
        "-DBUILD_EMSCRIPTEN_TOOLS_ONLY=ON",
        f"-DCMAKE_PROJECT_INCLUDE={HOME / 'binaryen-build.cmake'}",
    ], check=True)
    if (build / "config.h").read_text().strip() != '#define PROJECT_VERSION "133"':
        raise ValueError("Expected Binaryen version 133.")
    subprocess.run(["ninja", "-C", build, f"-j{args.jobs}", "wasm-opt"], check=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    # wasi-sdk 33 combines legacy EH in LLVM's generated code with standard
    # EH in libc++. Modern browsers reject mixtures. Canonicalize the tool
    # itself once, keeping all app output optimizations separate.
    translated = build / "translated.wasm"
    subprocess.run([
        "wasm-opt", "--enable-exception-handling", "--enable-reference-types",
        "--enable-multivalue", "--enable-bulk-memory", "--enable-sign-ext",
        "--enable-nontrapping-float-to-int", "--translate-to-exnref",
        build / "bin/wasm-opt", "-o", translated,
    ], check=True, env={**os.environ, "BINARYEN_CORES": "1"})
    data = translated.read_bytes()
    if args.pside_abi:
        data = canonicalize_diagnostics(data)
    with args.output.open("xb") as output:
        output.write(data)
    print(hashlib.sha256(data).hexdigest(), args.output)


if __name__ == "__main__":
    main()
