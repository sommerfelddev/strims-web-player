#!/usr/bin/env bash
set -euo pipefail
out=$1
cp deploy/_headers deploy/404.html LICENSE "$out/"
cp deploy/vercel.json "$out/"
cp src/icons/* "$out/"
node scripts/static-assets.mjs "$out"
touch "$out/.nojekyll"
mkdir -p .build
source_dir=$(mktemp -d .build/source.XXXXXXXX)
trap 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$source_dir"' EXIT
mkdir -p "$source_dir/upstream/strims"
tar -cf - .github/workflows .github/ISSUE_TEMPLATE .envrc flake.nix flake.lock LICENSE README.md SECURITY.md deploy docs src scripts \
  tests/*.ts tests/*.mts tests/*.py tests/package.json tests/pnpm-lock.yaml justfile webpack.config.cjs tsconfig.json upstream/patches |
  tar -xf - -C "$source_dir"
if [[ -f upstream/REVISION ]]; then
  cp -R upstream/strims/. "$source_dir/upstream/strims/"
  cp upstream/REVISION "$source_dir/upstream/REVISION"
else
  git -C upstream/strims archive HEAD | tar -xf - -C "$source_dir/upstream/strims"
  git -C upstream/strims rev-parse HEAD > "$source_dir/upstream/REVISION"
fi
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$source_dir" -cf - . |
  gzip -n > "$out/source.tar.gz"
python3 - "$out" <<'PY'
from pathlib import Path
import re
import sys
for p in Path(sys.argv[1]).iterdir():
    if p.is_file() and p.stat().st_size > 25 * 1024 * 1024:
        sys.exit(f"Cloudflare asset limit exceeded: {p.name}")
    if p.suffix in {".html", ".js", ".css", ".svg", ".webmanifest"}:
        if re.search(rb"\bgithub\.com\b", p.read_bytes(), re.IGNORECASE):
            sys.exit(f"Unexpected GitHub reference in {p.name}")
PY
