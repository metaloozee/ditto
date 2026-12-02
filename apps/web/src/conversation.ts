// A bot's lifetime conversation, as its Bot object keeps it: Pi's transcript, run through the
// Agents SDK's Pi harness, and Ditto's own append-only log of what the owner and the bot said.

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
	type AssistantMessage,
	type Credential,
	createModels,
	type ImageContent,
	InMemoryCredentialStore,
	type Message,
	type Provider,
	type TextContent,
} from "@earendil-works/pi-ai";
import { CLOUDFLARE_GATEWAY_BINDING_AUTH_SENTINEL } from "@earendil-works/pi-ai/api/cloudflare-ai-binding";
import { cloudflareWorkersAIProvider } from "@earendil-works/pi-ai/providers/cloudflare-workers-ai";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { opencodeProvider } from "@earendil-works/pi-ai/providers/opencode";
import {
	AssistantEntry,
	CompactionEntry,
	type ContextEdit,
	type ConversationInit,
	type Cursor,
	type EntryDraft,
	type EntryId,
	type EntryQuery,
	createRegistry,
	type EntryRecord,
	GenerationTask,
	Harness,
	hook,
	type Page,
	type PromptSection,
	type ToolRegistration,
	UserEntry,
} from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";
import { PiHarness, ROOT_SESSION } from "agents/harness/pi";

import {
	type FoundMessage,
	type LoggedMessage,
	searched,
	type TranscriptMessage,
} from "./bot-rpc.ts";

/** The Pi providers a turn can run on: the ChatGPT plan, OpenCode and the included model. */
export type ProviderId = "openai" | "opencode" | "cloudflare-workers-ai";

/**
 * How one turn's requests go out: the provider and model of its pair, the credential its grant
 * gave, and the fetch every request of the turn takes.
 */
export interface Transport {
	provider: ProviderId;
	model: string;
	/** For the ChatGPT plan and OpenCode; the included model's requests carry none. */
	credential?: Credential;
	fetch: typeof globalThis.fetch;
	/** Where the model is reached instead of its catalogued base URL. */
	baseUrl?: string;
	/** Whether the model is offered the bot's tools. */
	tools: boolean;
}

/** How a run ended, as Pi settled it. */
export type Outcome =
	| { ended: "answered" }
	| { ended: "stopped" }
	| { ended: "failed"; error: string };

/** One earlier exchange, written into a new transcript before Pi ran any turn of the bot. */
export interface Earlier {
	message: string;
	reply: string;
}

/** The bot's instructions, sent with every turn until bots carry their own. */
const INSTRUCTIONS = "You are Ditto, the owner's Chief of Staff. Reply plainly and briefly.";

/** The longest settling a turn an eviction cut off waits for Pi to end it. */
const CUT_OFF_WAIT_MS = 10_000;

/** The most tool rounds one turn may take, so a model that keeps calling tools still ends. */
const TOOL_ROUNDS = 8;

const NO_USAGE: AssistantMessage["usage"] = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** What a turn may do on the workspace's shared computer, for the bot that holds the turn. */
export interface Computer {
	/**
	 * Loads `url` on the shared computer for turn `turnId`, and says how it went, for the model.
	 * `pause` when the load raised a site request, which ends the run until the owner answers.
	 */
	openPage(turnId: string, url: string): Promise<{ text: string; pause: boolean }>;
}

const currentTime: ToolRegistration = {
	name: "current_time",
	description: "Returns the current date and time in UTC, as ISO 8601. Takes no arguments.",
	parameters: obj({}),
	replay: "safe",
	execute: async () => ({ output: [{ type: "text", text: new Date().toISOString() }] }),
};

/** The text of an assistant message, across its text parts. */
const textOf = (message: Pick<AssistantMessage, "content">) =>
	message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");

/** What the model said in `entries` after entry `after`, across its rounds. */
function said(entries: readonly EntryRecord[], after: number): string {
	return entries
		.filter((entry) => entry.id > after && AssistantEntry.is(entry))
		.flatMap((entry) => entry.model ?? [])
		.flatMap((message) => (message.role === "assistant" ? [textOf(message)] : []))
		.join("");
}

/** Where the last of `items` that `matches` is, or -1. */
function lastIndex<T>(items: readonly T[], matches: (item: T) => boolean): number {
	for (let index = items.length - 1; index >= 0; index--) {
		const item = items[index];
		if (item !== undefined && matches(item)) return index;
	}
	return -1;
}

/** How an attempt Pi leaves out of the model's context ended. */
const LEFT_OUT = new Set<AssistantMessage["stopReason"]>(["aborted", "error"]);

/**
 * The last turn's attempts in `entries` that Pi leaves out of the model's context, stopped or
 * failed, and that nothing has edited since.
 */
function leftOut(entries: readonly EntryRecord[]) {
	const edited = new Set(entries.flatMap((entry) => entry.edits ?? []).map((edit) => edit.target));
	const asked = lastIndex(entries, (entry) => UserEntry.is(entry));
	return entries.slice(asked + 1).flatMap((entry) => {
		if (!AssistantEntry.is(entry) || edited.has(entry.id)) return [];
		const message = entry.model?.find(
			(each): each is AssistantMessage => each.role === "assistant",
		);
		return message && LEFT_OUT.has(message.stopReason) ? [{ id: entry.id, message }] : [];
	});
}

/** Why the last assistant message in `entries` failed, in the provider's words. */
function lastError(entries: readonly EntryRecord[]): string {
	const failed = entries
		.flatMap((entry) => entry.model ?? [])
		.filter(
			(message): message is AssistantMessage =>
				message.role === "assistant" && message.stopReason === "error",
		)
		.at(-1);
	return failed?.errorMessage ?? "";
}

/** What the model gets in place of a screenshot from an earlier turn. */
const SCREENSHOT_LEFT_OUT: TextContent = {
	type: "text",
	text: "(A screenshot from an earlier turn, left out to save room.)",
};

const withoutImages = (parts: readonly (TextContent | ImageContent)[]) =>
	parts.map((part) => (part.type === "image" ? SCREENSHOT_LEFT_OUT : part));

/**
 * `messages` with the screenshots of earlier turns left out, each as a note: they are large, and
 * the turn they were taken for is over. The running turn, from its owner's message on, keeps its
 * own. Pi's entries keep every one.
 */
function withoutEarlierScreenshots(messages: readonly Message[]): readonly Message[] {
	const asked = lastIndex(messages, (message) => message.role === "user");
	return messages.map((message, index) => {
		if (index >= asked) return message;
		if (message.role === "toolResult")
			return { ...message, content: withoutImages(message.content) };
		if (message.role === "user" && typeof message.content !== "string") {
			return { ...message, content: withoutImages(message.content) };
		}
		return message;
	});
}

/**
 * What a summary can't be trusted to keep word for word: links, task and issue keys such as
 * PLAT-482, UUIDs, and issue numbers such as #73.
 */
const REFERENCE =
	/https?:\/\/[^\s<>"'`]+|\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\b|\b[A-Z][A-Z0-9]{1,9}-\d+\b|(?<![\w&#])#\d+\b/g;

/** The most references a summary carries, the newest. */
const REFERENCES_KEPT = 100;

/** How many entries one page of a scan reads. */
const SCAN_PAGE = 100;

/** Every word of `message` the model saw: its text, and the arguments of its tool calls. */
function wordsOf(message: Message): string {
	if (typeof message.content === "string") return message.content;
	return message.content
		.map((part) => {
			if (part.type === "text") return part.text;
			if (part.type === "toolCall") return JSON.stringify(part.arguments);
			return "";
		})
		.join("\n");
}

/** One page of a conversation's raw history at a time, as Pi's `entries()` reads it. */
type EntryPages = (
	query: Omit<EntryQuery, "conversationId">,
	cursor: Cursor | undefined,
) => Promise<Page<EntryRecord, Cursor>>;

/** Each entry `query` selects, page by page. */
async function* scan(pages: EntryPages, query: Omit<EntryQuery, "conversationId">) {
	let cursor: Cursor | undefined;
	do {
		const page = await pages(query, cursor);
		yield* page.items;
		cursor = page.next;
	} while (cursor);
}

/**
 * The exact references in the entries before `head`, the first entry a summary kept: what the
 * model said and was told there, edits included. The newest `REFERENCES_KEPT`, oldest first.
 */
async function referencesBefore(pages: EntryPages, head: EntryId): Promise<string[]> {
	const found = new Set<string>();
	for await (const entry of scan(pages, { maxEntryId: head, order: "descending" })) {
		if (entry.id === head) continue;
		const messages = [
			...(entry.model ?? []),
			...(entry.edits ?? []).flatMap((edit) => edit.messages ?? []),
		];
		const matched = messages.flatMap((message) => wordsOf(message).match(REFERENCE) ?? []);
		// Newest first within the entry too, so the cap drops the oldest.
		for (const reference of matched.reverse()) {
			found.add(reference.startsWith("http") ? reference.replace(/[.,;:!?)\]}]+$/, "") : reference);
		}
		if (found.size >= REFERENCES_KEPT) break;
	}
	return [...found].slice(0, REFERENCES_KEPT).reverse();
}

/** The text of a user message. */
const userText = (message: Message | undefined) =>
	message?.role === "user" ? wordsOf(message) : undefined;

/** What a request made while no turn runs gets: nothing leaves without a turn's grant. */
const refused: typeof globalThis.fetch = async () => {
	throw new Error("No turn is running");
};

/**
 * A provider that sends each request through the running turn's transport: its fetch, and its
 * base URL when it names one. Pi resolves models against these at each request.
 */
function routed(base: Provider, transport: () => Transport | null): Provider {
	const through = <O extends { fetch?: typeof globalThis.fetch }>(options: O | undefined) => ({
		...options,
		fetch: transport()?.fetch ?? refused,
	});
	const moved = <M extends { baseUrl: string }>(model: M): M => {
		const baseUrl = transport()?.baseUrl;
		return baseUrl ? { ...model, baseUrl } : model;
	};
	return new Proxy(base, {
		get(target, property) {
			if (property === "stream") {
				return (...[model, context, options]: Parameters<Provider["stream"]>) =>
					target.stream(moved(model), context, through(options));
			}
			if (property === "streamSimple") {
				return (...[model, context, options]: Parameters<Provider["streamSimple"]>) =>
					target.streamSimple(moved(model), context, through(options));
			}
			const value: unknown = Reflect.get(target, property, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

/**
 * Pi, hosted in the Bot object by the Agents SDK's `PiHarness`, holding the bot's one lifetime
 * conversation as its root session. Ditto runs one turn at a time through it and keeps its
 * own queue, interruptions and grants: Pi never retries or queues on its own, and compacts only
 * within a turn.
 */
export class Conversation {
	readonly harness: PiHarness;
	readonly #credentials = new InMemoryCredentialStore();
	readonly #registry = createRegistry();
	readonly #models = createModels({
		credentials: this.#credentials,
		// No ambient env or files: a request uses only the credential its turn was granted.
		authContext: { env: async () => undefined, fileExists: async () => false },
	});
	/** How the running turn's requests go out; null while no turn runs. */
	#transport: Transport | null = null;
	/** The reply so far of an interrupted turn this run carries on, sent back as the model's. */
	#carryOn: { reply: string; api: AssistantMessage["api"] } | null = null;
	/** The running turn's ID; null while no turn runs. */
	#turnId: string | null = null;
	/**
	 * The tools a bot's model may call. Offered on the included model only so far: on the
	 * ChatGPT plan, Pi sends their declarations as a second `developer` item, which no recorded
	 * run of the plan-usage flow has carried.
	 */
	readonly #tools: { name: string; tools: ToolRegistration[] };
	/**
	 * What this instance has read of the conversation: up to which entry, and the newest summary
	 * there, with the exact references in what it summarized.
	 */
	#read: {
		upTo: EntryId;
		summary: { text: string; references: string[] } | null;
	} | null = null;

	/**
	 * `tools` are the bot's own, offered after `current_time` and `open_page`; `sections` follow
	 * the instructions in the system prompt, rendered before each request.
	 */
	constructor(
		computer: Computer,
		{ tools = [], sections = [] }: { tools?: ToolRegistration[]; sections?: PromptSection[] } = {},
	) {
		// The only desktop tool (#49): it loads a page and reports what the computer's filter refused.
		const parameters = obj({ url: str() });
		const openPage: ToolRegistration<typeof parameters> = {
			name: "open_page",
			description:
				"Opens a web page on the workspace's shared computer and says whether it loaded, or which sites its filter blocked. Takes the page's http or https URL.",
			parameters,
			replay: "safe",
			execute: async ({ url }) => {
				const turnId = this.#turnId;
				if (!turnId) return { output: [{ type: "text", text: "No turn is running." }] };
				const { text, pause } = await computer.openPage(turnId, url);
				// A blocked page ends the run with no further request: the turn waits for the owner.
				return { output: [{ type: "text", text }], control: { terminate: pause } };
			},
		};
		this.#tools = { name: "ditto.tools", tools: [currentTime, openPage, ...tools] };
		this.#registry.install({
			name: "ditto",
			sections: [{ key: "preamble", render: () => INSTRUCTIONS, tag: false }, ...sections],
			hooks: [
				hook(GenerationTask, {
					beforeRequest: async ({ messages }, api, context) => {
						const pages: EntryPages = (query, cursor) =>
							api.entries(query, SCAN_PAGE, cursor, context);
						const sent = withoutEarlierScreenshots(this.#carryingOn(messages));
						return { messages: await this.#withReferences(sent, pages) };
					},
				}),
			],
		});
		const models = this.#models;
		const transport = () => this.#transport;
		models.setProvider(routed(openaiProvider(), transport));
		models.setProvider(routed(opencodeProvider(), transport));
		models.setProvider(routed(cloudflareWorkersAIProvider(), transport));
		this.harness = new PiHarness({
			harness: async ({ storage, context, onWake }) => {
				await this.#gatewayStandIn();
				return Harness.open(
					storage,
					{
						models,
						registry: this.#registry,
						onWake,
						// Credentials backs off with its probes and Ditto queues behind a fault, so Pi
						// never retries. It compacts only within a turn, on the turn's grant, once a
						// request would pass what the turn's model leaves for an answer: never in the
						// background, where no turn's credential is held.
						settings: {
							retry: { enabled: false },
							compaction: { enabled: true, backgroundTokens: 0 },
						},
					},
					context,
				);
			},
			defaults: { maxTurns: TOOL_ROUNDS },
		});
	}

	/**
	 * Creates the root session, writing `earlier` into it first, unless it exists already: then
	 * nothing is written, so opening twice adds nothing. `earlier` is only read when it is written.
	 */
	async open(earlier: () => Promise<Earlier[]>): Promise<void> {
		const sessions = await this.harness.sessions.list();
		if (sessions.some((session) => session.id === ROOT_SESSION)) return;
		const exchanges = await earlier();
		await this.harness.root({ init: seed(exchanges) });
	}

	/**
	 * Runs `turn` through `transport` and calls `onText` with each piece of the reply as Pi
	 * commits it. A turn interrupted before it answered carries on from `turn.reply`. A paused
	 * turn carries on as its own `operation`, with `message` saying what the owner answered.
	 * Settles once Pi settles the turn's operation; aborting `signal` stops it.
	 */
	async run(
		turn: { id: string; message: string; reply: string; operation?: string },
		transport: Transport,
		signal: AbortSignal,
		onText: (text: string) => void,
	): Promise<Outcome> {
		const session = this.harness.session();
		// A new turn: what the last one said before it ended early is the model's from now on.
		if (!turn.reply) await this.#keepLastReplySoFar(await session.messages());
		const stop = () => void session.abort().catch(() => {});
		let watch: Awaited<ReturnType<typeof session.watch>> | undefined;
		try {
			this.#transport = transport;
			this.#turnId = turn.id;
			if (transport.credential) {
				const credential = transport.credential;
				await this.#credentials.modify(transport.provider, async () => credential);
			}
			if (transport.tools) this.#registry.install(this.#tools);
			else this.#registry.uninstall(this.#tools);
			watch = await session.watch();
			const start = watch.value.entries.at(-1)?.id ?? watch.value.before ?? 0;
			let shown = "";
			const show = (text: string) => {
				if (!text.startsWith(shown) || text === shown) return;
				onText(text.slice(shown.length));
				shown = text;
			};
			watch.start(async (call) => {
				if (call.kind !== "value") return;
				const live = call.value.docs["pi.live"] as { generation?: { message?: AssistantMessage } };
				const partial = live.generation?.message;
				show(said(call.value.entries, start) + (partial ? textOf(partial) : ""));
			});
			signal.addEventListener("abort", stop, { once: true });
			await session.setModel({ provider: transport.provider, id: transport.model });
			// Set before the run starts: a turn stored before Pi held the conversation is new to Pi,
			// yet carries on from its reply so far too.
			const model = this.#models.getModel(transport.provider, transport.model);
			const carryOn = turn.reply && model ? { reply: turn.reply, api: model.api } : null;
			this.#carryOn = carryOn;
			// The same operation twice is one submission: a turn Pi already has is carried on.
			const submitted = await session.submit(turn.message, {
				operationId: turn.operation ?? turn.id,
				whenBusy: "reject",
			});
			const operation = submitted.accepted
				? submitted.operationId
				: (await session.continue({ operationId: crypto.randomUUID() })).operationId;
			if (signal.aborted) stop();
			const settled = await session.wait(operation);
			const entries = await session.messages();
			show(said(entries, start));
			if (settled.status === "done") {
				if (carryOn) await this.#keepWhole(entries, start, carryOn.reply);
				return { ended: "answered" };
			}
			if (signal.aborted || settled.reason === "aborted") return { ended: "stopped" };
			// A turn that used up its tool rounds, or found nothing left to answer, still ended.
			if (settled.reason === "turn_limit" || settled.reason === "nothing_to_answer") {
				return { ended: "answered" };
			}
			return { ended: "failed", error: lastError(entries) || (settled.reason ?? "") };
		} finally {
			signal.removeEventListener("abort", stop);
			await watch?.stop();
			this.#carryOn = null;
			this.#transport = null;
			this.#turnId = null;
			if (transport.credential) await this.#credentials.delete(transport.provider);
		}
	}

	/**
	 * Pi wants a Cloudflare key and account before it sends to the included model. Neither is
	 * sent: each request goes to the account's Credentials object, which adds what the gateway
	 * needs.
	 */
	#gatewayStandIn(): Promise<unknown> {
		return this.#credentials.modify("cloudflare-workers-ai", async () => ({
			type: "api_key",
			key: CLOUDFLARE_GATEWAY_BINDING_AUTH_SENTINEL,
			env: { CLOUDFLARE_ACCOUNT_ID: "binding" },
		}));
	}

	/**
	 * Sends `prompt` under `system` to `transport`'s model as one request outside the
	 * conversation, no tools offered, and answers the text of its reply. Never while a turn runs:
	 * both would take the one transport. Throws when the request fails.
	 */
	async ask(
		transport: Transport,
		{ system, prompt }: { system: string; prompt: string },
		signal: AbortSignal,
	): Promise<string> {
		if (this.#transport) throw new Error("A turn is running");
		const model = this.#models.getModel(transport.provider, transport.model);
		if (!model) throw new Error(`No model ${transport.model} on ${transport.provider}`);
		this.#transport = transport;
		try {
			if (transport.credential) {
				const credential = transport.credential;
				await this.#credentials.modify(transport.provider, async () => credential);
			} else await this.#gatewayStandIn();
			const answer = await this.#models.completeSimple(
				model,
				{
					systemPrompt: system,
					messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
				},
				{ signal },
			);
			if (answer.stopReason === "error" || answer.stopReason === "aborted") {
				throw new Error(answer.errorMessage || answer.stopReason);
			}
			return textOf(answer);
		} finally {
			this.#transport = null;
			if (transport.credential) await this.#credentials.delete(transport.provider);
		}
	}

	/**
	 * Has the model see a carried-on turn's answer whole from now on: Pi kept only what was said
	 * after the interruption, so the start goes ahead of its first round. The attempts Pi left
	 * out stay out: their words are in the whole answer now.
	 */
	async #keepWhole(entries: readonly EntryRecord[], after: number, start: string): Promise<void> {
		const answer = entries.find((entry) => entry.id > after && AssistantEntry.is(entry));
		const message = answer?.model?.find(
			(each): each is AssistantMessage => each.role === "assistant",
		);
		if (!answer || !message) return;
		const whole = {
			...message,
			content: [{ type: "text" as const, text: start }, ...message.content],
		};
		await this.#edit("ditto.carried-on", [
			{ target: answer.id, action: "replace", messages: [whole] },
			...leftOut(entries).map(({ id }): ContextEdit => ({ target: id, action: "omit" })),
		]);
	}

	/**
	 * Has the model see the last turn's reply so far, as the owner did, when it was stopped,
	 * failed, cut off or dropped while interrupted: Pi leaves such an attempt out of its context.
	 * Whether there was any to keep.
	 */
	async #keepLastReplySoFar(entries: readonly EntryRecord[]): Promise<boolean> {
		const edits = leftOut(entries).flatMap(({ id, message }): ContextEdit[] => {
			const text = textOf(message);
			if (!text) return [];
			const { errorMessage: _, ...answered } = message;
			const kept: AssistantMessage = {
				...answered,
				content: [{ type: "text", text }],
				stopReason: "stop",
			};
			return [{ target: id, action: "replace", messages: [kept] }];
		});
		if (edits.length) await this.#edit("ditto.reply-so-far", edits);
		return edits.length > 0;
	}

	/**
	 * Keeps the reply so far of operation `operationId`, which an eviction cut off, in the
	 * model's context once Pi has ended it: Pi's own partial if it kept one, else `reply`, what
	 * the owner saw. Pi doesn't always keep it: what it streams is saved as progress, which an
	 * eviction can lose.
	 */
	async keepCutOff(operationId: string, reply: string): Promise<void> {
		const session = this.harness.session();
		// Pi's wake would end the cut-off work too, but only once its alarm runs.
		(await this.harness.pi()).resume();
		const ended = await session
			.wait(operationId, AbortSignal.timeout(CUT_OFF_WAIT_MS))
			.catch(() => null);
		// Not ended yet: the next turn keeps Pi's partial, if any. Never sent: nothing to answer.
		if (!ended || ended.reason === "not_found") return;
		if ((await this.#keepLastReplySoFar(await session.messages())) || !reply) return;
		await this.#write({ kind: "ditto.reply-so-far", model: [answerOf(reply)] });
	}

	/** Writes `edits` to the model's context as one entry of `kind`. */
	#edit(kind: string, edits: ContextEdit[]): Promise<void> {
		return this.#write({ kind, edits });
	}

	/** Appends `entry` to the conversation outside any turn. */
	async #write(entry: EntryDraft): Promise<void> {
		const root = await (await this.harness.pi()).root(BACKGROUND_CONTEXT);
		await root.submit({ type: "write", entry }, BACKGROUND_CONTEXT);
	}

	/** The providers whose credential this conversation holds in memory now. */
	async heldCredentials(): Promise<string[]> {
		return (await this.#credentials.list()).map((held) => held.providerId);
	}

	/** The transcript as the model sees it next, as each message's text. */
	async transcript(): Promise<TranscriptMessage[]> {
		const root = await (await this.harness.pi()).root(BACKGROUND_CONTEXT);
		const { messages } = await root.context(BACKGROUND_CONTEXT);
		return messages.flatMap((message): TranscriptMessage[] => {
			if (message.role === "assistant") return [{ role: "assistant", text: textOf(message) }];
			if (message.role !== "user") return [];
			const { content } = message;
			const text =
				typeof content === "string"
					? content
					: content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
			return [{ role: "user", text }];
		});
	}

	/** The tokens the provider reported for each model reply the model sees next, in order. */
	async usage(): Promise<{ input: number; output: number }[]> {
		const root = await (await this.harness.pi()).root(BACKGROUND_CONTEXT);
		const { messages } = await root.context(BACKGROUND_CONTEXT);
		return messages.flatMap((message) =>
			message.role === "assistant"
				? [{ input: message.usage.input, output: message.usage.output }]
				: [],
		);
	}

	/**
	 * The request's messages with the interrupted reply so far sent back as the model's own,
	 * right after the owner's message, so every round carries on from there. Pi leaves a failed
	 * reply out of the model's context.
	 */
	#carryingOn(messages: readonly Message[]): readonly Message[] {
		const carry = this.#carryOn;
		const asked = lastIndex(messages, (message) => message.role === "user");
		if (!carry || asked < 0) return messages;
		const transport = this.#transport;
		const reply: AssistantMessage = {
			role: "assistant",
			content: [{ type: "text", text: carry.reply }],
			api: carry.api,
			provider: transport?.provider ?? "",
			model: transport?.model ?? "",
			usage: NO_USAGE,
			stopReason: "stop",
			timestamp: Date.now(),
		};
		return [...messages.slice(0, asked + 1), reply, ...messages.slice(asked + 1)];
	}

	/**
	 * `messages` with the exact references of what a summary heading them replaced, listed after
	 * it: the summary is the model's own words, and a task ID or a link must survive it as written.
	 */
	async #withReferences(messages: readonly Message[], pages: EntryPages) {
		const summary = await this.#newestSummary(pages);
		// The summary heads the conversation, after the instructions.
		const at = messages.findIndex((message) => message.role !== "system");
		const first = messages[at];
		if (!summary?.references.length || first?.role !== "user") return messages;
		if (userText(first) !== summary.text) return messages;
		const listed: TextContent = {
			type: "text",
			text: `\n\nExact references from the conversation this summarizes, as written there:\n${summary.references.map((reference) => `- ${reference}`).join("\n")}`,
		};
		const content =
			typeof first.content === "string"
				? [{ type: "text" as const, text: first.content }]
				: first.content;
		const listing: Message = { ...first, content: [...content, listed] };
		return [...messages.slice(0, at), listing, ...messages.slice(at + 1)];
	}

	/**
	 * The newest summary in the conversation, with the references in what it replaced. Reads only
	 * the entries this instance has not read yet: entries are only ever appended.
	 */
	async #newestSummary(pages: EntryPages) {
		const read = this.#read;
		let newest: EntryId | undefined;
		let found: EntryRecord | undefined;
		const query = read ? { minEntryId: read.upTo } : {};
		for await (const entry of scan(pages, { ...query, order: "descending" })) {
			newest ??= entry.id;
			if (entry.id === read?.upTo) break;
			if (CompactionEntry.is(entry)) {
				found = entry;
				break;
			}
		}
		let summary = read?.summary ?? null;
		if (found?.head !== undefined) {
			summary = {
				text: userText(found.model?.[0]) ?? "",
				references: await referencesBefore(pages, found.head),
			};
		}
		if (newest !== undefined) this.#read = { upTo: newest, summary };
		return summary;
	}

	/** Test stage only: how many images the conversation keeps, in every entry it holds. */
	async images(): Promise<number> {
		const root = await (await this.harness.pi()).root(BACKGROUND_CONTEXT);
		const pages: EntryPages = (query, cursor) =>
			root.entries(query, SCAN_PAGE, cursor, BACKGROUND_CONTEXT);
		let count = 0;
		for await (const entry of scan(pages, { order: "ascending" })) {
			for (const message of entry.model ?? []) {
				if (typeof message.content === "string") continue;
				count += message.content.filter((part) => part.type === "image").length;
			}
		}
		return count;
	}
}

/** Writes `exchanges` as Pi's own entries: the owner's message, then the reply it got. */
function seed(exchanges: Earlier[]): ConversationInit {
	return async (tx, conversationId) => {
		for (const { message, reply } of exchanges) {
			const timestamp = Date.now();
			await tx.appendEntry(UserEntry, conversationId, {
				model: [{ role: "user", content: message, timestamp }],
			});
			if (!reply) continue;
			await tx.appendEntry(AssistantEntry, conversationId, { model: [answerOf(reply, timestamp)] });
		}
	};
}

/** `text` as the model's reply, for one Pi never kept: which model said it isn't known. */
const answerOf = (text: string, timestamp = Date.now()): AssistantMessage => ({
	role: "assistant",
	content: [{ type: "text", text }],
	api: "openai-completions",
	provider: "ditto",
	model: "earlier",
	usage: NO_USAGE,
	stopReason: "stop",
	timestamp,
});

/**
 * Ditto's append-only record of the bot's conversation, beside Pi's: each message the owner
 * sent, in the order the bot took them, and each reply once its turn ended. Nothing in it
 * changes once written, and a message written twice is kept once.
 */
export class MessageLog {
	readonly #sql: SqlStorage;

	constructor(sql: SqlStorage) {
		this.#sql = sql;
		sql.exec(
			`CREATE TABLE IF NOT EXISTS ditto_messages (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				id TEXT NOT NULL UNIQUE,
				turn_id TEXT NOT NULL,
				speaker TEXT NOT NULL,
				text TEXT NOT NULL,
				at TEXT NOT NULL
			)`,
		);
		// A full-text index over the log by trigrams, so a task ID, a URL or a phrase matches
		// as written. The log only grows, so each insert is indexed as it lands.
		const indexed = sql
			.exec("SELECT 1 FROM sqlite_master WHERE name = 'ditto_messages_text'")
			.toArray().length;
		sql.exec(
			`CREATE VIRTUAL TABLE IF NOT EXISTS ditto_messages_text USING fts5(
				text, content = 'ditto_messages', content_rowid = 'seq', tokenize = 'trigram'
			)`,
		);
		sql.exec(
			`CREATE TRIGGER IF NOT EXISTS ditto_messages_indexed AFTER INSERT ON ditto_messages BEGIN
				INSERT INTO ditto_messages_text (rowid, text) VALUES (new.seq, new.text);
			END`,
		);
		// A log written before the index existed is indexed whole, once.
		if (!indexed)
			sql.exec("INSERT INTO ditto_messages_text (ditto_messages_text) VALUES ('rebuild')");
	}

	empty(): boolean {
		return this.#sql.exec("SELECT 1 FROM ditto_messages LIMIT 1").toArray().length === 0;
	}

	/** Appends each message the log doesn't hold yet, in order. */
	append(...messages: LoggedMessage[]): void {
		for (const { id, turnId, speaker, text, at } of messages) {
			this.#sql.exec(
				"INSERT OR IGNORE INTO ditto_messages (id, turn_id, speaker, text, at) VALUES (?, ?, ?, ?, ?)",
				id,
				turnId,
				speaker,
				text,
				at,
			);
		}
	}

	/**
	 * The turns of up to `limit` owner messages before position `before`, or the newest, oldest
	 * first, with the position to read the page before from: null once nothing is earlier. With
	 * `reach`, the page holds at least every owner message from position `reach` on.
	 */
	turns(
		before: number | null,
		limit: number,
		reach?: number,
	): { turnIds: string[]; earlier: number | null } {
		const end = before ?? Number.MAX_SAFE_INTEGER;
		const reached =
			reach === undefined
				? 0
				: (this.#sql
						.exec<{ count: number }>(
							"SELECT count(*) AS count FROM ditto_messages WHERE speaker = 'owner' AND seq >= ? AND seq < ?",
							reach,
							end,
						)
						.one().count ?? 0);
		const size = Math.max(limit, reached);
		const rows = this.#sql
			.exec<{ seq: number; turn_id: string }>(
				`SELECT seq, turn_id FROM ditto_messages
				WHERE speaker = 'owner' AND seq < ? ORDER BY seq DESC LIMIT ?`,
				end,
				size + 1,
			)
			.toArray();
		const page = rows.slice(0, size).reverse();
		return {
			turnIds: page.map((row) => row.turn_id),
			earlier: rows.length > size ? (page[0]?.seq ?? null) : null,
		};
	}

	/** Where owner message `id` sits in the log, if it is there. */
	positionOf(id: string): number | undefined {
		return this.#sql
			.exec<{ seq: number }>(
				"SELECT seq FROM ditto_messages WHERE id = ? AND speaker = 'owner'",
				id,
			)
			.toArray()[0]?.seq;
	}

	/** Every message, in order. */
	all(): LoggedMessage[] {
		return this.#sql
			.exec<LogRow>("SELECT id, turn_id, speaker, text, at FROM ditto_messages ORDER BY seq")
			.toArray()
			.map(logged);
	}

	/**
	 * Up to `limit` messages whose text holds `query` as written, ignoring case, newest first.
	 * Quote marks around the whole query only mark it as a phrase.
	 */
	search(query: string, limit: number): FoundMessage[] {
		const needle = searched(query);
		if (!needle) return [];
		const found = `SELECT m.id, m.turn_id, m.speaker, m.text, m.at,
				coalesce((SELECT o.seq FROM ditto_messages o WHERE o.id = m.turn_id), m.seq) AS position
			FROM ditto_messages m`;
		// The index holds trigrams, so a shorter needle is looked for in every message instead.
		const rows =
			Array.from(needle).length >= 3
				? this.#sql.exec<LogRow & { position: number }>(
						`${found} JOIN ditto_messages_text t ON t.rowid = m.seq
						WHERE ditto_messages_text MATCH ? ORDER BY m.seq DESC LIMIT ?`,
						`"${needle.replaceAll('"', '""')}"`,
						limit,
					)
				: this.#sql.exec<LogRow & { position: number }>(
						`${found} WHERE instr(lower(m.text), lower(?)) > 0 ORDER BY m.seq DESC LIMIT ?`,
						needle,
						limit,
					);
		const matched = rows.toArray().map((row) => ({ ...logged(row), position: row.position }));
		const whole = this.#splitReplies(needle).filter(
			(reply) => !matched.some((each) => each.turnId === reply.turnId && each.speaker === "bot"),
		);
		if (!whole.length) return matched;
		// Newest exchange first, as the matches above already are among themselves.
		return [...matched, ...whole].sort((a, b) => b.position - a.position).slice(0, limit);
	}

	/**
	 * Each reply a site request's pause logged in pieces, joined in order under its first piece,
	 * whose whole text holds `needle`: so a phrase across the pause is found as the owner reads it.
	 */
	#splitReplies(needle: string): FoundMessage[] {
		return this.#sql
			.exec<LogRow & { position: number }>(
				// With one min() in the select, SQLite takes the bare columns (id, at) from the row
				// that holds it: the reply's first piece. `first` is there for that alone.
				`SELECT id, turn_id, speaker, text, at, position FROM (
					SELECT id, turn_id, speaker, group_concat(text, '') AS text, at, min(seq) AS first,
						coalesce((SELECT o.seq FROM ditto_messages o WHERE o.id = p.turn_id), min(seq)) AS position
					FROM (
						SELECT * FROM ditto_messages
						WHERE speaker = 'bot'
							AND turn_id IN (SELECT turn_id FROM ditto_messages WHERE id GLOB '*:reply:*')
						ORDER BY seq
					) p
					GROUP BY turn_id
				)
				WHERE instr(lower(text), lower(?)) > 0`,
				needle,
			)
			.toArray()
			.map((row) => ({ ...logged(row), position: row.position }));
	}

	/** Every message of turns `turnIds`, in order. */
	exchanges(turnIds: readonly string[]): LoggedMessage[] {
		return this.#sql
			.exec<LogRow>(
				`SELECT id, turn_id, speaker, text, at FROM ditto_messages
				WHERE turn_id IN (SELECT value FROM json_each(?)) ORDER BY seq`,
				JSON.stringify(turnIds),
			)
			.toArray()
			.map(logged);
	}
}

/** The most messages one history search by the model reads, and the most of each it quotes. */
const RECALL_LIMIT = 10;
const EXCERPT = 1000;

/** Up to `EXCERPT` characters of `text`, around where `needle` first appears in it. */
function excerpt(text: string, needle: string): string {
	if (text.length <= EXCERPT) return text;
	const at = Math.max(0, text.toLowerCase().indexOf(needle.toLowerCase()));
	const start = Math.max(0, Math.min(at - EXCERPT / 2, text.length - EXCERPT));
	const end = start + EXCERPT;
	return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

/**
 * What the history search tool tells the model: each earlier exchange whose messages hold
 * `query`, newest first, as first written. The running turn's own exchange isn't earlier.
 */
function recalled(log: MessageLog, query: string, running: string | null): string {
	const needle = query.trim();
	const found = log.search(needle, RECALL_LIMIT);
	const turnIds = [...new Set(found.map((message) => message.turnId))].filter(
		(id) => id !== running,
	);
	if (!turnIds.length) return `Nothing earlier in this conversation mentions "${needle}".`;
	const messages = log.exchanges(turnIds);
	const exchanges = turnIds.map((id) => {
		const said = messages.filter((message) => message.turnId === id);
		return [
			said[0]?.at ?? "",
			...said.map(
				(message) =>
					`${message.speaker === "owner" ? "Owner" : "You"}: ${excerpt(message.text, needle)}`,
			),
		].join("\n");
	});
	return [`Earlier exchanges that mention "${needle}", newest first:`, ...exchanges].join("\n\n");
}

/**
 * The model's history search over `log`, beside `current_time` and `open_page`. It reads Ditto's
 * log, not Pi's transcript, so what the model's context no longer holds is still found.
 */
export function historySearchTool(
	log: () => MessageLog,
	turnId: () => string | undefined,
): ToolRegistration {
	const parameters = obj({ query: str() });
	const tool: ToolRegistration<typeof parameters> = {
		name: "history_search",
		description:
			"Searches this conversation's earlier messages, as the owner and you first wrote them, for text such as a task ID, a URL or a phrase, ignoring case. Answers each matching exchange, newest first, with when it started. Use it when the owner refers to something said before that you don't have in front of you.",
		parameters,
		replay: "safe",
		execute: async ({ query }) => ({
			output: [{ type: "text", text: recalled(log(), query, turnId() ?? null) }],
		}),
	};
	return tool;
}

type LogRow = {
	id: string;
	turn_id: string;
	speaker: LoggedMessage["speaker"];
	text: string;
	at: string;
};

const logged = (row: LogRow): LoggedMessage => ({
	id: row.id,
	turnId: row.turn_id,
	speaker: row.speaker,
	text: row.text,
	at: row.at,
});
