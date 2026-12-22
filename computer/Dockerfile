FROM mitmproxy/mitmproxy:12.3.1@sha256:2711066c855659b5af8b1dbb84494ed3eff69b42ece439c60b4fe09a2db829d4

RUN apt-get update \
	&& apt-get install -y --no-install-recommends \
		chromium chromium-sandbox libnss3-tools fonts-dejavu-core xvfb x11vnc python3-websockify xdotool iptables \
		git curl ca-certificates \
	&& rm -rf /var/lib/apt/lists/* \
	&& useradd --create-home browser \
	&& useradd --no-create-home --shell /usr/sbin/nologin devtools \
	&& useradd --create-home shell \
	&& install -d -o browser -g browser /home/browser/profile

ARG AGENT_BROWSER=0.45.0
ARG AGENT_BROWSER_SHA256=6f94b49e3393e41d4c7355dca461d0d650addbf3adcc1ddca8a9af335ebe04f6
RUN curl -fsSL -o /tmp/agent-browser.tgz \
		"https://registry.npmjs.org/@agent-browser/cli-linux-x64-gnu/-/cli-linux-x64-gnu-${AGENT_BROWSER}.tgz" \
	&& echo "${AGENT_BROWSER_SHA256}  /tmp/agent-browser.tgz" | sha256sum -c - \
	&& tar -xzf /tmp/agent-browser.tgz -C /tmp package/bin/agent-browser \
	&& install -m 755 /tmp/package/bin/agent-browser /usr/local/bin/agent-browser \
	&& rm -rf /tmp/agent-browser.tgz /tmp/package

COPY filter/egress_filter.py /filter/egress_filter.py
COPY destinations/ /destinations/
COPY image/ /opt/workspace/

EXPOSE 8083 6081-6089 8085

ENV MAX_SCREENS=8

ENTRYPOINT ["/opt/workspace/entrypoint.sh"]
