#!/usr/bin/env bash
# Builds the installers with the npm script named, trying once more only when the log shows a 5xx
# from a binary download.
set -o pipefail
log="$(mktemp)"
if npm run "$1" 2>&1 | tee "$log"; then exit 0; fi
grep -q 'Response code 5' "$log" || exit 1
echo "A download failed with a 5xx; retrying once in 20 s"
sleep 20
npm run "$1"
