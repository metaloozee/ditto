#!/usr/bin/env bash
# Launch, inspect, check and tear down the Vite dev server that verify-brand drives.
#
#   brand.sh up       start apps/web on $VERIFY_BRAND_PORT (default 4517) and wait until /design renders the mark
#   brand.sh doctor   read-only: is the instance ours, serving the mark, and can a browser be launched?
#   brand.sh check    run brand-check.mjs against it (extra args pass through)
#   brand.sh down     stop only the server this script started; evidence is kept
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../../.." && pwd)"
port="${VERIFY_BRAND_PORT:-4517}"
base="http://127.0.0.1:$port"
state="$repo/.scratch/verify-brand"
pgid_file="$state/server-$port.pgid"
log="$state/server-$port.log"
mkdir -p "$state"

listener_pid() { ss -ltnpH "sport = :$port" 2>/dev/null | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2; }
pgid_of() { ps -o pgid= -p "$1" 2>/dev/null | tr -d ' '; }
# vp setsid()s its own group, so the listener's group differs from the one up recorded:
# walk up its ancestors instead.
ours() {
	local pid; pid="$(listener_pid)"
	[[ -n "$pid" && -f "$pgid_file" ]] || return 1
	local want; want="$(cat "$pgid_file")"
	while [[ -n "$pid" && "$pid" != 1 ]]; do
		[[ "$(pgid_of "$pid")" == "$want" ]] && return 0
		pid="$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')"
	done
	return 1
}
# Counts interactive marks on a page that the server rendered neutral.
neutral_marks() { (curl -sf "$base$1" || true) | grep -o 'aria-label="Ditto, feeling neutral\. Change mood"' | wc -l; }
renders_mark() { local html; html="$(curl -sf "$base/design")" && [[ "$html" == *'aria-label="Ditto, feeling neutral. Change mood"'* ]]; }

cmd_up() {
	if ours; then echo "already up: $base (pgid $(cat "$pgid_file"))"; return; fi
	if [[ -n "$(listener_pid)" ]]; then
		echo "port $port is held by pid $(listener_pid), which this script did not start. Set VERIFY_BRAND_PORT to a free port." >&2
		exit 1
	fi
	(cd "$repo/apps/web" && exec setsid pnpm exec vp dev --port "$port" --strictPort --host 127.0.0.1) >"$log" 2>&1 &
	echo "$!" >"$pgid_file"
	for _ in $(seq 1 90); do
		if renders_mark; then
			echo "up: $base (pgid $(cat "$pgid_file"), log $log)"
			return
		fi
		sleep 1
	done
	echo "server did not render /design within 90s; log:" >&2
	tail -20 "$log" >&2
	cmd_down
	exit 1
}

cmd_doctor() {
	local fail=0
	ok() { echo "ok    $1"; }
	bad() { echo "FAIL  $1"; fail=1; }
	if ours; then ok "server on :$port started by brand.sh (pgid $(cat "$pgid_file"))"; else bad "no brand.sh server on :$port (run: brand.sh up)"; fi
	local n; n="$(neutral_marks /design)"
	if [[ "$n" == 1 ]]; then ok "/design server-renders one neutral mark"; else bad "/design renders $n neutral marks, expected 1"; fi
	n="$(neutral_marks /design/auth)"
	if [[ "$n" == 10 ]]; then ok "/design/auth server-renders 10 neutral marks"; else bad "/design/auth renders $n neutral marks, expected 10"; fi
	local team; team="$(curl -sf "$base/design/team?state=thread" || true)"
	if [[ "$team" == *'data-slot="sidebar-menu-button"'* ]]; then ok "/design/team renders the sample workspace"; else bad "/design/team does not render its sidebar"; fi
	if curl -sf -o /dev/null "$base/logo.svg"; then ok "/logo.svg served"; else bad "/logo.svg missing"; fi
	local major; major="$(node -p 'process.versions.node.split(".")[0]')"
	if (( major >= 22 )); then ok "node $(node -v) has a global WebSocket"; else bad "node $(node -v) is older than 22"; fi
	local chrome; chrome="$(node --input-type=module -e "import { findChrome } from '$here/cdp.mjs'; console.log(findChrome() ?? '')")"
	if [[ -n "$chrome" ]]; then ok "chromium: $chrome"; else bad "no chromium (set CHROME_PATH or run: npx playwright install chromium)"; fi
	if [[ -f "$here/../baseline/moods.json" ]]; then ok "mood baseline present"; else bad "mood baseline missing"; fi
	local rev; rev="$(git -C "$repo" rev-parse --short HEAD)"
	local edited; edited="$(git -C "$repo" diff --name-only HEAD -- \
		apps/web/src/components/{ditto-mark.tsx,hoodie.tsx,hoodies.png} apps/web/public/logo.svg | xargs -r -n1 basename | paste -sd' ')"
	if [[ -z "$edited" ]]; then
		ok "HEAD $rev; ditto-mark.tsx, hoodie.tsx, hoodies.png and logo.svg unmodified"
	else
		echo "note  HEAD $rev; uncommitted edits to $edited (the run checks the working tree)"
	fi
	return $fail
}

cmd_down() {
	if [[ ! -f "$pgid_file" ]]; then echo "nothing to stop on :$port"; return; fi
	local pgid; pgid="$(cat "$pgid_file")"
	kill -TERM -- "-$pgid" 2>/dev/null || true
	for _ in $(seq 1 10); do
		[[ -z "$(ps -o pid= -g "$pgid" 2>/dev/null)" && -z "$(listener_pid)" ]] && break
		sleep 0.5
	done
	kill -KILL -- "-$pgid" 2>/dev/null || true
	rm -f "$pgid_file"
	echo "down: stopped pgid $pgid; evidence kept in $state"
}

case "${1:-}" in
	up) cmd_up ;;
	doctor) cmd_doctor ;;
	check) shift; VERIFY_BRAND_URL="$base" node "$here/brand-check.mjs" "$@" ;;
	down) cmd_down ;;
	*) sed -n '2,8p' "$0"; exit 2 ;;
esac
