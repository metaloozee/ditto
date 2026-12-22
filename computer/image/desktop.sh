#!/bin/sh
set -eu

nssdb="$HOME/.pki/nssdb"
mkdir -p "$nssdb"
certutil -N -d "sql:$nssdb" --empty-password
certutil -A -d "sql:$nssdb" -n "workspace egress CA" -t "C,," -i /ca-public/ca.pem

export DISPLAY=:0
Xvfb :0 -screen 0 1280x800x24 -nolisten tcp &
while [ ! -e /tmp/.X11-unix/X0 ]; do sleep 0.1; done

x11vnc -display :0 -localhost -rfbport 5901 -forever -shared -viewonly -nosel -nopw -quiet &
websockify 6081 127.0.0.1:5901 >/dev/null 2>&1 &
/usr/local/bin/python3 /opt/workspace/control.py &

exec /opt/workspace/chrome.sh 0 "$HOME/profile" about:blank 9222
