#!/usr/bin/env bash
# Start at login, on Ubuntu: install the .deb, start Apiary once with openAtLogin on, check the
# XDG autostart entry is written and valid, then let `dex` run it as a desktop session would.
# Not run in CI. Needs Docker. Usage: tests/remote/autostart/run.sh <path-to.deb>
set -u
DEB="${1:?usage: run.sh <path-to.deb>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
LABEL=apiary-autostart-test
IMAGE=apiary-autostart-test
NAME=apiary-autostart-test-run
CTX="$(mktemp -d)"

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1
  docker rmi -f "$IMAGE" >/dev/null 2>&1
  docker volume prune --filter "label=$LABEL" -f >/dev/null 2>&1
  rm -rf "$CTX"
}
trap cleanup EXIT

inbox() { docker exec -u tester "$NAME" bash -lc "$1"; }
logs() {
  echo "--- /tmp/first.log (last lines)"; inbox 'tail -n 30 /tmp/first.log 2>/dev/null'
  echo "--- /tmp/dex.log (last lines)"; inbox 'tail -n 30 /tmp/dex.log 2>/dev/null'
}
check() { # check <description> <command...>: stops the script at the first failure
  local what="$1"; shift
  if "$@"; then echo "ok   $what"; else echo "FAIL $what"; logs; echo FAIL; exit 1; fi
}

cp "$HERE/Dockerfile" "$CTX/Dockerfile"
cp "$DEB" "$CTX/apiary.deb"
docker build --label "$LABEL" -t "$IMAGE" "$CTX" || { echo "FAIL build"; exit 1; }
# Chromium's SUID sandbox needs SYS_ADMIN under Docker; Apiary then runs with its sandbox, as installed.
docker run -d --init --cap-add SYS_ADMIN --name "$NAME" --label "$LABEL" "$IMAGE" sleep 600 >/dev/null || { echo "FAIL run"; exit 1; }

inbox 'mkdir -p ~/.config/apiary && printf "{\"openAtLogin\": true}" > ~/.config/apiary/settings.json'
inbox 'timeout 40 xvfb-run -a apiary >/tmp/first.log 2>&1; true'
check "autostart entry exists" inbox 'test -f ~/.config/autostart/apiary.desktop'
check "autostart entry validates" inbox 'desktop-file-validate ~/.config/autostart/apiary.desktop'
inbox 'pkill -x apiary; true' >/dev/null 2>&1
gone() { for _ in $(seq 15); do inbox 'pgrep -x apiary >/dev/null' || return 0; sleep 1; done; return 1; }
check "the first run has stopped" gone
# One display stays up for the whole dex step, so the Apiary it starts keeps its screen while we poll.
inbox 'nohup Xvfb :99 >/tmp/xvfb.log 2>&1 &'
sleep 2
inbox 'DISPLAY=:99 nohup dex -a -e GNOME >/tmp/dex.log 2>&1 &'
started() { for _ in $(seq 30); do inbox 'pgrep -x apiary >/dev/null' && return 0; sleep 1; done; return 1; }
check "dex starts apiary within 30 s" started
sleep 10
check "apiary is still running 10 s later" inbox 'pgrep -x apiary >/dev/null'
check "dex.log has no FATAL or Zygote exit" inbox '! grep -qE "FATAL|Zygote process exited" /tmp/dex.log'

echo PASS
