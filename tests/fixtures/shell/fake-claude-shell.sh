#!/bin/sh
# Takes the alternate screen first, as claude does as it starts: `sendPrompt` waits for that
# (`whenQuiet`), and a shell that never took it made every prompt wait out the 20 s cap.
printf '\033[?1049h'
exec "${SHELL:-/bin/bash}" -l
