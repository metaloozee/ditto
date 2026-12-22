#!/bin/sh
set -eu
display=$1
Xvfb ":$display" -screen 0 1280x800x24 -nolisten tcp &
while [ ! -e "/tmp/.X11-unix/X$display" ]; do sleep 0.1; done
x11vnc -display ":$display" -localhost -rfbport $((5901 + display)) \
	-forever -shared -viewonly -nosel -nopw -quiet &
websockify $((6081 + display)) "127.0.0.1:$((5901 + display))" >/dev/null 2>&1 &
exec /opt/workspace/chrome.sh "$display" "$HOME/screen-$display" "$2" $((9230 + display))
