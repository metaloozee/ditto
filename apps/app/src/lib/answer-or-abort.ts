function untilAborted(answer: Response, signal: AbortSignal, stop: () => void): Response {
	if (!answer.body) return answer;
	let abort = () => {};
	const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
		start: (controller) => {
			abort = () => {
				controller.error(signal.reason);
				stop();
			};
		},
	});
	signal.addEventListener("abort", abort, { once: true });
	void answer.body
		.pipeTo(writable)
		.catch(() => {
			if (!signal.aborted) stop();
		})
		.finally(() => signal.removeEventListener("abort", abort));
	return new Response(readable, answer);
}

export async function answerOrAbort(
	ask: () => Promise<Response>,
	signal: AbortSignal | null | undefined,
	stop: () => void = () => {},
): Promise<Response> {
	if (!signal) return ask();
	signal.throwIfAborted();
	return new Promise((resolve, reject) => {
		const answer = ask();
		const abort = () => {
			reject(signal.reason);
			stop();
			void answer.then((late) => late.body?.cancel()).catch(() => {});
		};
		signal.addEventListener("abort", abort, { once: true });
		void answer
			.then((response) => {
				if (!signal.aborted) resolve(untilAborted(response, signal, stop));
			}, reject)
			.finally(() => signal.removeEventListener("abort", abort));
	});
}
