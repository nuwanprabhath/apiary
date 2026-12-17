#!/bin/sh
# Starts the installed Apiary as `dev` in the background, on an Xvfb display, with the user manager's
# runtime folder, so its `systemctl --user` reaches the user manager as a desktop session's would.
export DISPLAY=:99
export XDG_RUNTIME_DIR=/run/user/1000
export DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
pgrep -x Xvfb > /dev/null || { Xvfb :99 -screen 0 1400x900x24 > /dev/null 2>&1 & }
i=0
while [ ! -e /tmp/.X11-unix/X99 ] && [ "$i" -lt 50 ]; do i=$((i+1)); sleep 0.1; done
nohup /opt/Apiary/apiary --no-sandbox --disable-gpu --user-data-dir=/home/dev/ud > /home/dev/app.out 2>&1 &
