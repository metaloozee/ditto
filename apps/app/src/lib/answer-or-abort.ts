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
		void answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
	});
}
