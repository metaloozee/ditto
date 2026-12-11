// Saved logins in Settings (#88, ADR-0015): the owner adds one by site and removes it, and the
// page never shows the login back.
import { describe, expect, it } from "vite-plus/test";

import { open } from "../auth/visitor.ts";
import { at } from "./computer.ts";
import { owner } from "./owner.ts";

const PASSWORD = "correct-horse-7781";

describe("saved logins in Settings", () => {
	it("adds one for the site typed, shows only the site, and removes it after asking", async () => {
		const { page, context, workspaceId } = await owner();
		await open(page, "/settings");
		const section = page.getByRole("region", { name: "Saved logins" });

		await section.getByRole("button", { name: "Add a login" }).click();
		const adding = page.getByRole("dialog", { name: "Add a login" });
		await adding.getByLabel("Site").fill("accounts.example.com/signin");
		await adding.getByText("Fills only on https://accounts.example.com").waitFor();
		await adding.getByLabel("Username or email").fill("owner@example.com");
		await adding.getByLabel("Password").fill(PASSWORD);
		await adding.getByRole("button", { name: "Save login" }).click();
		await adding.waitFor({ state: "hidden" });

		await section.getByText("accounts.example.com", { exact: true }).waitFor();
		expect(await page.content()).not.toContain(PASSWORD);
		const listed = await context.request.get(at(workspaceId, "/logins"));
		await expect(listed.json()).resolves.toEqual({
			logins: [{ origin: "https://accounts.example.com", savedAt: expect.any(String) }],
		});

		await section
			.getByRole("button", { name: "Remove the login for accounts.example.com" })
			.click();
		const confirm = page.getByRole("dialog", {
			name: "Remove the login for accounts.example.com?",
		});
		await confirm.getByRole("button", { name: "Remove", exact: true }).click();
		await confirm.waitFor({ state: "hidden" });
		await expect
			.poll(() => section.getByText("accounts.example.com", { exact: true }).count())
			.toBe(0);
		const after = await context.request.get(at(workspaceId, "/logins"));
		await expect(after.json()).resolves.toEqual({ logins: [] });
	});

	it("refuses a site that isn't https, without saving anything", async () => {
		const { page, context, workspaceId } = await owner();
		await open(page, "/settings");
		const section = page.getByRole("region", { name: "Saved logins" });
		await section.getByRole("button", { name: "Add a login" }).click();
		const adding = page.getByRole("dialog", { name: "Add a login" });
		await adding.getByLabel("Site").fill("http://accounts.example.com");
		await adding.getByLabel("Password").fill(PASSWORD);
		await adding.getByRole("button", { name: "Save login" }).click();
		await adding.getByText("Use the site’s address, like accounts.example.com.").waitFor();
		const listed = await context.request.get(at(workspaceId, "/logins"));
		await expect(listed.json()).resolves.toEqual({ logins: [] });
	});
});
