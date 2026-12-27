function untilAborted(answer: Response, signal: AbortSignal): Response {
	if (!answer.body) return answer;
	const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
	void answer.body.pipeTo(writable, { signal }).catch(() => {});
	return new Response(readable, answer);
}

export async function answerOrAbort(
	ask: () => Promise<Response>,
	signal: AbortSignal | null | undefined,
): Promise<Response> {
	if (!signal) return ask();
	signal.throwIfAborted();
	return new Promise((resolve, reject) => {
		const answer = ask();
		const abort = () => {
			reject(signal.reason);
			void answer.then((late) => late.body?.cancel()).catch(() => {});
		};
		signal.addEventListener("abort", abort, { once: true });
		void answer
			.then((response) => resolve(untilAborted(response, signal)), reject)
			.finally(() => signal.removeEventListener("abort", abort));
	});
}
