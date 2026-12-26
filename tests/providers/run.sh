#!/bin/sh
# A stand-in, started through a link in a folder of its test's (installFake.ts). One file for all of them: macOS
# looks a program over the first time it runs, 0.3 s for each new file.
here=${0%/*}
APIARY_FAKE_STAGE="$here/stage" exec "$here/stage/node" "$here/program/${0##*/}" "$@"
