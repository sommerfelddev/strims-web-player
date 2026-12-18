#!/usr/bin/env bash
set -euo pipefail
# Allow time for the new deployment to reach the edge.
for delay in 0 5 15 30; do
    sleep "$delay"
    if just verify-deployment "$1"; then exit 0; fi
done
exit 1
