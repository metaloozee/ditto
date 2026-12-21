import type { R2Object } from "@cloudflare/workers-types";
import { env } from "cloudflare:workers";

import type { Member } from "../workspace-rpc.ts";
import { type PublishedFile, publishedLink, requestedFileKey } from "./workspace-files.ts";

// A missing file, another account's and an unsafe path answer alike, so keys can't be probed.
export const noSuchFile = () =>
	Response.json({ error: "No such file. It may have been deleted." }, { status: 404 });

/** Every stored file the workspace's bots published, with its metadata, in key order. */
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

/** Every file the workspace's bots published, newest first. `team` reads who is on it and who was deleted. */
export async function publishedFiles(
	workspaceId: string,
	team: () => Promise<{ members: Member[]; deleted: Member[] }>,
): Promise<PublishedFile[]> {
	const prefix = `${workspaceId}/published/`;
	const stored = await publishedObjects(workspaceId);
	// Read after the files, so a bot created meanwhile doesn't look deleted.
	const { members, deleted } = await team();
	return stored
		.map(({ key, size, uploaded, customMetadata }) => {
			const member = members.find(({ id }) => id === customMetadata?.bot);
			// One published before files kept their bot's name.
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

/**
 * Deletes the published file at `path`, as `serveFile` takes it. One already gone counts as
 * deleted. The workspace's other files, such as its backup, aren't the owner's to delete here.
 */
export async function deletePublishedFile(workspaceId: string, path: string): Promise<Response> {
	const key = requestedFileKey(workspaceId, path);
	if (!key?.startsWith(`${workspaceId}/published/`)) return noSuchFile();
	await env.FILES.delete(key);
	return new Response(null, { status: 204 });
}

/**
 * Serves `GET /api/workspaces/<id>/files/<kind>/<name>` from the private bucket, once the
 * gateway admitted the owner. `path` is the raw remainder after `files/`, before any router
 * decoding: `requestedFileKey` decodes each segment once. The key's workspace is the admitted
 * ID, never anything in the path.
 */
export async function serveFile(workspaceId: string, path: string): Promise<Response> {
	const key = requestedFileKey(workspaceId, path);
	const object = key === null ? null : await env.FILES.get(key);
	if (!object) return noSuchFile();

	const headers = new Headers();
	object.writeHttpMetadata(headers);
	headers.set("etag", object.httpEtag);
	headers.set("cache-control", "private, no-store");
	// A published page runs as an opaque origin with no scripts, never as the app.
	headers.set("content-security-policy", "sandbox");
	headers.set("x-content-type-options", "nosniff");
	return new Response(object.body, { headers });
}
