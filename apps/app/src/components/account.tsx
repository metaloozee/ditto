import {
	ArrowLeft01Icon,
	ArrowRight01Icon,
	CheckmarkCircle02Icon,
	Clock01Icon,
	CpuIcon,
	Globe02Icon,
	Logout01Icon,
	Mail01Icon,
	Shield01Icon,
	UserIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";

import { PROVIDERS, type Provider } from "#/components/auth.tsx";
import { BrandIcon } from "#/components/brand-icons.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { CardPanel, Rows } from "#/components/ui/card.tsx";
import type { ToastInput } from "#/components/ui/toast.tsx";
import { cn } from "#/lib/cn.ts";

export type Method = Provider | "email";

export type Account = {
	displayName: string;
	email: string;
	methods: readonly Method[];
};

const METHODS = { ...PROVIDERS, email: { name: "Email" } } as const;

function MethodIcon({ method }: { method: Method }) {
	return method === "email" ? (
		<HugeiconsIcon icon={Mail01Icon} className="size-4" />
	) : (
		<BrandIcon brand={method} className="size-4" />
	);
}

const methodName = (method: Method) => METHODS[method].name;

export const SETTINGS_SECTIONS = ["account", "models", "rules", "sites", "schedules"] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

const SECTIONS = {
	account: { name: "Account", icon: UserIcon },
	models: { name: "Models", icon: CpuIcon },
	rules: { name: "Action rules", icon: Shield01Icon },
	sites: { name: "Sites", icon: Globe02Icon },
	schedules: { name: "Schedules", icon: Clock01Icon },
} as const;

const NAV_ROW =
	"flex min-h-9 w-full cursor-pointer touch-manipulation items-center gap-2 rounded-md px-2 text-start outline-none select-none transition-[background-color,color] duration-150 ease-out [-webkit-tap-highlight-color:transparent] hover:bg-ink/6 focus-visible:ring-2 focus-visible:ring-accent active:bg-ink/6 max-md:min-h-12 max-md:px-3";

function SettingsNav({
	sections,
	section,
	onOpen,
	onSignOut,
}: {
	sections: readonly SettingsSection[];
	section: SettingsSection | undefined;
	onOpen?: (section: SettingsSection) => void;
	onSignOut: () => void;
}) {
	return (
		<nav
			aria-label="Settings"
			className={cn(
				"flex w-full shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] md:w-64",
				section && "max-md:hidden",
			)}
		>
			<Link to="/" className={cn(NAV_ROW, "text-ink/70")}>
				<HugeiconsIcon icon={ArrowLeft01Icon} aria-hidden className="size-4 rtl:-scale-x-100" />
				Back to workspace
			</Link>
			<div className="flex flex-col gap-2">
				<h1 className="px-2 text-heading max-md:px-3 max-md:text-title">Settings</h1>
				<ul className="flex flex-col gap-0">
					{sections.map((each) => {
						const current = each === (section ?? "account");
						return (
							<li key={each}>
								<Link
									to="/settings"
									search={{ section: each }}
									aria-current={current ? "page" : undefined}
									onClick={(event) => {
										if (!onOpen) return;
										event.preventDefault();
										onOpen(each);
									}}
									className={cn(
										NAV_ROW,
										current ? "md:bg-ink/12 md:font-medium md:hover:bg-ink/12" : "md:text-ink/70",
									)}
								>
									<HugeiconsIcon
										icon={SECTIONS[each].icon}
										aria-hidden
										className="size-4 shrink-0"
									/>
									<span className="min-w-0 flex-1">{SECTIONS[each].name}</span>
									<HugeiconsIcon
										icon={ArrowRight01Icon}
										aria-hidden
										className="size-4 shrink-0 text-ink/70 md:hidden rtl:-scale-x-100"
									/>
								</Link>
							</li>
						);
					})}
				</ul>
			</div>
			<button type="button" onClick={onSignOut} className={cn(NAV_ROW, "mt-auto text-ink/70")}>
				<HugeiconsIcon icon={Logout01Icon} aria-hidden className="size-4 shrink-0" />
				Sign out
			</button>
		</nav>
	);
}

function MethodRow({
	method,
	account,
	onLink,
}: {
	method: Method;
	account: Account;
	onLink: (method: Method) => void;
}) {
	const enabled = account.methods.includes(method);
	const name = methodName(method);
	const detail =
		method === "email"
			? `A one-time code sent to ${account.email}.`
			: enabled
				? `Sign in with your ${name} account.`
				: `Its verified email must be ${account.email}.`;
	return (
		<CardPanel className="flex-row items-center gap-3 px-4 py-3">
			<span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink/6 text-ink/70">
				<MethodIcon method={method} />
			</span>
			<div className="flex min-w-0 flex-1 flex-col">
				<span className="font-medium">{name}</span>
				<span className="text-caption break-words text-ink/70">{detail}</span>
			</div>
			{enabled ? (
				<Badge variant="secondary">
					<HugeiconsIcon icon={CheckmarkCircle02Icon} data-icon="inline-start" />
					Enabled
				</Badge>
			) : (
				<Button variant="outline" size="sm" onClick={() => onLink(method)}>
					Link<span className="sr-only"> {name}</span>
				</Button>
			)}
		</CardPanel>
	);
}

function ProfileRow({ term, children }: { term: string; children: string }) {
	return (
		<div className="grid gap-x-6 gap-y-0 sm:grid-cols-[8rem_minmax(0,1fr)]">
			<dt className="text-ink/70">{term}</dt>
			<dd className="min-w-0 font-medium wrap-anywhere">{children}</dd>
		</div>
	);
}

function AccountSettings({
	account,
	onLink,
}: {
	account: Account;
	onLink: (method: Method) => void;
}) {
	return (
		<>
			<section className="flex flex-col gap-4">
				<h2>Profile</h2>
				<Rows>
					<CardPanel className="px-4">
						<dl className="flex flex-col gap-3">
							<ProfileRow term="Display name">{account.displayName}</ProfileRow>
							<ProfileRow term="Email">{account.email}</ProfileRow>
						</dl>
					</CardPanel>
				</Rows>
			</section>
			<section className="flex flex-col gap-4">
				<div className="flex flex-col gap-1">
					<h2>Sign-in methods</h2>
					<p className="text-pretty text-ink/70">
						Any enabled method opens this account. Link another so you have a way back in.
					</p>
				</div>
				<Rows>
					{METHOD_KEYS.map((method) => (
						<MethodRow key={method} method={method} account={account} onLink={onLink} />
					))}
				</Rows>
			</section>
		</>
	);
}

export function SettingsView({
	account,
	section,
	onOpen,
	onLink,
	onSignOut,
	panels,
}: {
	account: Account;
	section: SettingsSection | undefined;
	onOpen?: (section: SettingsSection | undefined) => void;
	onLink: (method: Method) => void;
	onSignOut: () => void;
	panels?: Partial<Record<Exclude<SettingsSection, "account">, React.ReactNode>>;
}) {
	const shown = section ?? "account";
	return (
		<div className="flex h-dvh bg-ground">
			<SettingsNav
				sections={SETTINGS_SECTIONS.filter((each) => each !== "schedules" || panels?.schedules)}
				section={section}
				onOpen={onOpen}
				onSignOut={onSignOut}
			/>
			<main
				key={shown}
				className={cn(
					"min-w-0 flex-1 overflow-y-auto overscroll-contain bg-ground md:border-s",
					!section && "max-md:hidden",
				)}
			>
				<div className="sticky top-0 z-10 bg-ground p-2 md:hidden">
					<Link
						to="/settings"
						search={{}}
						onClick={(event) => {
							if (!onOpen) return;
							event.preventDefault();
							onOpen(undefined);
						}}
						className={cn(NAV_ROW, "w-fit max-md:min-h-11 max-md:pe-4 max-md:ps-2")}
					>
						<HugeiconsIcon icon={ArrowLeft01Icon} aria-hidden className="size-4 rtl:-scale-x-100" />
						Settings
					</Link>
				</div>
				<div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 pt-4 pb-[calc(3rem+env(safe-area-inset-bottom))] sm:px-8 md:pt-8">
					{(shown === "account" || shown === "models") && (
						<PageHeader title={SECTIONS[shown].name} />
					)}
					{shown === "account" ? (
						<AccountSettings account={account} onLink={onLink} />
					) : (
						panels?.[shown]
					)}
				</div>
			</main>
		</div>
	);
}

export const METHOD_KEYS = Object.keys(METHODS) as Method[];

export const LINK_OUTCOMES = [
	"linked",
	"cancelled",
	"email-mismatch",
	"linked-elsewhere",
	"interrupted",
] as const;

export type LinkOutcome = (typeof LINK_OUTCOMES)[number];

export function linkOutcomeToast(outcome: LinkOutcome, method: Method, email: string): ToastInput {
	const name = methodName(method);
	const id = `link-${outcome}-${method}`;
	switch (outcome) {
		case "linked":
			return {
				id,
				state: "success",
				message: `${name} is linked`,
				description: "You can now use it to sign in to this account.",
			};
		case "cancelled":
			return {
				id,
				state: "info",
				message: `${name} wasn’t linked`,
				description: "You cancelled before it finished. Nothing changed.",
			};
		case "email-mismatch":
			return {
				id,
				state: "error",
				message: `That ${name} account uses a different email`,
				description: `Link a ${name} account whose verified email is ${email}.`,
			};
		case "linked-elsewhere":
			return {
				id,
				state: "error",
				message: `That ${name} account belongs to another Ditto account`,
				description: `Link a different ${name} account, or sign in to the one it belongs to.`,
			};
		case "interrupted":
			return {
				id,
				state: "error",
				message: `${name} wasn’t linked`,
				description:
					"Your session changed or the confirmation expired before linking finished. Try again.",
			};
	}
}

export const signedOutToast: ToastInput = {
	id: "signed-out",
	state: "success",
	message: "Signed out",
};

export const signOutFailedToast: ToastInput = {
	id: "signed-out",
	state: "error",
	message: "Couldn’t sign out",
	description: "Try signing out again.",
};

export const previewAccount: Account = {
	displayName: "Ada Lovelace",
	email: "ada@example.com",
	methods: ["github"],
};
