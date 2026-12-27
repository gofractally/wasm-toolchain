#!/usr/bin/env python3
"""Record the exact contents of a locally assembled candidate. Does not publish."""
import argparse
from pathlib import Path
import re
from archive import digest, write_json
import json

repo = "wasm-toolchain"
names = {"cpp":"wasm-cpp", "rust":"wasm-rust", "optimizer":"wasm-optimizer"}
p = argparse.ArgumentParser(description=__doc__)
p.add_argument("tag")
p.add_argument("dist", type=Path)
args = p.parse_args()
if not re.fullmatch(r"v[0-9][0-9a-zA-Z._-]+",args.tag):
    raise ValueError("Invalid tag")
records = {}
for kind, stem in names.items():
    rec = json.loads((args.dist / (kind + ".json")).read_text())
    archive = args.dist / (stem + ".tar.xz")
    if (rec["name"] != archive.name or rec["bytes"] != archive.stat().st_size
            or rec["sha256"] != digest(archive)):
        raise ValueError("Wrong archive for " + kind)
    records[kind] = rec
release = args.dist / "release.json"
write_json(release, dict(format=1,repository="gofractally/"+repo,tag=args.tag,packs=records))
all_files = [r["name"] for r in records.values()] + ["release.json"]
(args.dist / "SHA256SUMS").write_text("".join(
    digest(args.dist / file) + "  " + file + "\n" for file in sorted(all_files)))
print("Review and commit the release.json in", args.dist)
