import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { answerOrAbort } from "../src/lib/answer-or-abort.ts";

function unhandledRejections() {
	const seen = vi.fn();
	process.on("unhandledRejection", seen);
	onTestFinished(() => void process.off("unhandledRejection", seen));
	return seen;
}

const afterRejectionsAreReported = () => new Promise((done) => setTimeout(done, 10));

it("asks nothing once the signal is aborted", async () => {
	const ask = vi.fn(async () => new Response("late"));
	const reason = new Error("Stopped");

	await expect(answerOrAbort(ask, AbortSignal.abort(reason))).rejects.toBe(reason);
	expect(ask).not.toHaveBeenCalled();
});

it("passes on an answer that came in time, and stops nothing once it is whole", async () => {
	const { signal, abort } = abortable();
	const stop = vi.fn();
	const ask = async () => new Response("pong", { status: 201 });
	const answer = await answerOrAbort(ask, signal, stop);
	expect(answer.status).toBe(201);
	await expect(answer.text()).resolves.toBe("pong");
	abort();
	await afterRejectionsAreReported();
	expect(stop).not.toHaveBeenCalled();
});

it("cancels an answer whose signal aborts while it is still coming", async () => {
	const unhandled = unhandledRejections();
	const { signal, abort } = abortable();
	const cancel = vi.fn();
	const coming = new Response(new ReadableStream({ cancel }));
	const stop = vi.fn();
	const answer = await answerOrAbort(async () => coming, signal, stop);

	const read = answer.text();
	abort();
	await expect(read).rejects.toBe(signal.reason);
	await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
	await afterRejectionsAreReported();
	expect(stop).toHaveBeenCalledOnce();
	expect(unhandled).not.toHaveBeenCalled();
});

it.each([
	["cancels", () => {}],
	[
		"survives failing to cancel",
		() => {
			throw new Error("Already gone");
		},
	],
])("%s the body of an answer that comes after the abort", async (_, whenCancelled) => {
	const unhandled = unhandledRejections();
	const { signal, abort } = abortable();
	const cancel = vi.fn(whenCancelled);
	let answer = (_: Response) => {};
	const stop = vi.fn();
	const asked = answerOrAbort(() => new Promise((resolve) => (answer = resolve)), signal, stop);

	abort();
	await expect(asked).rejects.toBe(signal.reason);
	expect(stop).toHaveBeenCalledOnce();
	answer(new Response(new ReadableStream({ cancel })));
	await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
	await afterRejectionsAreReported();
	expect(unhandled).not.toHaveBeenCalled();
});

it("swallows a failure that comes after the abort", async () => {
	const unhandled = unhandledRejections();
	const { signal, abort } = abortable();
	let fail = (_: Error) => {};
	const asked = answerOrAbort(() => new Promise((_, reject) => (fail = reject)), signal);

	abort();
	await expect(asked).rejects.toBe(signal.reason);
	fail(new Error("The object was reset"));
	await afterRejectionsAreReported();
	expect(unhandled).not.toHaveBeenCalled();
});

function abortable() {
	const controller = new AbortController();
	return { signal: controller.signal, abort: () => controller.abort(new Error("Stopped")) };
}
