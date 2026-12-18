#!/usr/bin/env bash
set -euo pipefail
if [[ -e .git && ! -f upstream/REVISION && ${KEEP_UPSTREAM_CHECKOUT:-0} != 1 ]]; then
  git submodule update --init --depth 1 upstream/strims
fi
copy_upstream() {
  if [[ -f upstream/REVISION ]]; then
    cp -R upstream/strims/. "$1/"
  else
    git -C upstream/strims archive HEAD | tar -xf - -C "$1"
  fi
}
mkdir -p .build/bin
if ! [[ "$(wasm-bindgen --version 2>/dev/null || true)" == "wasm-bindgen 0.2.130" ]]; then
  curl -fsSL --retry 3 https://github.com/wasm-bindgen/wasm-bindgen/releases/download/0.2.130/wasm-bindgen-0.2.130-x86_64-unknown-linux-musl.tar.gz -o .build/bindgen.tgz
  echo '9687f3bb551b9f66f37ed32a40d7913a00f7962db653054e56857bc306c3227f  .build/bindgen.tgz' | sha256sum -c -
  tar -xzf .build/bindgen.tgz --strip-components=1 -C .build/bin
fi
# Keep the node_modules directory for subsequent frozen installs.
revision=$(cat upstream/REVISION 2>/dev/null || git -C upstream/strims rev-parse HEAD)
if [[ "$(cat .build/base-revision 2>/dev/null || true)" != "$revision" ]]; then
  rm -rf .build/base
fi
mkdir -p .build/base
copy_upstream .build/base
(cd .build/base && corepack pnpm install --frozen-lockfile)
(cd tests && corepack pnpm install --frozen-lockfile)
rm -rf .build/strims
mkdir .build/strims
copy_upstream .build/strims
(cd .build/strims && patch --batch --fuzz=0 -p1 < ../../upstream/patches/viewer.patch && ln -s ../base/node_modules node_modules)
if [[ ! -e node_modules ]]; then ln -s .build/strims/node_modules node_modules; fi
python3 scripts/fixture.py
printf '%s\n' "$revision" > .build/base-revision
