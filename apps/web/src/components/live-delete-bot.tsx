// Deleting a specialist on live data: what the owner is told first, read as they ask, then the
// deletion, and this browser's own Hoodie and mood for it.
import { useEffect, useState } from "react";

import { DeleteBot } from "#/components/delete-bot.tsx";
import { useForgetFace } from "#/components/hoodie.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { deleteBot, readDeletion } from "#/lib/bots.ts";
import { UNREACHABLE } from "#/lib/model-access-api.ts";
import type { Deletion, Member } from "#/workspace-rpc.ts";

const filesStay = (files: number) =>
	files === 1
		? "Its published file is still in Files."
		: `Its ${files} published files are still in Files.`;

/** Asks about deleting `bot`, once it has read what that would do. Mounted each time it is asked. */
export function LiveDeleteBot({
	workspaceId,
	bot,
	onDeleted,
	onOpenBot,
}: {
	workspaceId: string;
	bot: Member;
	onDeleted: (bot: Member) => void;
	/** Opens the conversation of the bot with this ID, where the unfinished work shows. */
	onOpenBot: (id: string) => void;
}) {
	const { id, name } = bot;
	const [open, setOpen] = useState(false);
	const [deletion, setDeletion] = useState<Deletion>();
	const forgetFace = useForgetFace();
	useEffect(() => {
		let live = true;
		void readDeletion(workspaceId, id).then((read) => {
			if (!live) return;
			if (read) {
				setDeletion(read);
				setOpen(true);
			} else
				toast({
					state: "error",
					message: `${name} can’t be deleted now`,
					description: UNREACHABLE,
				});
		});
		return () => {
			live = false;
		};
	}, [workspaceId, id, name]);
	if (!deletion) return null;
	const { files, unfinished } = deletion;
	return (
		<DeleteBot
			name={name}
			files={files}
			work={[]}
			refused={unfinished && { why: unfinished.why, in: unfinished.in.name }}
			open={open}
			onOpenChange={setOpen}
			onDelete={async () => {
				const answer = await deleteBot(workspaceId, id);
				if (answer !== "deleted") {
					// It got work after the owner was asked.
					if (answer) setDeletion({ files, unfinished: answer });
					return false;
				}
				setOpen(false);
				onDeleted(bot);
				forgetFace(name);
				toast({
					id: "bot-deleted",
					state: "success",
					message: `${name} is deleted`,
					...(files ? { description: filesStay(files) } : {}),
				});
				return true;
			}}
			onOpenWork={() => {
				setOpen(false);
				if (unfinished) onOpenBot(unfinished.in.id);
			}}
		/>
	);
}
