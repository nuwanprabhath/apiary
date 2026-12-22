#!/usr/bin/env bash
# Runs a command on a virtual display (Linux): `bash scripts/with-display.sh npm run test:e2e`.
# -noreset: by default Xvfb resets each time its last client leaves, and refuses a client that
# connects at that moment. Two e2e workers do that when one app quits as the other starts: Electron
# says "Missing X server or $DISPLAY" and exits.
set -euo pipefail
exec xvfb-run -a -s '-screen 0 1280x1024x24 -nolisten tcp -noreset' "$@"
