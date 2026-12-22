#!/usr/bin/env bash
# Fails when an installer in release/ holds a packaged test build, which reads APIARY_* hooks
# (src/main/app/env.ts, isTestBuild); a release must never be one. An asar stores package.json
# uncompressed, so the marker's key is greppable.
set -euo pipefail
check() {
  [ -f "$1" ] || { echo "::error::no app.asar in $2"; exit 1; }
  if grep -qa '"apiaryTestBuild"' "$1"; then echo "::error::$2 is a test build"; exit 1; fi
  echo "$2: not a test build"
}
if [ "$(uname)" = Linux ]; then
  for deb in release/*.deb; do d=$(mktemp -d); dpkg-deb -x "$deb" "$d"; check "$(find "$d" -name app.asar | head -n 1)" "$deb"; done
else
  for zip in release/*.zip; do d=$(mktemp -d); unzip -q "$zip" -d "$d"; check "$(find "$d" -name app.asar | head -n 1)" "$zip"; done
fi
