import { createHash } from "node:crypto";

import { vi } from "vite-plus/test";

import type { TransactionalKv } from "../src/timeline.ts";

export function replayableIds(): void {
	let made = 0;
	vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
		const digest = createHash("sha256").update(String(made++)).digest("hex");
		return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
	});
}

function frozenCopy<T>(value: T): T {
	const freeze = (part: unknown): void => {
		if (typeof part !== "object" || part === null) return;
		for (const inner of Object.values(part)) freeze(inner);
		Object.freeze(part);
	};
	const copy = structuredClone(value);
	freeze(copy);
	return copy;
}

export function memoryStorage() {
	let rows = new Map<string, unknown>();
	const kv = {
		get: <T>(key: string) => rows.get(key) as T | undefined,
		put: <T>(key: string, value: T) => void rows.set(key, frozenCopy(value)),
		delete: (key: string) => rows.delete(key),
		list: <T>({ prefix = "", startAfter = "" }: { prefix?: string; startAfter?: string } = {}) =>
			[...rows]
				.filter((row): row is [string, T] => row[0].startsWith(prefix) && row[0] > startAfter)
				.sort(([a], [b]) => (a < b ? -1 : 1))
				.values(),
	};
	const transactionSync = <T>(work: () => T): T => {
		const before = new Map(rows);
		try {
			return work();
		} catch (error) {
			rows = before;
			throw error;
		}
	};
	return {
		storage: { kv, transactionSync } satisfies TransactionalKv,
		rows: () => Object.fromEntries(rows),
	};
}
