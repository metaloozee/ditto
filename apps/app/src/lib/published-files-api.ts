import * as z from "zod/mini";

import { fetchParsed } from "./fetch-parsed.ts";
import type { PublishedFile } from "./workspace-files.ts";

const fileSchema: z.ZodMiniType<PublishedFile> = z.object({
	link: z.string(),
	name: z.string(),
	bytes: z.number(),
	publishedAt: z.string(),
	bot: z.object({ name: z.nullable(z.string()), deleted: z.boolean() }),
});

export async function listPublishedFiles(workspaceId: string): Promise<PublishedFile[] | null> {
	const listed = await fetchParsed(
		`/api/workspaces/${workspaceId}/files`,
		{ cache: "no-store" },
		z.object({ files: z.array(fileSchema) }),
	);
	return listed?.files ?? null;
}

export async function deletePublishedFile(link: string): Promise<boolean> {
	const response = await fetch(link, { method: "DELETE" }).catch(() => null);
	return response?.ok ?? false;
}
