#!/bin/sh
# One workspace's computer on Cloudflare Containers (#32): the #27 egress filter, then the #29
# headed desktop behind it. The runtime passes the workspace identity as WORKSPACE_ID; nothing
# else in the image names a workspace.
set -eu
: "${WORKSPACE_ID:?the runtime must pass WORKSPACE_ID}"
case "$WORKSPACE_ID" in *[!a-z0-9-]*) echo "invalid WORKSPACE_ID" >&2; exit 64 ;; esac
# The app passes the workspace's approved exact hosts as APPROVED_HOSTS, comma-separated, and
# they replace any list baked into the image. Empty denies every host. EVERY_SITE=on allows every
# host (ADR-0014) and keeps the list for when the owner restricts it again.
if [ "${APPROVED_HOSTS+set}" = set ]; then
	case "$APPROVED_HOSTS" in *[!a-z0-9.,-]*) echo "invalid APPROVED_HOSTS" >&2; exit 64 ;; esac
	printf '%s\n' "$APPROVED_HOSTS" | tr ',' '\n' >"/destinations/$WORKSPACE_ID.txt"
	if [ "${EVERY_SITE:-}" = on ]; then echo '*' >>"/destinations/$WORKSPACE_ID.txt"; fi
fi
# The filter replaces its own list when the Workspace object sends a new one on its policy port, so
# it owns the folder; the browser user can still only read it.
chown mitmproxy:mitmproxy /destinations

state=/run/egress
install -d -m 755 "$state"
install -m 644 /dev/null "$state/decisions.jsonl"
install -d -o mitmproxy -g mitmproxy /ca-public /home/mitmproxy/.mitmproxy
install -d -m 755 -o browser -g browser /run/browser

# Containers share one network namespace, so Docker's internal network has no equivalent here.
# The fence instead lets only the filter's user open outbound connections. It needs NET_ADMIN;
# without it the image says so and the browser user has a direct route out.
# On Cloudflare the resolvers are IPv6 only, and the kernel sends IPv6 neighbour discovery with no
# owning user, so the fence must pass those three message types or every DNS lookup times out.
# The fence also keeps every local process off the filter's policy port, 8083 (#48), the hold's,
# 8084 (#86), and the command runner's, 8085 (ADR-0015): only the Workspace object, from outside,
# may change the approved sites, hand the screen back or run a bot's command. It keeps them off
# the take-over screen too: noVNC on 6080, and x11vnc's input on 5900, which only noVNC, running
# as the browser user, may reach. Otherwise a bot's shell could drive the screen unreviewed.
fence() {
	for type in router-solicitation neighbour-solicitation neighbour-advertisement; do
		ip6tables -w -A OUTPUT -p ipv6-icmp --icmpv6-type "$type" -j ACCEPT || return 1
	done
	for tables in iptables ip6tables; do
		"$tables" -w -A OUTPUT -p tcp --dport 8083 -j REJECT &&
			"$tables" -w -A OUTPUT -p tcp --dport 8084 -j REJECT &&
			"$tables" -w -A OUTPUT -p tcp --dport 8085 -j REJECT &&
			"$tables" -w -A OUTPUT -p tcp --dport 6080 -j REJECT &&
			"$tables" -w -A OUTPUT -p tcp --dport 5900 -m owner ! --uid-owner browser -j REJECT &&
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
# ADR-0007: only the DevTools gate's user may reach Chrome's DevTools port, and no local process
# may reach the gate's lock, so take-over can end every bot's DevTools access (#37).
devtools_fence() {
	for tables in iptables ip6tables; do
		"$tables" -w -I OUTPUT 1 -p tcp --dport 8082 -j REJECT &&
			"$tables" -w -I OUTPUT 1 -p tcp --dport 9222 -m owner ! --uid-owner devtools -j REJECT ||
			return 1
	done
}
if devtools_fence 2>/dev/null; then devtools=gate-only; else devtools=any-local-process; fi
# The fence's own evidence (#88): as the browser user and as the user bots' shells run as, try to
# resolve a name and connect out directly over IPv4 and IPv6. The command runner's /probe runs the
# same probes again each time the Workspace object checks a policy, and it keeps private sessions
# unavailable unless all of them fail for both users; a probe that can't run reports null.
probe() {
	setpriv --reuid="$1" --regid="$1" --init-groups /usr/local/bin/python3 /opt/workspace/probe.py ||
		echo null
}
printf '{"workspace": "%s", "isolation": "%s", "devtools": "%s", "bypass": {"browser": %s, "shell": %s}}\n' \
	"$WORKSPACE_ID" "$isolation" "$devtools" "$(probe browser)" "$(probe shell)" |
	tee "$state/isolation.json"

# One port per source, so the filter knows where each request came from: 8080 the main Chrome,
# 8090 a bot's page load, 8092 a bot's shell command, 8100+N Chrome on extra display N (control.py
# opens at most 8).
filter_ports() {
	for port in 8080 8090 8092 8101 8102 8103 8104 8105 8106 8107 8108; do
		printf ' --mode regular@127.0.0.1:%s' "$port"
	done
}

# Each decision goes to stdout, which Cloudflare keeps as the container's log, and to a file the
# owner's commands read through the Worker.
setpriv --reuid=mitmproxy --regid=mitmproxy --init-groups \
	env HOME=/home/mitmproxy WORKSPACE_ID="$WORKSPACE_ID" POLICY_PORT=8083 PYTHONUNBUFFERED=1 \
	mitmdump --quiet $(filter_ports) -s /filter/egress_filter.py |
	tee -a "$state/decisions.jsonl" &

while [ ! -f /ca-public/ca.pem ]; do sleep 0.1; done

# Who holds the screen (#86): root's, so it can suspend the shell user's processes at take-over.
env PYTHONUNBUFFERED=1 /usr/local/bin/python3 /opt/workspace/hold.py &

# Bots' shell commands (ADR-0015): root's, so it can run each as the shell user and stop all it
# started. Each bot works in its own folder under /work.
install -d -m 755 -o shell -g shell /work
env PYTHONUNBUFFERED=1 /usr/local/bin/python3 /opt/workspace/shell.py &

setpriv --reuid=devtools --regid=devtools --init-groups \
	env PYTHONUNBUFFERED=1 /usr/local/bin/python3 /opt/workspace/devtools_gate.py &

exec setpriv --reuid=browser --regid=browser --init-groups \
	env HOME=/home/browser WORKSPACE_ID="$WORKSPACE_ID" /opt/workspace/desktop.sh
