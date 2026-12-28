import * as z from "zod/mini";

import { declaresAll } from "./app-actions.ts";
import { LIST_REPOSITORIES } from "./composio.ts";
import type { AppRepositories, AppRepository, ListedRepositories } from "./credentials-rpc.ts";
import type { ConnectedApp } from "./lib/apps.ts";
import type { AppAction, AppCallCheck, BotAppAccess } from "./workspace-rpc.ts";

interface StoredAccess {
	on: boolean;
	repositories?: AppRepository[];
}

interface Surroundings {
	isMember: (bot: string) => boolean;
	botWhoseAccessIsUsedBy: (worker: string) => string | undefined;
	connectedApps: () => Promise<ConnectedApp[]>;
	repositories: (connection: string) => Promise<AppRepositories>;
	written: (change: () => void) => void;
	accessEnded: (ended: EndedAccess) => void;
}

export interface ChosenRepository {
	connection: string;
	repository: AppRepository;
}

export interface EndedAccess {
	bot: string;
	connection: string;
	repositories?: string[];
}

const PREFIX = "appAccess:";
const keyOf = (bot: string, connection: string) => `${PREFIX}${bot}:${connection}`;

const ROUTE = /^\/app-access(?:\/([a-z0-9-]+)\/([a-z0-9-]+)(\/repositories)?)?$/;
const switchSchema = z.object({ on: z.boolean() });
const choiceSchema = z.object({ repository: z.string(), on: z.boolean() });

const NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]+$/;
const LEAVES_THE_REPOSITORY =
	/_(CREATE_A_FORK|CREATE_A_TEMPORARY_PRIVATE_FORK|LIST_FORKS|SYNC_FORK|TRANSFER_A_REPOSITORY|NETWORK_OF_REPOSITORIES|CREATE_A_CODESPACE|SUB_ISSUES?|PARENT|RELATES_TO|BLOCKED_BY|BLOCKING)(_|$)/;
const NAMES_ANOTHER =
	/(^|_)(repos?|repository|repositories|issue_id|new_owner|template_owner|organization|private_fork)$|^owner$|^(repo|repository)_(ids?|names?|owners?|lists?)$|^(multi|cross)_repo_/i;
const COMPARED = /^(head|base|basehead)$/;
const FREE_TEXT = /(^|_)(body|title|content|message|description|comment|summary|text|notes)$/;
const CLIMBS = /(^|[/\\])\.\.([/\\?#]|$)/;
const READS_AS_ANOTHER_ADDRESS = /[%\p{Cc}]/u;

export const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const comparesWithin = (owner: string, compared: string) =>
	compared.split("...").every((side) => {
		const [from = "", ...rest] = side.split(":");
		return rest.length === 0 || (rest.length === 1 && sameName(from, owner));
	});

function staysWithin(owner: string, name: string, value: unknown): boolean {
	if (value === null || value === undefined) return true;
	if (NAMES_ANOTHER.test(name)) return false;
	if (Array.isArray(value)) return value.every((each) => staysWithin(owner, name, each));
	if (typeof value === "object") {
		return Object.entries(value).every(([key, each]) => staysWithin(owner, key, each));
	}
	if (typeof value !== "string" || FREE_TEXT.test(name)) return true;
	if (CLIMBS.test(value) || READS_AS_ANOTHER_ADDRESS.test(value)) return false;
	return !COMPARED.test(name) || comparesWithin(owner, value);
}

const requiresARepository = ({ parameters: { required = [] } }: AppAction) =>
	required.includes("owner") && required.includes("repo");

function checkRepository(
	chosen: readonly AppRepository[],
	action: AppAction,
	args: Record<string, unknown>,
): AppCallCheck {
	const { slug } = action;
	if (slug === LIST_REPOSITORIES) {
		return { may: "list-chosen", repositories: chosen.map(({ name }) => name) };
	}
	const { owner, repo, ...others } = args;
	const named =
		requiresARepository(action) &&
		typeof owner === "string" &&
		typeof repo === "string" &&
		NAME.test(owner) &&
		NAME.test(repo);
	if (!named) return { refused: "no-repository" };
	if (!chosen.some(({ name }) => sameName(name, `${owner}/${repo}`))) {
		return { refused: "not-chosen" };
	}
	if (LEAVES_THE_REPOSITORY.test(slug) || !staysWithin(owner, "", others)) {
		return { refused: "other-repository" };
	}
	return { may: "send" };
}

const done = () => new Response(null, { status: 204 });
const refuse = (status: number, error: string) => Response.json({ error }, { status });
const fresh = (data: unknown) => Response.json(data, { headers: { "cache-control": "no-store" } });
const noSuchBot = () => refuse(404, "This bot isn’t on the team anymore.");
const notConnected = () => refuse(404, "This account isn’t connected anymore.");
const switchedOff = () => refuse(409, "Switch the app on for this bot first.");

export class AppAccess {
	readonly #kv: SyncKvStorage;
	readonly #around: Surroundings;
	readonly #listed = new Map<string, AppRepository[]>();
	readonly #ended = new Set<string>();

	constructor(kv: SyncKvStorage, around: Surroundings) {
		this.#kv = kv;
		this.#around = around;
	}

	holder(worker: string): string | undefined {
		return this.#around.botWhoseAccessIsUsedBy(worker);
	}

	check(
		worker: string,
		connection: string,
		action: AppAction,
		args: Record<string, unknown>,
	): AppCallCheck {
		const bot = this.holder(worker);
		if (bot === undefined) return { refused: "not-a-member" };
		const access = this.#of(bot, connection);
		if (!access?.on) return { refused: "off" };
		const checked: AppCallCheck = access.repositories
			? checkRepository(access.repositories, action, args)
			: { may: "send" };
		const dependsOnArguments =
			"may" in checked ? checked.may === "send" : checked.refused === "other-repository";
		return dependsOnArguments && !declaresAll(action.parameters, args)
			? { refused: "undeclared" }
			: checked;
	}

	switchedOn(worker: string): string[] {
		const bot = this.holder(worker);
		if (bot === undefined) return [];
		return this.#all().flatMap((each) => (each.bot === bot && each.on ? [each.connection] : []));
	}

	reaches(worker: string, connection: string, repository: string): boolean {
		const access = this.#usedBy(worker, connection);
		if (!access?.on) return false;
		return access.repositories?.some(({ name }) => sameName(name, repository)) ?? true;
	}

	repositoryNamed(worker: string, name: string): ChosenRepository | undefined {
		const bot = this.holder(worker);
		if (bot === undefined) return undefined;
		for (const { connection, on } of this.#all().filter((each) => each.bot === bot)) {
			const chosen = on ? this.#of(bot, connection)?.repositories : undefined;
			const repository = chosen?.find((each) => sameName(each.name, name));
			if (repository) return { connection, repository };
		}
		return undefined;
	}

	repositoriesInUse(): string[] {
		return this.#all().flatMap(({ on, repositories = [] }) => (on ? repositories : []));
	}

	chosen(worker: string, connection: string): string[] | undefined {
		return this.#usedBy(worker, connection)?.repositories?.map(({ name }) => name);
	}

	offers(worker: string, connection: string, action: AppAction): boolean {
		if (!this.#usedBy(worker, connection)?.repositories || action.slug === LIST_REPOSITORIES)
			return true;
		return requiresARepository(action) && !LEAVES_THE_REPOSITORY.test(action.slug);
	}

	confirm(worker: string, connection: string, current: AppRepository): void {
		const bot = this.holder(worker);
		if (bot === undefined) return;
		const wasReplaced = this.#endReplaced(bot, connection, [current]).length > 0;
		if (wasReplaced) this.#listed.delete(connection);
	}

	forgetBot(bot: string): void {
		const held = [...this.#kv.list({ prefix: keyOf(bot, "") })].map(([key]) => key);
		for (const key of held) this.#kv.delete(key);
	}

	forgetConnection(connection: string): void {
		this.#ended.add(connection);
		this.#listed.delete(connection);
		this.#around.written(() => {
			for (const { bot, ...each } of this.#all()) {
				if (each.connection !== connection) continue;
				this.#kv.delete(keyOf(bot, connection));
				this.#around.accessEnded({ bot, connection });
			}
		});
	}

	async answer(request: Request): Promise<Response | undefined> {
		const matched = ROUTE.exec(new URL(request.url).pathname);
		if (!matched) return undefined;
		const [, connection, bot, repositories] = matched;
		const { method } = request;
		if (!connection || !bot) return method === "GET" ? fresh({ access: this.#all() }) : undefined;
		if (!this.#around.isMember(bot)) return noSuchBot();
		if (repositories && method === "GET") return this.#available(bot, connection);
		if (method !== "PUT") return undefined;
		const sent: unknown = await request.json().catch(() => null);
		if (repositories) {
			const choice = choiceSchema.safeParse(sent).data;
			if (!choice) return refuse(400, "Send { repository, on }");
			return choice.on
				? this.#choose(bot, connection, choice.repository)
				: this.#drop(bot, connection, choice.repository);
		}
		const switched = switchSchema.safeParse(sent).data;
		if (!switched) return refuse(400, "Send { on }");
		return switched.on ? this.#switchOn(bot, connection) : this.#switchOff(bot, connection);
	}

	#usedBy(worker: string, connection: string): StoredAccess | undefined {
		const bot = this.holder(worker);
		return bot === undefined ? undefined : this.#of(bot, connection);
	}

	#of(bot: string, connection: string): StoredAccess | undefined {
		return this.#kv.get<StoredAccess>(keyOf(bot, connection));
	}

	#keep(bot: string, connection: string, access: StoredAccess): void {
		const before = this.#of(bot, connection);
		const lost = before?.repositories?.filter(
			(each) =>
				!access.repositories?.some(({ id, name }) => id === each.id && sameName(name, each.name)),
		);
		this.#around.written(() => {
			this.#kv.put(keyOf(bot, connection), access);
			if (!access.on) this.#around.accessEnded({ bot, connection });
			else if (lost?.length) {
				const repositories = lost.map(({ name }) => name);
				this.#around.accessEnded({ bot, connection, repositories });
			}
		});
	}

	#endReplaced(bot: string, connection: string, current: readonly AppRepository[]): string[] {
		const access = this.#of(bot, connection);
		const isReplaced = ({ id, name }: AppRepository) =>
			current.some((each) => sameName(each.name, name) && each.id !== id);
		const replaced = access?.repositories?.filter(isReplaced) ?? [];
		if (access && replaced.length > 0) {
			const repositories = access.repositories?.filter((each) => !replaced.includes(each));
			this.#keep(bot, connection, { ...access, repositories });
		}
		return replaced.map(({ name }) => name);
	}

	#all(): BotAppAccess[] {
		return [...this.#kv.list<StoredAccess>({ prefix: PREFIX })].map(([key, access]) => {
			const [bot = "", connection = ""] = key.slice(PREFIX.length).split(":");
			const { on, repositories } = access;
			return {
				bot,
				connection,
				on,
				...(repositories && { repositories: repositories.map(({ name }) => name) }),
			};
		});
	}

	async #switchOn(bot: string, connection: string): Promise<Response> {
		const connected = (await this.#around.connectedApps()).find(({ id }) => id === connection);
		if (!connected || this.#ended.has(connection)) return notConnected();
		if (!this.#around.isMember(bot)) return noSuchBot();
		const chosen = this.#of(bot, connection)?.repositories ?? [];
		this.#keep(bot, connection, {
			on: true,
			...(connected.app.hasRepositories && { repositories: chosen }),
		});
		return done();
	}

	#switchOff(bot: string, connection: string): Response {
		const access = this.#of(bot, connection);
		if (access) this.#keep(bot, connection, { ...access, on: false });
		return done();
	}

	async #choose(bot: string, connection: string, name: string): Promise<Response> {
		if (!this.#listed.has(connection)) {
			const read = await this.#read(connection);
			if (read instanceof Response) return read;
		}
		if (!this.#around.isMember(bot)) return noSuchBot();
		const access = this.#of(bot, connection);
		if (!access?.on || !access.repositories) return switchedOff();
		const found = this.#listed.get(connection)?.find((each) => each.name === name);
		if (!found) return refuse(409, `The connected account can’t use ${name}.`);
		const others = access.repositories.filter(
			(each) => each.id !== found.id && !sameName(each.name, name),
		);
		this.#keep(bot, connection, { ...access, repositories: [...others, found] });
		return done();
	}

	#drop(bot: string, connection: string, name: string): Response {
		const access = this.#of(bot, connection);
		if (access?.repositories) {
			const repositories = access.repositories.filter((each) => !sameName(each.name, name));
			this.#keep(bot, connection, { ...access, repositories });
		}
		return done();
	}

	async #available(bot: string, connection: string): Promise<Response> {
		const read = await this.#read(connection);
		if (read instanceof Response) return read;
		const { repositories: available, isCut } = read;
		const replaced = this.#endReplaced(bot, connection, available);
		return fresh({
			available: available.map(({ name }) => name),
			replaced,
			...(isCut && { isCut }),
		});
	}

	async #read(connection: string): Promise<ListedRepositories | Response> {
		const read = await this.#around.repositories(connection);
		if ("refused" in read) {
			return read.refused === "not-connected"
				? notConnected()
				: refuse(502, "The repositories couldn’t be read. Try again in a moment.");
		}
		if (this.#ended.has(connection)) return notConnected();
		this.#listed.set(connection, read.repositories);
		return read;
	}
}
