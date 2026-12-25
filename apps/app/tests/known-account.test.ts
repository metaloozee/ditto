import { expect, it, vi } from "vite-plus/test";

import type { Account } from "../src/components/account.tsx";
import { accountMemory } from "../src/lib/known-account.ts";

const ada: Account = { displayName: "Ada", email: "ada@example.com", methods: ["email"] };

const never = () => new Promise<Account | null>(() => {});

it("answers a second visit without waiting for the server", async () => {
	const read = vi.fn<() => Promise<Account | null>>().mockResolvedValueOnce(ada);
	const memory = accountMemory(read);
	await memory.recall();
	read.mockImplementation(never);

	await expect(memory.recall()).resolves.toEqual(ada);
	expect(read).toHaveBeenCalledTimes(2);
});

it("tells the router once the session has ended, and then asks again", async () => {
	const read = vi.fn<() => Promise<Account | null>>().mockResolvedValueOnce(ada);
	const memory = accountMemory(read);
	const changed = vi.fn();
	memory.follow({ rendered: () => undefined, changed });
	await memory.recall();
	read.mockResolvedValue(null);
	await memory.recall();

	await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
	await expect(memory.recall()).resolves.toBeNull();
});

it("keeps showing the account when the server can’t be reached", async () => {
	const read = vi.fn<() => Promise<Account | null>>().mockResolvedValueOnce(ada);
	const memory = accountMemory(read);
	const changed = vi.fn();
	memory.follow({ rendered: () => undefined, changed });
	await memory.recall();
	read.mockRejectedValue(new Error("offline"));
	await memory.recall();
	await Promise.resolve();

	await expect(memory.recall()).resolves.toEqual(ada);
	expect(changed).not.toHaveBeenCalled();
});

it("drops an answer that was asked for before signing out", async () => {
	let answer: (account: Account) => void = () => {};
	const read = vi
		.fn<() => Promise<Account | null>>()
		.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
		.mockResolvedValue(null);
	const memory = accountMemory(read);
	const asked = memory.recall();
	memory.forget();
	answer(ada);
	await asked;

	await expect(memory.recall()).resolves.toBeNull();
});

it("starts from the account the server rendered, and only once", async () => {
	const read = vi.fn<() => Promise<Account | null>>().mockResolvedValue(null);
	const memory = accountMemory(read);
	const changed = vi.fn();
	memory.follow({ rendered: () => ada, changed });

	await expect(memory.recall()).resolves.toEqual(ada);
	await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
	await expect(memory.recall()).resolves.toBeNull();
});
