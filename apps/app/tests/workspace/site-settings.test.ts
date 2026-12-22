import type { BrowserContextOptions, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { SITE_SETS } from "../../src/lib/site-sets.ts";
import type { ComputerStatus } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at, computer, start, stop } from "../models/computer.ts";
import { owner } from "../models/owner.ts";
import { fenced } from "./fence.ts";

const PHONE: BrowserContextOptions = {
	viewport: { width: 390, height: 844 },
	isMobile: true,
	hasTouch: true,
};

const HOST = "docs.example.com";

async function settings(options: BrowserContextOptions = {}) {
	const signedIn = await owner(options);
	const { context, workspaceId } = signedIn;
	const put = async (path: string, data?: object) => {
		const response = await context.request.put(at(workspaceId, path), data ? { data } : {});
		expect(response.status(), await response.text()).toBe(200);
	};
	const enforced = async () => {
		const response = await context.request.get(at(workspaceId, "/computer"));
		const status = (await response.json()) as ComputerStatus;
		if (status.computer !== "running") throw new Error("The computer is not running");
		return {
			hosts: status.policy?.hosts,
			everySite: status.policy?.everySite,
			verified: status.network.verified,
		};
	};
	const decision = async (host: string) => {
		const response = await context.request.post(at(workspaceId, "/computer/reach"), {
			data: { host },
		});
		return ((await response.json()) as { decision: string }).decision;
	};
	const page = await context.newPage();
	const section = page.getByRole("region", { name: "Sites", exact: true });
	return { ...signedIn, put, enforced, decision, page, section };
}

async function add(page: Page, typed: string) {
	await page.getByRole("button", { name: "Add a site" }).click();
	await page.getByRole("textbox", { name: "Site" }).fill(typed);
	await page.getByRole("button", { name: "Add site", exact: true }).click();
}

describe.each([
	{ on: "a desktop", device: undefined },
	{ on: "a phone", device: PHONE },
])("the Sites section in Settings on $on", ({ device }) => {
	it("adds a site to the running filter and removes it again", async () => {
		const { context, workspaceId, page, section, enforced, decision } = await settings(device);
		await computer(context, workspaceId, [{ host: HOST, kind: "navigation" }]);
		await start(context, workspaceId);
		try {
			await open(page, "/settings");
			await section.getByText("No sites yet.").waitFor();
			expect(await decision(HOST)).toBe("deny");

			await add(page, "not a site");
			await page.getByText("Enter one site, such as docs.example.com.").waitFor();
			await page.getByRole("textbox", { name: "Site" }).fill(`https://${HOST}/guide`);
			await page.keyboard.press("Enter");
			const remove = section.getByRole("button", { name: `Remove ${HOST}` });
			await remove.waitFor();
			await section.getByText("The running computer is using this list.").waitFor();
			expect(await enforced()).toEqual({ hosts: [HOST], everySite: false, verified: true });
			expect(await decision(HOST)).toBe("allow");

			await remove.click();
			await page.getByRole("button", { name: "Remove", exact: true }).click();
			await section.getByText("No sites yet.").waitFor();
			expect(await enforced()).toEqual({ hosts: [], everySite: false, verified: true });
			expect(await decision(HOST)).toBe("deny");
			await expect
				.poll(() => page.evaluate(() => document.activeElement?.textContent))
				.toBe("Add a site");
		} finally {
			await stop(context, workspaceId);
		}
	});
});

describe("the Sites section in Settings", () => {
	it("leaves every-site mode for the exact list, and says what a set still allows", async () => {
		const { context, workspaceId, page, section, put, enforced } = await settings();
		await computer(context, workspaceId, []);
		await start(context, workspaceId);
		const dev = SITE_SETS.find(({ id }) => id === "dev")!;
		const devHosts = dev.hosts.map(({ host }) => host);
		try {
			await put("/hosts/github.com");
			await put(`/hosts/${HOST}`);
			await put("/site-sets/dev");
			await put("/every-site", { everySite: true });
			await open(page, "/settings");

			await section.getByRole("button", { name: "Turn off every site" }).click();
			await expect.poll(() => section.getByText("Every site is allowed").count()).toBe(0);
			const left = await enforced();
			expect(left).toMatchObject({ everySite: false, verified: true });
			expect(new Set(left.hosts)).toEqual(new Set([HOST, ...devHosts]));

			await section.getByRole("button", { name: "Remove github.com" }).click();
			await page.getByText("Bots can still reach github.com through Developer docs.").waitFor();
			await page.getByRole("button", { name: "Cancel" }).click();

			await section.getByRole("button", { name: "Remove Developer docs" }).click();
			await page.getByText("except those you also allowed on their own").waitFor();
			await page.getByRole("button", { name: "Remove", exact: true }).click();
			await expect.poll(() => section.getByText("Site sets").count()).toBe(0);
			expect(await enforced()).toEqual({
				hosts: ["github.com", HOST],
				everySite: false,
				verified: true,
			});
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("says when the running computer didn't confirm the change", async () => {
		const { context, workspaceId, page, section } = await settings();
		await computer(context, workspaceId, []);
		await start(context, workspaceId);
		try {
			await open(page, "/settings");
			await section.getByText("The running computer is using this list.").waitFor();
			const deaf = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
				data: { isolation: fenced(workspaceId), ignoresPolicy: true },
			});
			expect(deaf.status()).toBe(204);
			await add(page, HOST);
			await section.getByText("The running computer hasn’t confirmed this list").waitFor();
		} finally {
			await stop(context, workspaceId);
		}
	});
});
