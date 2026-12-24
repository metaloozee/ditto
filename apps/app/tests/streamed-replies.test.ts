import { expect, it, vi } from "vite-plus/test";

import type { Turn } from "../src/bot-rpc.ts";
import { streamedReplies } from "../src/lib/streamed-replies.ts";

const turn = (id: string, reply: string, status: Turn["status"] = "running"): Turn => ({
	id,
	pair: { connectionId: "c", model: "m" },
	message: "Hello",
	reply,
	status,
	startedAt: "2026-01-01T00:00:00.000Z",
});

const nothing = () => undefined;

it("adds each piece to the reply and tells only that turn", () => {
	const replies = streamedReplies();
	const mine = vi.fn();
	const other = vi.fn();
	replies.listen("a", mine);
	replies.listen("b", other);
	replies.take("ditto", { type: "turn", turn: turn("a", "") }, nothing);
	replies.take("ditto", { type: "delta", turnId: "a", at: 0, text: "Good " }, nothing);
	replies.take("ditto", { type: "delta", turnId: "a", at: 5, text: "morning" }, nothing);

	expect(replies.read("a")).toBe("Good morning");
	expect(mine).toHaveBeenCalledTimes(3);
	expect(other).not.toHaveBeenCalled();
});

it("ignores a piece it already has and one that would leave a gap", () => {
	const replies = streamedReplies();
	replies.take("ditto", { type: "delta", turnId: "a", at: 4, text: "!" }, () => "Good");
	replies.take("ditto", { type: "delta", turnId: "a", at: 0, text: "Go" }, nothing);
	replies.take("ditto", { type: "delta", turnId: "a", at: 9, text: "late" }, nothing);

	expect(replies.read("a")).toBe("Good!");
});

it("ends on what the server stored", () => {
	const replies = streamedReplies();
	replies.take("ditto", { type: "turn", turn: turn("a", "Dra") }, nothing);
	replies.take("ditto", { type: "turn", turn: turn("a", "Final", "completed") }, nothing);

	expect(replies.read("a")).toBe("Final");
	replies.take("ditto", { type: "turn", turn: turn("old", "Stored", "completed") }, nothing);
	expect(replies.read("old")).toBeUndefined();
});

it("lets go of a reply the exchange now holds, and of all a deleted bot wrote", () => {
	const replies = streamedReplies();
	replies.take("ditto", { type: "turn", turn: turn("a", "Mine") }, nothing);
	replies.take("writer", { type: "turn", turn: turn("b", "Theirs") }, nothing);
	replies.forget("writer");
	expect(replies.read("b")).toBeUndefined();
	expect(replies.read("a")).toBe("Mine");

	replies.settle(["a", undefined]);
	expect(replies.held()).toBe(false);
});
