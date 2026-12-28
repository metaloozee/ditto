import type {
	AppRepository,
	BranchStanding,
	PrivateCodeFinish,
	PrivateCodeReturn,
	PrivateCodeStartRefusal,
	PrivateRepositoryOpening,
	PullRequestAnswer,
	PullRequestOrder,
	RepositoryUse,
} from "./credentials-rpc.ts";
import {
	type AppRegistration,
	challengeFor,
	GitHubApp,
	type GitHubAppEnv,
	GitHubFault,
	type Installation,
	newVerifier,
	type Person,
	type UsableInstallations,
} from "./github-app.ts";
import type { PrivateCode } from "./lib/apps.ts";
import type { GitRefusal } from "./private-git.ts";
import type { TransactionalKv } from "./timeline.ts";

export interface GitHubConnection {
	id: string;
	userId?: string;
}

type PrivateCodeEnv = GitHubAppEnv & { BETTER_AUTH_URL: string; TEST_HOOKS?: string };

interface StoredAccess {
	connection: string;
	person: Person;
	installations: Installation[];
	repositories: AppRepository[];
}

interface Attempt {
	state: string;
	verifier: string;
	sessionId: string;
	connection: string;
	hasVisitedInstallPage: boolean;
	awaitsOrganization: boolean;
	expiresAt: number;
}

const ACCESS = "private-code:access";
const ATTEMPT = "private-code:attempt";
const NO_APP_IN_TEST = "test:noGitHubApp";
const ATTEMPT_LIFETIME_MS = 30 * 60_000;

function told(error: unknown): "unavailable" {
	if (!(error instanceof GitHubFault)) throw error;
	console.error(error.message);
	return "unavailable";
}

export class PrivateCodeAccess {
	readonly #kv: TransactionalKv["kv"];
	readonly #env: PrivateCodeEnv;
	readonly #gitHubConnections: () => GitHubConnection[];

	constructor(
		kv: TransactionalKv["kv"],
		env: PrivateCodeEnv,
		gitHubConnections: () => GitHubConnection[],
	) {
		this.#kv = kv;
		this.#env = env;
		this.#gitHubConnections = gitHubConnections;
	}

	loseAppForTest(): void {
		this.#kv.put(NO_APP_IN_TEST, true);
	}

	#app(): GitHubApp | null {
		if (this.#env.TEST_HOOKS === "on" && this.#kv.get(NO_APP_IN_TEST)) return null;
		return GitHubApp.of(this.#env);
	}

	#back(): string {
		return new URL("/api/apps/github/return", this.#env.BETTER_AUTH_URL).href;
	}

	#access(): StoredAccess | undefined {
		const access = this.#kv.get<StoredAccess>(ACCESS);
		if (!access) return undefined;
		if (this.#gitHubConnections().some(({ id }) => id === access.connection)) return access;
		this.#kv.delete(ACCESS);
		return undefined;
	}

	async view(): Promise<PrivateCode> {
		const app = this.#app();
		if (!app) return { state: "not-set-up" };
		const access = this.#access();
		if (!access) return { state: "absent" };
		const checked = await Promise.all(
			access.installations.map(async (each) => ({
				...each,
				isKept: await app.isInstalled(each.id).catch((error) => told(error) === "unavailable"),
			})),
		);
		const gone = checked.filter(({ isKept }) => !isKept).map(({ id }) => id);
		if (gone.length > 0) this.#forgetInstallations(gone);
		const left = this.#access();
		if (!left) return { state: "absent" };
		if (left.installations.length === 0) return { state: "absent", problem: "removed" };
		return { state: "added", repositories: left.repositories.length };
	}

	#forgetInstallations(gone: readonly number[]): void {
		const access = this.#access();
		if (!access) return;
		const installations = access.installations.filter(({ id }) => !gone.includes(id));
		const repositories = access.repositories.filter(({ name }) =>
			installations.some((each) => owns(each, name)),
		);
		this.#kv.put<StoredAccess>(ACCESS, { ...access, installations, repositories });
	}

	names(): string[] {
		if (!this.#app()) return [];
		return this.#access()?.repositories.map(({ name }) => name) ?? [];
	}

	async start(sessionId: string): Promise<{ url: string } | { refused: PrivateCodeStartRefusal }> {
		const app = this.#app();
		if (!app) return { refused: "off" };
		const [connection, another] = this.#gitHubConnections();
		if (!connection || another) return { refused: "not-one-account" };
		const hasInstallation = (this.#access()?.installations.length ?? 0) > 0;
		try {
			const registration = await app.registration();
			const attempt = this.#begin(sessionId, connection.id, {
				hasVisitedInstallPage: hasInstallation,
				awaitsOrganization: false,
			});
			return {
				url: hasInstallation
					? app.installUrl(registration, attempt.state)
					: await this.#signInUrl(app, registration, attempt),
			};
		} catch (error) {
			return { refused: told(error) };
		}
	}

	#begin(
		sessionId: string,
		connection: string,
		progress: Pick<Attempt, "hasVisitedInstallPage" | "awaitsOrganization">,
	): Attempt {
		const attempt: Attempt = {
			state: crypto.randomUUID(),
			verifier: newVerifier(),
			sessionId,
			connection,
			...progress,
			expiresAt: Date.now() + ATTEMPT_LIFETIME_MS,
		};
		this.#kv.put(ATTEMPT, attempt);
		return attempt;
	}

	async #signInUrl(app: GitHubApp, registration: AppRegistration, attempt: Attempt) {
		const challenge = await challengeFor(attempt.verifier);
		return app.signInUrl(registration, attempt.state, challenge, this.#back());
	}

	async finish(sessionId: string, returned: PrivateCodeReturn): Promise<PrivateCodeFinish> {
		const app = this.#app();
		const attempt = this.#kv.get<Attempt>(ATTEMPT);
		const isOwn =
			attempt?.sessionId === sessionId &&
			attempt.expiresAt > Date.now() &&
			this.#gitHubConnections().some(({ id }) => id === attempt.connection);
		if (!app || !isOwn) return { problem: "failed" };
		const namesAttempt = returned.state === attempt.state;
		try {
			if (!returned.code) {
				if (returned.isDenied) {
					if (!namesAttempt) return { problem: "failed" };
					this.#kv.delete(ATTEMPT);
					return { problem: "cancelled" };
				}
				const again = this.#begin(sessionId, attempt.connection, {
					hasVisitedInstallPage: true,
					awaitsOrganization: returned.awaitsOrganization,
				});
				return { goTo: await this.#signInUrl(app, await app.registration(), again) };
			}
			if (!namesAttempt) return { problem: "failed" };
			this.#kv.delete(ATTEMPT);
			const usable = await app.usableBy(returned.code, attempt.verifier, this.#back());
			return await this.#keep(app, attempt, usable);
		} catch (error) {
			told(error);
			return { problem: "failed" };
		}
	}

	async #keep(
		app: GitHubApp,
		attempt: Attempt,
		{ person, installations, privateRepositories }: UsableInstallations,
	): Promise<PrivateCodeFinish> {
		const connection = this.#gitHubConnections().find(({ id }) => id === attempt.connection);
		if (!connection) return { problem: "failed" };
		if (connection.userId !== undefined && connection.userId !== String(person.id)) {
			return { problem: "other-account" };
		}
		if (installations.length > 0 || this.#access()) {
			this.#kv.put<StoredAccess>(ACCESS, {
				connection: connection.id,
				person,
				installations,
				repositories: privateRepositories,
			});
		}
		if (attempt.awaitsOrganization) return { problem: "requested" };
		if (installations.length > 0) return { added: true };
		if (attempt.hasVisitedInstallPage) return { problem: "failed" };
		const registration = await app.registration();
		const again = this.#begin(attempt.sessionId, connection.id, {
			hasVisitedInstallPage: true,
			awaitsOrganization: false,
		});
		return { goTo: app.installUrl(registration, again.state) };
	}

	open(
		connection: string,
		repository: AppRepository,
		use?: RepositoryUse,
	): Promise<PrivateRepositoryOpening> {
		return this.#opened(connection, repository, use, async (_, opening) => opening);
	}

	standingOf(
		connection: string,
		repository: AppRepository,
		branch: string,
	): Promise<BranchStanding | { refused: GitRefusal }> {
		return this.#opened(connection, repository, "look", (app, { token }) =>
			app.branchStanding(token, repository.name, branch).catch((error: unknown) => {
				if (!(error instanceof GitHubFault)) throw error;
				console.error(error.message);
				return { refused: "unavailable" as const };
			}),
		);
	}

	openPullRequest(
		connection: string,
		repository: AppRepository,
		order: PullRequestOrder,
	): Promise<PullRequestAnswer> {
		return this.#opened(connection, repository, "open-pull-request", (app, { token }) =>
			app.openPullRequest(token, repository.name, order),
		);
	}

	async #opened<T>(
		connection: string,
		repository: AppRepository,
		use: RepositoryUse | undefined,
		then: (app: GitHubApp, opened: { token: string; isPrivate: boolean }) => Promise<T>,
	): Promise<T | { refused: GitRefusal }> {
		const app = this.#app();
		const access = this.#access();
		if (!app || access?.connection !== connection || access.installations.length === 0) {
			return { refused: "not-added" };
		}
		const installation = access.installations.find((each) => owns(each, repository.name));
		if (!installation) return { refused: "not-chosen" };
		const opened = await app.openRepository(installation.id, repository, access.person, use);
		const isStillAdded = this.#access()?.installations.some(({ id }) => id === installation.id);
		if (!isStillAdded) return { refused: "not-added" };
		return "refused" in opened ? opened : then(app, opened);
	}
}

const owns = ({ account }: Installation, repository: string) =>
	repository.toLowerCase().startsWith(`${account.toLowerCase()}/`);
