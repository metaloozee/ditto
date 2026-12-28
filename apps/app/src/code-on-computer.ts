const READ = "privateCode:";

interface PrivateCodeRead {
	account: string;
	repositories: string[];
}

export class CodeOnComputer {
	readonly #kv: SyncKvStorage;

	constructor(kv: SyncKvStorage) {
		this.#kv = kv;
	}

	add(worker: string, account: string, repository: string): void {
		const { repositories = [] } = this.#read(worker) ?? {};
		const read = [...new Set([...repositories, repository])];
		this.#kv.put<PrivateCodeRead>(READ + worker, { account, repositories: read });
	}

	of(worker: string): string | undefined {
		return this.#read(worker)?.account;
	}

	repositories(): string[] {
		return [...this.#kv.list<PrivateCodeRead>({ prefix: READ })].flatMap(
			([, { repositories }]) => repositories,
		);
	}

	forget(worker: string): void {
		this.#kv.delete(READ + worker);
	}

	#read(worker: string): PrivateCodeRead | undefined {
		return this.#kv.get<PrivateCodeRead>(READ + worker);
	}
}
