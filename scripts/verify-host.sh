#!/usr/bin/env bash
set -euo pipefail
# Allow time for the new deployment to reach the edge.
for delay in 0 5 15 30; do
    sleep "$delay"
    if node tests/deployment.mts "$1" --http-only; then exit 0; fi
done
exit 1
