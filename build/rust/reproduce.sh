#!/usr/bin/env bash
# Only the pinned upstream downloads are reused.
set -euo pipefail
[[ $# == 1 ]] || { echo "Usage: $0 NEW_DIRECTORY" >&2; exit 2; }
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
mkdir -- "$1"
work=$(cd -- "$1" && pwd -P)
"$here/bootstrap.sh" "$work/first"
ARCHIVE_DIR="$work/first/inputs" "$here/bootstrap.sh" "$work/second-build"
"$here/compare.sh" "$work/first" "$work/second-build"
