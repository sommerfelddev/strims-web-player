set shell := ["bash", "-eu", "-o", "pipefail", "-c"]
export PATH := justfile_directory() + "/.build/bin:" + env_var("PATH")
export CARGO_TARGET_DIR := env_var_or_default("CARGO_TARGET_DIR", justfile_directory() + "/.build/target")
export CARGO_PROFILE_TEST_DEBUG := "0"

setup:
    bash scripts/setup.sh

wasm:
    cd .build/strims && cargo build --locked --target wasm32-unknown-unknown --profile release-wasm -p strims-wasm -p strims-player

build:
    node_modules/.bin/webpack --mode production
    bash scripts/package.sh dist

dev: build preview

check:
    node_modules/.bin/tsc
    node_modules/.bin/oxlint src tests
    actionlint .github/workflows/build.yml

test:
    node_modules/.bin/tsx --test tests/*.test.ts
    python3 -B -m unittest discover -s tests -p "test_*.py"

test-upstream:
    cd .build/base && cargo test --locked -p strims-wasm --test ui_watch -- --ignored --nocapture

test-browser:
    node_modules/.bin/tsx tests/browser.ts

test-integration:
    cd .build/base && cargo test --locked -p strims-wasm --test viewer_fixture --no-run
    INTEGRATION=1 node_modules/.bin/tsx tests/browser.ts

preview:
    python3 -m http.server 8080 --bind 127.0.0.1 --directory dist

release: build
    mkdir -p release
    tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C dist -cf - . | gzip -n > release/strims-player.tar.gz
    cd release && sha256sum strims-player.tar.gz > SHA256SUMS

update-upstream rev:
    git -C upstream/strims fetch --depth 1 origin "{{rev}}"
    git -C upstream/strims checkout --detach FETCH_HEAD
    KEEP_UPSTREAM_CHECKOUT=1 just setup

measure:
    node scripts/asset-sizes.mjs

test-redistribution:
    cd .build/base && cargo test --locked -p strims-wasm --test viewer_fixture --no-run
    INTEGRATION=1 REDISTRIBUTION=1 node_modules/.bin/tsx tests/browser.ts

test-cleanup:
    cd .build/base && cargo test --locked -p strims-wasm --test viewer_fixture --no-run
    INTEGRATION=1 STRESS=1 PLAYBACK_SECONDS=4 node_modules/.bin/tsx tests/browser.ts

verify-deployment url:
    @node tests/deployment.mts {{quote(url)}}

test-hosting:
    python3 tests/hosting.py
