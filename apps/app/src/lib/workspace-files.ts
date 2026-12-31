import type { TurnPublication } from "../bot-rpc.ts";

export interface PublishedFile extends TurnPublication {
	publishedAt: string;
	bot: { name: string | null; deleted: boolean };
}

export const FILE_KINDS = ["published", "screenshots", "home"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const WORKSPACE_ID = /^[a-z0-9-]+$/;
// oxlint-disable-next-line no-control-regex -- file names with control characters are refused
const UNSAFE = /[\u0000-\u001f\u007f\\/]/;

export function fileKey(workspaceId: string, kind: FileKind, name: string): string | null {
	if (!WORKSPACE_ID.test(workspaceId)) return null;
	const segments = name.split("/");
	if (!segments.every(isSafeSegment)) return null;
	return `${workspaceId}/${kind}/${segments.join("/")}`;
}

export const publishedLink = (workspaceId: string, name: string) =>
	`/api/workspaces/${workspaceId}/files/published/${name.split("/").map(encodeURIComponent).join("/")}`;

const PUBLISHED = /^\/api\/workspaces\/([^/]+)\/files\/(published\/[^?#]+)$/;

export function publishedNameIn(link: string): string | null {
	const [, workspaceId, path] = PUBLISHED.exec(link) ?? [];
	const key = workspaceId && path && requestedFileKey(workspaceId, path);
	return key ? key.slice(`${workspaceId}/published/`.length) : null;
}

export function requestedFileKey(workspaceId: string, encodedPath: string): string | null {
	const [kind, ...encoded] = encodedPath.split("/");
	if (!isFileKind(kind)) return null;
	const segments: string[] = [];
	for (const segment of encoded) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(segment);
		} catch {
			return null;
		}
		if (!isSafeSegment(decoded)) return null;
		segments.push(decoded);
	}
	return fileKey(workspaceId, kind, segments.join("/"));
}

const isFileKind = (kind: string | undefined): kind is FileKind =>
	FILE_KINDS.some((known) => known === kind);

function isSafeSegment(segment: string): boolean {
	return segment !== "" && segment !== "." && segment !== ".." && !UNSAFE.test(segment);
}
