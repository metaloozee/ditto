import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { TurnPublication } from "#/bot-rpc.ts";
import { sentAt } from "#/components/conversation-history.tsx";
import type { WorkspaceFile } from "#/components/files-panel.tsx";
import { deletePublishedFile, listPublishedFiles } from "#/lib/published-files-api.ts";
import type { PublishedFile } from "#/lib/workspace-files.ts";

const shown = ({ publishedAt, bot, ...file }: PublishedFile): WorkspaceFile => ({
	...file,
	...sentAt(publishedAt),
	bot: bot.name === null ? { name: "A deleted bot" } : { name: bot.name, deleted: bot.deleted },
});

/**
 * The workspace's published files for the bot panel, read while it is `open`, and which of the
 * files the page names by link (`named`) the owner has deleted. Turns and tasks keep what they
 * published, so a file is known to be deleted when a list read after it was named leaves it out.
 */
export function usePublishedFiles(workspaceId: string, named: readonly string[], open: boolean) {
	const [read, setRead] = useState<{
		files?: readonly PublishedFile[];
		/** Every link a read has settled: listed then, or deleted. */
		settled: ReadonlySet<string>;
	}>({ settled: new Set() });
	const [failed, setFailed] = useState(false);
	const latest = useRef(0);
	// Deleted from this page, which a read already on its way may still list.
	const removed = useRef(new Set<string>());
	const current = useRef({ named, open });
	useEffect(() => {
		current.current = { named, open };
	});

	const refresh = useCallback(async () => {
		const mine = ++latest.current;
		const asked = current.current.named;
		setFailed(false);
		const answer = await listPublishedFiles(workspaceId);
		if (mine !== latest.current) return;
		if (!answer) {
			setFailed(true);
			return;
		}
		const files = answer.filter(({ link }) => !removed.current.has(link));
		setRead((was) => ({
			files,
			settled: new Set([...was.settled, ...asked, ...files.map(({ link }) => link)]),
		}));
	}, [workspaceId]);

	const unsettled = named.filter((link) => !read.settled.has(link)).join("\n");
	useEffect(() => {
		if (unsettled || open) void refresh();
	}, [unsettled, open, refresh]);
	// One may have been deleted or published elsewhere meanwhile.
	useEffect(() => {
		const onVisible = () => {
			const { named, open } = current.current;
			if (document.visibilityState === "visible" && (named.length || open)) void refresh();
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => document.removeEventListener("visibilitychange", onVisible);
	}, [refresh]);

	const files = useMemo(() => read.files?.map(shown), [read.files]);
	const isDeleted = (link: string) =>
		read.settled.has(link) && !read.files?.some((file) => file.link === link);
	return {
		/** Newest first; undefined until they are read. */
		files,
		/** The last read failed, and the files are as they were before it. */
		failed,
		refresh,
		/** `files` a turn or a task published, each with whether it is deleted. */
		marked: (files: readonly TurnPublication[]) =>
			files.map((file) => ({ ...file, deleted: isDeleted(file.link) })),
		/** Deletes a file. Answers whether it is gone. */
		remove: async (link: string) => {
			if (!(await deletePublishedFile(link))) return false;
			removed.current.add(link);
			setRead((was) => ({
				files: was.files?.filter((file) => file.link !== link),
				settled: new Set([...was.settled, link]),
			}));
			return true;
		},
	};
}
