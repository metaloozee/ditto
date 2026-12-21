#!/bin/sh
# One more screen, N from 1 to MAX_SCREENS (#37, #130): its own display, Chrome profile and view-only live
# stream. Chrome's DevTools port is fenced to the gate's user, as the first screen's is.
# Usage: screen.sh <display> <url>
set -eu
display=$1
Xvfb ":$display" -screen 0 1280x800x24 -nolisten tcp &
while [ ! -e "/tmp/.X11-unix/X$display" ]; do sleep 0.1; done
# The owner's live view, as desktop.sh opens it for display 0.
x11vnc -display ":$display" -localhost -rfbport $((5901 + display)) \
	-forever -shared -viewonly -nosel -nopw -quiet &
websockify $((6081 + display)) "127.0.0.1:$((5901 + display))" >/dev/null 2>&1 &
exec /opt/workspace/chrome.sh "$display" "$HOME/screen-$display" "$2" $((9230 + display))
