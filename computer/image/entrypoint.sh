#!/bin/sh
set -eu
: "${WORKSPACE_ID:?the runtime must pass WORKSPACE_ID}"
case "$WORKSPACE_ID" in *[!a-z0-9-]*) echo "invalid WORKSPACE_ID" >&2; exit 64 ;; esac
if [ "${APPROVED_HOSTS+set}" = set ]; then
	case "$APPROVED_HOSTS" in *[!a-z0-9.,-]*) echo "invalid APPROVED_HOSTS" >&2; exit 64 ;; esac
	printf '%s\n' "$APPROVED_HOSTS" | tr ',' '\n' >"/destinations/$WORKSPACE_ID.txt"
	if [ "${EVERY_SITE:-}" = on ]; then echo '*' >>"/destinations/$WORKSPACE_ID.txt"; fi
fi
chown mitmproxy:mitmproxy /destinations

state=/run/egress
install -d -m 755 "$state"
install -m 644 /dev/null "$state/decisions.jsonl"
install -d -o mitmproxy -g mitmproxy /ca-public /home/mitmproxy/.mitmproxy
install -d -m 755 -o browser -g browser /run/browser

fence() {
	for type in router-solicitation neighbour-solicitation neighbour-advertisement; do
		ip6tables -w -A OUTPUT -p ipv6-icmp --icmpv6-type "$type" -j ACCEPT || return 1
	done
	for tables in iptables ip6tables; do
		"$tables" -w -A OUTPUT -p tcp --dport 8083 -j REJECT &&
			"$tables" -w -A OUTPUT -p tcp --dport 8085 -j REJECT &&
			"$tables" -w -A OUTPUT -o lo -j ACCEPT &&
			"$tables" -w -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT &&
			"$tables" -w -A OUTPUT -m owner --uid-owner mitmproxy -j ACCEPT &&
			"$tables" -w -A OUTPUT -j REJECT || return 1
	done
}
if fence 2>/dev/null; then
	isolation=filter-user-only
else
	iptables -w -F OUTPUT 2>/dev/null || true
	ip6tables -w -F OUTPUT 2>/dev/null || true
	isolation=none
fi
devtools_fence() {
	for tables in iptables ip6tables; do
		for ports in 9222 "9231:$((9230 + MAX_SCREENS))"; do
			"$tables" -w -I OUTPUT 1 -p tcp --dport "$ports" -m owner ! --uid-owner devtools -j REJECT ||
				return 1
		done
	done
}
if devtools_fence 2>/dev/null; then devtools=gate-only; else devtools=any-local-process; fi
probe() {
	setpriv --reuid="$1" --regid="$1" --init-groups /usr/local/bin/python3 /opt/workspace/probe.py ||
		echo null
}
printf '{"workspace": "%s", "isolation": "%s", "devtools": "%s", "bypass": {"browser": %s, "shell": %s}}\n' \
	"$WORKSPACE_ID" "$isolation" "$devtools" "$(probe browser)" "$(probe shell)" |
	tee "$state/isolation.json"

filter_ports() {
	for port in 8080 8090 8092 $(seq 8101 $((8100 + MAX_SCREENS))); do
		printf ' --mode regular@127.0.0.1:%s' "$port"
	done
}

setpriv --reuid=mitmproxy --regid=mitmproxy --init-groups \
	env HOME=/home/mitmproxy WORKSPACE_ID="$WORKSPACE_ID" POLICY_PORT=8083 PYTHONUNBUFFERED=1 \
	mitmdump --quiet $(filter_ports) -s /filter/egress_filter.py |
	tee -a "$state/decisions.jsonl" &

while [ ! -f /ca-public/ca.pem ]; do sleep 0.1; done

install -d -m 755 -o shell -g shell /work
env PYTHONUNBUFFERED=1 /usr/local/bin/python3 /opt/workspace/shell.py &

setpriv --reuid=devtools --regid=devtools --init-groups \
	env PYTHONUNBUFFERED=1 /usr/local/bin/python3 /opt/workspace/devtools_gate.py &

exec setpriv --reuid=browser --regid=browser --init-groups \
	env HOME=/home/browser WORKSPACE_ID="$WORKSPACE_ID" /opt/workspace/desktop.sh
