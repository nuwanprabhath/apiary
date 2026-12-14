#!/usr/bin/env bash
# Installs Ubuntu packages on a GitHub runner. The runner image lists Microsoft's apt repository, which
# Apiary installs nothing from; it answered 403 ("no longer signed") and failed the whole `apt-get
# update`, so CI and a nightly failed before running a test. Its lists are dropped first.
set -euo pipefail
grep -rlZ 'packages.microsoft.com' /etc/apt/sources.list.d 2>/dev/null | xargs -0 -r sudo rm -f
sudo apt-get update
sudo apt-get install -y "$@"
