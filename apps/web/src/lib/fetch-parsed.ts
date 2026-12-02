import type * as z from "zod/mini";

/**
 * Fetches `input` and parses its JSON with `schema`. Null when the request didn't go through, the
 * answer wasn't a success, or its body isn't what `schema` reads.
 */
export async function fetchParsed<T>(
	input: string,
	init: RequestInit,
	schema: z.ZodMiniType<T>,
): Promise<T | null> {
	const response = await fetch(input, init).catch(() => null);
	if (!response?.ok) return null;
	return schema.safeParse(await response.json().catch(() => null)).data ?? null;
}
