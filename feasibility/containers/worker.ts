// Chrome and the egress filter on Cloudflare Containers (#32), kept healthy (#37). One Durable
// Object, and so one container instance, per workspace. The owner's commands need the run key.
//   POST   /w/<workspace>/start          start the instance and report startup
//   POST   /w/<workspace>/stop           stop the instance
//   POST   /w/<workspace>/hold/task      hold the instance for a bot task; DELETE releases it
//   GET    /w/<workspace>/status         running, holds, last use; never touches the instance
//   *      /w/<workspace>/devtools/...   Chrome DevTools for the bot (port 9223)
//   GET    /w/<workspace>/control/...    filter decisions, fence, memory, samples (port 8081)
//   GET    /w/<workspace>/home           the working files as the app backs them up (#90): a tar,
//                                        or 304 with `?since=<fingerprint>` when unchanged
//   PUT    /w/<workspace>/home           unpacks such a tar over the working files (port 8085)
import { Container } from "@cloudflare/containers";

import { requireRunKey } from "../run-key.ts";

// The library reaches it through ctx.exports when an object restarts beside a running instance.
export { ContainerProxy } from "@cloudflare/containers";

/** Workspaces with a destination list baked into the image. */
const WORKSPACES = new Set(["ws-cloud-trial", "ws-trial"]);
const PORTS = { devtools: 9223, control: 8081, home: 8085 } as const;
const READY_TIMEOUT_MS = 180_000;

type Hold = "task";

export interface WorkspaceEnv {
	/** Sent by the owner's commands in `x-trial-key`. Empty refuses every request. */
	TRIAL_RUN_KEY: string;
	/** The application's instance type, reported with each start. */
	INSTANCE_TYPE: string;
	/** Minutes after a start when the instance is destroyed regardless. */
	MAX_MINUTES: string;
	WORKSPACE: { getByName(name: string): { fetch(request: Request): Promise<Response> } };
}

/**
 * The library proxies DevTools through this object, accepting both WebSocket ends,
 * so Cloudflare counts them as the object's activity, and each request or message renews
 * `sleepAfter`. Its alarm loop keeps the object running while the instance does.
 */
export class Workspace extends Container<WorkspaceEnv> {
	sleepAfter = "5m";
	/** When the instance was last used, for the owner's idle measurement. */
	private lastActivityAt: number | undefined;

	private get instance() {
		if (!this.ctx.container) throw new Error("This Durable Object has no container");
		return this.ctx.container;
	}

	override renewActivityTimeout(): void {
		super.renewActivityTimeout();
		if (this.ctx.container?.running) this.lastActivityAt = Date.now();
	}

	override async fetch(request: Request): Promise<Response> {
		const workspace = request.headers.get("x-workspace") ?? "";
		const [action = "", ...rest] = new URL(request.url).pathname.split("/").slice(3);
		const route = `${request.method} ${[action, ...rest].join("/")}`;
		try {
			if (route === "POST start") return await this.open(workspace);
			if (route === "GET status") return Response.json({ workspace, ...(await this.status()) });
			if (route === "POST stop") {
				await this.shutDown();
				return Response.json({ workspace, stopped: true });
			}
			if (!this.instance.running) {
				return new Response("Not running. Start it first.", { status: 409 });
			}
			if (route === "POST hold/task") {
				await this.hold("task");
				return Response.json({ workspace, holds: await this.holds() });
			}
			if (route === "DELETE hold/task") {
				await this.release("task");
				return Response.json({ workspace, holds: await this.holds() });
			}
			if (action === "home" && rest.length === 0) {
				return await this.forward(request, PORTS.home, "/home");
			}
			if (action !== "devtools" && action !== "control") {
				return new Response("Not found", { status: 404 });
			}
			return await this.forward(request, PORTS[action], `/${rest.join("/")}`);
		} catch (error) {
			return Response.json({ workspace, error: (error as Error).message }, { status: 500 });
		}
	}

	/** An active task keeps the instance running. */
	override async onActivityExpired(): Promise<void> {
		if (!this.instance.running || (await this.holds()).length > 0) return;
		await this.shutDown();
	}

	/** The spending deadline ends the trial even if a task is still active. */
	async deadlinePassed(): Promise<void> {
		if (!this.instance.running) return;
		await this.shutDown();
	}

	private async open(workspace: string): Promise<Response> {
		const began = Date.now();
		const minutes = Number(this.env.MAX_MINUTES);
		if (!Number.isFinite(minutes) || minutes <= 0) {
			return Response.json(
				{ workspace, error: "MAX_MINUTES must be a positive number" },
				{ status: 500 },
			);
		}
		if (this.instance.running) {
			return Response.json({ workspace, reused: true, instanceType: this.env.INSTANCE_TYPE });
		}

		await this.ctx.storage.put("holds", []);
		this.deleteSchedules("deadlinePassed");
		await this.schedule(new Date(began + minutes * 60_000), "deadlinePassed");
		await this.startAndWaitForPorts({
			// The workspace identity reaches the filter only through this variable.
			startOptions: { envVars: { WORKSPACE_ID: workspace }, enableInternet: true },
			ports: [PORTS.control],
			cancellationOptions: { portReadyTimeoutMS: READY_TIMEOUT_MS },
		});
		const control = this.instance.getTcpPort(PORTS.control);
		for (;;) {
			const ready = await control
				.fetch("http://127.0.0.1:8081/ready")
				.then((response) => response.ok)
				.catch(() => false);
			if (ready) break;
			if (Date.now() - began > READY_TIMEOUT_MS) {
				return Response.json({ workspace, error: "Chrome never became ready" }, { status: 504 });
			}
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
		this.renewActivityTimeout();
		return Response.json({
			workspace,
			instanceType: this.env.INSTANCE_TYPE,
			startupMs: Date.now() - began,
		});
	}

	private async holds(): Promise<Hold[]> {
		return (await this.ctx.storage.get<Hold[]>("holds")) ?? [];
	}

	private async hold(name: Hold): Promise<void> {
		const holds = await this.holds();
		if (!holds.includes(name)) await this.ctx.storage.put("holds", [...holds, name]);
	}

	/** Count the idle interval from the release. */
	private async release(name: Hold) {
		const holds = (await this.holds()).filter((hold) => hold !== name);
		await this.ctx.storage.put("holds", holds);
		this.renewActivityTimeout();
	}

	/** Reads only the object's own state, so polling it neither touches nor keeps the instance. */
	private async status() {
		const running = this.instance.running;
		return {
			running,
			holds: running ? await this.holds() : [],
			lastActivityAt: this.lastActivityAt,
		};
	}

	private async shutDown(): Promise<void> {
		await this.ctx.storage.put("holds", []);
		this.deleteSchedules("deadlinePassed");
		if (this.instance.running) await this.instance.destroy();
	}

	private async forward(request: Request, port: number, path: string): Promise<Response> {
		const headers = new Headers(request.headers);
		for (const name of [
			"x-trial-key",
			"x-workspace",
			"origin",
			"host",
			"cookie",
			"authorization",
		]) {
			headers.delete(name);
		}
		// Chrome refuses DevTools requests whose Host is not an IP or localhost, and builds its
		// WebSocket URLs from that Host. 127.0.0.1:9222 is where the owner's loopback proxy listens.
		const host = port === PORTS.devtools ? "127.0.0.1:9222" : `127.0.0.1:${port}`;
		const search = new URL(request.url).search;
		return this.containerFetch(
			new Request(`http://${host}${path}${search}`, {
				method: request.method,
				headers,
				body: request.body,
			}),
			port,
		);
	}
}

export default {
	async fetch(request: Request, env: WorkspaceEnv): Promise<Response> {
		const refused = await requireRunKey(request, env.TRIAL_RUN_KEY);
		if (refused) return refused;
		const [prefix, workspace = ""] = new URL(request.url).pathname.split("/").slice(1);
		if (prefix !== "w" || !WORKSPACES.has(workspace)) {
			return new Response("Not found", { status: 404 });
		}
		const headers = new Headers(request.headers);
		headers.set("x-workspace", workspace);
		return env.WORKSPACE.getByName(workspace).fetch(new Request(request, { headers }));
	},
};
