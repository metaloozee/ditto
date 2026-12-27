export const LONGEST_SILENCE_MS = 10 * 60_000;

interface OpenRequest {
	controller: AbortController;
	silence?: ReturnType<typeof setTimeout>;
	costSoFar?: () => number | undefined;
}

export class OpenRequests {
	readonly #open = new Map<string, OpenRequest>();
	readonly #settle: (id: string, cost: number | undefined) => void;

	constructor(settle: (id: string, cost: number | undefined) => void) {
		this.#settle = settle;
	}

	open(id: string): AbortSignal {
		const controller = new AbortController();
		this.#open.set(id, { controller });
		this.heard(id);
		return controller.signal;
	}

	heard(id: string): void {
		const request = this.#open.get(id);
		if (!request) return;
		clearTimeout(request.silence);
		request.silence = setTimeout(
			() => this.stop(id, "The provider fell silent"),
			LONGEST_SILENCE_MS,
		);
	}

	costs(id: string, costSoFar: () => number | undefined): void {
		const request = this.#open.get(id);
		if (request) request.costSoFar = costSoFar;
	}

	stop(id: string, reason: string): void {
		const request = this.#open.get(id);
		if (!request) return;
		this.close(id);
		this.#settle(id, request.costSoFar?.());
		request.controller.abort(new Error(reason));
	}

	close(id: string): void {
		clearTimeout(this.#open.get(id)?.silence);
		this.#open.delete(id);
	}
}
