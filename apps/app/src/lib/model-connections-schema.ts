import * as z from "zod/mini";

import {
	CONNECTABLE_KINDS,
	type ConnectionEdit,
	LARGEST_CONTEXT_WINDOW,
	type NewConnection,
	type ProviderAccess,
	SMALLEST_CONTEXT_WINDOW,
} from "./model-connections.ts";

const address = z.string().check(z.trim(), z.maxLength(2048));
const text = (length: number) => z.string().check(z.trim(), z.minLength(1), z.maxLength(length));

const models = z
	.array(
		z.object({
			id: text(200),
			contextWindow: z.int().check(z.gte(SMALLEST_CONTEXT_WINDOW), z.lte(LARGEST_CONTEXT_WINDOW)),
		}),
	)
	.check(
		z.minLength(1),
		z.maxLength(200),
		z.refine((each) => new Set(each.map(({ id }) => id)).size === each.length),
	);

const access = { kind: z.enum(CONNECTABLE_KINDS), url: address, key: text(4096) };

export const accessSchema: z.ZodMiniType<ProviderAccess> = z.object(access);

export const newConnectionSchema: z.ZodMiniType<NewConnection> = z.object({ ...access, models });

export const editSchema: z.ZodMiniType<ConnectionEdit> = z.object({
	name: z.string().check(z.trim(), z.maxLength(80)),
	url: address,
	key: z.optional(text(4096)),
	models,
});
