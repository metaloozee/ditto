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

it("leaves an answer that came in time alone when the signal aborts later", async () => {
	const { signal, abort } = abortable();
	const cancel = vi.fn();
	const answer = new Response(new ReadableStream({ cancel }));

	await expect(answerOrAbort(async () => answer, signal)).resolves.toBe(answer);
	abort();
	await afterRejectionsAreReported();
	expect(cancel).not.toHaveBeenCalled();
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
	const asked = answerOrAbort(() => new Promise((resolve) => (answer = resolve)), signal);

	abort();
	await expect(asked).rejects.toBe(signal.reason);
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
