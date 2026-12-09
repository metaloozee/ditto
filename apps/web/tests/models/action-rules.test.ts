// Action rules in Settings (ADR-0015): the owner sees the built-in rule, adds a Never allow rule
// and removes it after asking.
import { describe, expect, it } from "vite-plus/test";

import type { ActionRule } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at } from "./computer.ts";
import { owner } from "./owner.ts";

describe("action rules in Settings", () => {
	it("shows the built-in rule, adds a Never allow rule, and removes it after asking", async () => {
		const { page, context, workspaceId } = await owner();
		const rules = async () =>
			(
				(await (await context.request.get(at(workspaceId, "/rules"))).json()) as {
					rules: ActionRule[];
				}
			).rules;
		await open(page, "/settings");
		const section = page.getByRole("region", { name: "Action rules" });
		const askFirst = section.getByRole("group", { name: "Ask first" });
		await askFirst.getByText("Fill any saved login", { exact: true }).waitFor();
		await askFirst.getByText("Built in").waitFor();

		await section.getByRole("button", { name: "Add a rule" }).click();
		const adding = page.getByRole("dialog", { name: "Add a rule" });
		await adding.getByRole("button", { name: "Add rule" }).click();
		await adding.getByText("Enter the command the rule is for.").waitFor();
		await adding.getByLabel("Command").fill("git push *");
		await adding.getByRole("button", { name: "Add rule" }).click();
		await adding.waitFor({ state: "hidden" });

		const never = section.getByRole("group", { name: "Never allow" });
		await never.getByText("git push *", { exact: true }).waitFor();
		await expect(rules()).resolves.toContainEqual(
			expect.objectContaining({ effect: "deny", kind: "shell", pattern: "git push *" }),
		);

		await never.getByRole("button", { name: "Remove the rule git push *" }).click();
		const confirm = page.getByRole("dialog", { name: "Remove this rule?" });
		await confirm.getByRole("button", { name: "Remove", exact: true }).click();
		await confirm.waitFor({ state: "hidden" });
		await expect.poll(() => section.getByRole("group", { name: "Never allow" }).count()).toBe(0);
		expect((await rules()).map((rule) => rule.pattern)).toEqual(["*"]);
	});
});
