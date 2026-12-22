import type { R2Object } from "@cloudflare/workers-types";
import { env } from "cloudflare:workers";

import type { Member } from "../workspace-rpc.ts";
import { type PublishedFile, publishedLink, requestedFileKey } from "./workspace-files.ts";

export const noSuchFile = () =>
	Response.json({ error: "No such file. It may have been deleted." }, { status: 404 });

export async function publishedObjects(workspaceId: string): Promise<R2Object[]> {
	const prefix = `${workspaceId}/published/`;
	const stored: R2Object[] = [];
	let cursor: string | undefined;
	do {
		const page = await env.FILES.list({ prefix, cursor, include: ["customMetadata"] });
		stored.push(...page.objects);
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor);
	return stored;
}

export async function publishedFiles(
	workspaceId: string,
	team: () => Promise<{ members: Member[]; deleted: Member[] }>,
): Promise<PublishedFile[]> {
	const prefix = `${workspaceId}/published/`;
	const stored = await publishedObjects(workspaceId);
	const { members, deleted } = await team();
	return stored
		.map(({ key, size, uploaded, customMetadata }) => {
			const member = members.find(({ id }) => id === customMetadata?.bot);
			const former = deleted.find(({ id }) => id === customMetadata?.bot);
			const name = key.slice(prefix.length);
			return {
				link: publishedLink(workspaceId, name),
				name: name.slice(name.lastIndexOf("/") + 1),
				bytes: size,
				publishedAt: customMetadata?.publishedAt ?? uploaded.toISOString(),
				bot: {
					name: customMetadata?.botName ?? (member ?? former)?.name ?? null,
					deleted: !member,
				},
			};
		})
		.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

export async function deletePublishedFile(workspaceId: string, path: string): Promise<Response> {
	const key = requestedFileKey(workspaceId, path);
	if (!key?.startsWith(`${workspaceId}/published/`)) return noSuchFile();
	await env.FILES.delete(key);
	return new Response(null, { status: 204 });
}

export async function serveFile(workspaceId: string, path: string): Promise<Response> {
	const key = requestedFileKey(workspaceId, path);
	const object = key === null ? null : await env.FILES.get(key);
	if (!object) return noSuchFile();

	const headers = new Headers();
	object.writeHttpMetadata(headers);
	headers.set("etag", object.httpEtag);
	headers.set("cache-control", "private, no-store");
	headers.set("content-security-policy", "sandbox");
	headers.set("x-content-type-options", "nosniff");
	return new Response(object.body, { headers });
}
