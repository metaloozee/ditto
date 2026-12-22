import type * as z from "zod/mini";

export async function fetchParsed<T>(
	input: string,
	init: RequestInit,
	schema: z.ZodMiniType<T>,
): Promise<T | null> {
	const response = await fetch(input, init).catch(() => null);
	if (!response?.ok) return null;
	return schema.safeParse(await response.json().catch(() => null)).data ?? null;
}
