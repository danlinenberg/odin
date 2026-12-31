import { Button } from "@odin/ui/button";
import { Input } from "@odin/ui/input";
import { toast } from "@odin/ui/sonner";
import { Textarea } from "@odin/ui/textarea";
import { cn } from "@odin/ui/utils";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { FEED_NOTICE_BOX } from "renderer/routes/_authenticated/_odin/components/FeedChrome";
import { resetOdinFeeds } from "renderer/routes/_authenticated/_odin/hooks/useOdinProfile";

/**
 * Sign in to a provider - the one way into every Odin connection.
 *
 * There is no token to paste and no environment variable to set: a shell
 * variable is ambient and would sign every profile into the same account, and
 * a pasted token is the chore OAuth exists to remove. So this button is the
 * whole story, and it lives wherever a missing connection is noticed - the
 * Connections screen and, through `ConnectNotice`, the empty feed itself.
 *
 * Slack, Jira, Notion, Google Calendar and Google Drive run the browser consent flow: the
 * token comes back through a deep link into the main process, so this polls
 * for the result rather than awaiting a response. GitHub runs the device flow, which shows a
 * code instead.
 */

export type Provider =
	| "slack"
	| "jira"
	| "github"
	| "notion"
	| "gmail"
	| "clickup"
	| "calendar"
	| "airtable"
	| "determ";

export const PROVIDER_NAME: Record<Provider, string> = {
	slack: "Slack",
	jira: "Jira",
	github: "GitHub",
	notion: "Notion",
	gmail: "Gmail",
	clickup: "ClickUp",
	calendar: "Calendar",
	airtable: "Airtable",
	determ: "Determ",
};

type OAuthProvider = Exclude<
	Provider,
	"github" | "gmail" | "clickup" | "determ"
>;

/** Whose account the sign-in button opens, where it isn't the provider's own. */
const SIGN_IN_NAME: Partial<Record<OAuthProvider, string>> = {
	calendar: "Google",
};

/** What the consent screen is about to ask for, in one line. */
const SCOPE_BLURB: Record<Provider, string> = {
	slack:
		"Opens Slack in your browser. Read-only: your reactions and the messages behind them.",
	jira: "Opens Atlassian in your browser. Read-only access to issues and users.",
	github:
		"Opens github.com and asks for a code - scopes: repo, read:org, workflow.",
	notion: "Opens Notion in your browser, where you choose what it can see.",
	gmail: "An app password - read-only access to your unread mail.",
	clickup:
		"A personal API token - lets sessions read the ClickUp tasks they're given.",
	calendar:
		"Opens Google in your browser. Read-only, so your meetings show up as things to prepare for.",
	airtable:
		"Opens Airtable in your browser, where you pick the bases Odin may read. Read-only.",
	determ:
		"An API token and the feeds to read - each mention from the last week is a row.",
};

export function ConnectProvider({
	provider,
	onConnected,
	addAccount = false,
}: {
	provider: Provider;
	/** Runs after the feeds have been reset, for closing a panel and the like. */
	onConnected?: () => void;
	/** GitHub only: connect another account beside the current one. */
	addAccount?: boolean;
}) {
	const queryClient = useQueryClient();
	const done = () => {
		// The credential changed under every feed, not just this provider's -
		// the same refetch also repaints the Connections rows.
		resetOdinFeeds(queryClient);
		onConnected?.();
	};

	// Remounted per provider, so the branch below never reorders hooks.
	return provider === "github" ? (
		<GithubConnect onDone={done} add={addAccount} />
	) : provider === "gmail" ? (
		<GmailConnect onDone={done} />
	) : provider === "clickup" ? (
		<ClickupConnect onDone={done} />
	) : provider === "determ" ? (
		<LinkedConnect
			name="Determ"
			tokenUrl="https://app.determ.com"
			tokenHelp="Settings → Account Settings → API token (only on plans with API access). Then paste it."
			guideUrl="https://developers.determ.com/getting-started.html"
			tokenPlaceholder="API token"
			linksHelp="One feed link per line, copied from the address bar (app.determ.com/…/feed/q/…)."
			linksPlaceholder="https://app.determ.com/…/feed/q/…"
			save={electronTrpc.connections.saveDeterm.useMutation}
			onDone={done}
		/>
	) : provider === "calendar" ? (
		<CalendarConnect onDone={done} />
	) : (
		<OAuthConnect provider={provider} onDone={done} />
	);
}

/**
 * A feed's "nothing here because nothing is connected" box: says so, and
 * carries the way out instead of naming a file to go and edit.
 */
export function ConnectNotice({
	provider,
	text,
}: {
	provider: Provider;
	text: string;
}) {
	return (
		<div
			className={cn(
				FEED_NOTICE_BOX,
				"border border-[#25252e] bg-[#111114] text-[#a5a5b3]",
			)}
		>
			<div className="mb-2.5">{text}</div>
			<ConnectProvider provider={provider} />
		</div>
	);
}

function OAuthConnect({
	provider,
	onDone,
}: {
	provider: OAuthProvider;
	onDone: () => void;
}) {
	const name = PROVIDER_NAME[provider];
	const signInName = SIGN_IN_NAME[provider] ?? name;
	const configured = electronTrpc.connections.oauthConfigured.useQuery({
		provider,
	});
	const [state, setState] = useState<string | null>(null);
	const [ownApp, setOwnApp] = useState(false);

	const start = electronTrpc.connections.oauthStart.useMutation({
		onSuccess: (data) => setState(data.state),
		onError: (error) => toast.error(error.message),
	});
	// Poll only while a consent screen is open. It's a browser round trip, so a
	// second is plenty, and it stops as soon as it resolves.
	const result = electronTrpc.connections.oauthResult.useQuery(
		{ provider, state: state ?? "" },
		{ enabled: state !== null, refetchInterval: 1000 },
	);

	const onDoneRef = useRef(onDone);
	onDoneRef.current = onDone;
	useEffect(() => {
		if (!state || !result.data) return;
		if (result.data.status === "connected") {
			toast.success(`${name} connected`);
			setState(null);
			onDoneRef.current();
		} else if (result.data.status === "failed") {
			toast.error(result.data.error ?? `${name} sign-in failed`);
			setState(null);
		}
	}, [state, result.data, name]);

	// The main process forgets a sign-in after 10 minutes, and a callback that
	// never arrives (the browser's "Open Odin?" prompt dismissed, or another
	// Odin build owning odin://) would otherwise leave this waiting forever.
	useEffect(() => {
		if (!state) return;
		const timer = setTimeout(
			() => {
				toast.error(
					`${name} never handed the sign-in back to Odin. If the browser asked to open Odin, allow it, then try again.`,
				);
				setState(null);
			},
			10 * 60 * 1000,
		);
		return () => clearTimeout(timer);
	}, [state, name]);

	if (configured.isLoading) return null;

	// No app, no button: a dead one would fail at the exchange, after someone
	// already approved a consent screen.
	if (!configured.data?.configured) {
		return (
			<OAuthAppForm
				provider={provider}
				onSaved={() => void configured.refetch()}
			/>
		);
	}

	if (state) {
		return (
			<div className="space-y-2">
				<p className="text-xs text-muted-foreground">
					Approve Odin in the browser tab that just opened…
				</p>
				<Button variant="ghost" size="sm" onClick={() => setState(null)}>
					Cancel
				</Button>
			</div>
		);
	}

	return (
		<div className="space-y-2">
			<Button
				size="sm"
				disabled={start.isPending}
				onClick={() => start.mutate({ provider })}
			>
				{start.isPending
					? `Opening ${signInName}…`
					: `Sign in with ${signInName}`}
			</Button>
			<p className="text-xs text-muted-foreground">{SCOPE_BLURB[provider]}</p>
			<button
				type="button"
				onClick={() => setOwnApp((open) => !open)}
				className="text-xs text-muted-foreground underline-offset-2 hover:underline"
			>
				Use my own OAuth app
			</button>
			{ownApp && (
				<OAuthAppForm
					provider={provider}
					override
					onSaved={() => {
						setOwnApp(false);
						void configured.refetch();
					}}
				/>
			)}
		</div>
	);
}

/**
 * Point this provider at an OAuth app from ~/.config/odin.json. A build with no
 * app baked in - a fresh clone run in dev - lands here to set one up; `override`
 * is the same form reached from "Use my own OAuth app" on a build that does have
 * one baked in, to run on your own app instead (the file wins over the baked one).
 */
function OAuthAppForm({
	provider,
	onSaved,
	override = false,
}: {
	provider: OAuthProvider;
	onSaved: () => void;
	override?: boolean;
}) {
	const name = provider === "calendar" ? "Google" : PROVIDER_NAME[provider];
	const [app, setApp] = useState({
		clientId: "",
		clientSecret: "",
		redirectUrl: "",
	});
	const save = electronTrpc.connections.saveOAuthApp.useMutation({
		onSuccess: onSaved,
		onError: (error) => toast.error(error.message),
	});
	const field = (key: keyof typeof app, placeholder: string) => (
		<Input
			value={app[key]}
			onChange={(e) => setApp({ ...app, [key]: e.target.value })}
			placeholder={placeholder}
			type={key === "clientSecret" ? "password" : "text"}
			className="h-8 max-w-96 font-mono text-xs"
		/>
	);

	return (
		<div className="space-y-2">
			<p className="text-xs text-muted-foreground">
				{override
					? `Use your own ${name} app instead of the one built into this build. Paste its Client ID, Client Secret and Redirect URL - they go in ~/.config/odin.json on this machine and win over the built-in app. `
					: `This build has no ${name} app. Paste its Client ID, Client Secret and Redirect URL once on this machine (another machine has them in ~/.config/odin.json). `}
				<GuideLink url={`${OAUTH_GUIDE}#${OAUTH_GUIDE_SECTION[provider]}`}>
					{`How to set up the ${name} app`}
				</GuideLink>
			</p>
			{field("clientId", "Client ID")}
			{field("clientSecret", "Client Secret")}
			{field("redirectUrl", `https://…/${provider}.html`)}
			<Button
				size="sm"
				disabled={
					!app.clientId.trim() ||
					!app.clientSecret.trim() ||
					!app.redirectUrl.trim() ||
					save.isPending
				}
				onClick={() => save.mutate({ provider, ...app })}
			>
				Save
			</Button>
		</div>
	);
}

const OAUTH_GUIDE =
	"https://github.com/danlinenberg/odin/blob/main/docs/oauth/README.md";
/** Each provider's heading in docs/oauth/README.md, as GitHub anchors it. */
const OAUTH_GUIDE_SECTION: Record<OAuthProvider, string> = {
	slack: "2-create-the-slack-app",
	jira: "jira",
	notion: "notion",
	calendar: "google-calendar",
	airtable: "airtable",
};

/** An inline link out to a setup guide, opened in the browser. */
function GuideLink({ url, children }: { url: string; children: string }) {
	const openUrl = electronTrpc.external.openUrl.useMutation();
	return (
		<button
			type="button"
			onClick={() => openUrl.mutate(url)}
			className="text-[#a394ff] underline-offset-2 hover:underline"
		>
			{children} ↗
		</button>
	);
}

/**
 * GitHub's device flow: we show a code, GitHub's page takes it, and we poll
 * until it's approved. No client secret, no redirect URL - the flow GitHub
 * designed for apps like this one.
 */
function GithubConnect({ onDone, add }: { onDone: () => void; add: boolean }) {
	const clientIdQuery = electronTrpc.connections.githubClientId.useQuery();
	const [clientIdInput, setClientIdInput] = useState("");
	const [code, setCode] = useState<{
		userCode: string;
		verificationUri: string;
		deviceCode: string;
		intervalSeconds: number;
	} | null>(null);
	const openUrl = electronTrpc.external.openUrl.useMutation();

	const saveClientId = electronTrpc.connections.saveGithubClientId.useMutation({
		onSuccess: () => void clientIdQuery.refetch(),
		onError: (error) => toast.error(error.message),
	});
	const start = electronTrpc.connections.githubDeviceStart.useMutation({
		onSuccess: (data) => setCode(data),
		onError: (error) => toast.error(error.message),
	});
	const poll = electronTrpc.connections.githubDevicePoll.useMutation();

	// Poll on the interval GitHub asked for, until it's approved, fails, or the
	// panel closes. The mutation and the callback are held in refs and the effect
	// depends only on `code`: the parent re-renders on every status refetch, and
	// a re-running effect would clear the pending timer each time - polling every
	// few seconds would then never actually fire.
	const pollRef = useRef(poll);
	pollRef.current = poll;
	const onDoneRef = useRef(onDone);
	onDoneRef.current = onDone;
	useEffect(() => {
		if (!code) return;
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout>;
		const tick = async (delaySeconds: number) => {
			timer = setTimeout(async () => {
				if (cancelled) return;
				try {
					const result = await pollRef.current.mutateAsync({
						deviceCode: code.deviceCode,
						add,
					});
					if (cancelled) return;
					if (result.state === "connected") {
						toast.success("GitHub connected");
						setCode(null);
						onDoneRef.current();
						return;
					}
					void tick(result.intervalSeconds ?? delaySeconds);
				} catch (error) {
					if (cancelled) return;
					toast.error(error instanceof Error ? error.message : String(error));
					setCode(null);
				}
			}, delaySeconds * 1000);
		};
		void tick(code.intervalSeconds);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [code, add]);

	if (clientIdQuery.isLoading) return null;

	if (!clientIdQuery.data?.clientId) {
		return (
			<div className="space-y-2">
				<p className="text-xs text-muted-foreground">
					Device login needs a GitHub OAuth app (one-time): create one with
					“Enable Device Flow” checked, then paste its Client ID. No secret
					needed.
				</p>
				<div className="flex gap-2">
					<Input
						value={clientIdInput}
						onChange={(e) => setClientIdInput(e.target.value)}
						placeholder="Ov23li…"
						className="h-8 max-w-72 font-mono text-xs"
					/>
					<Button
						size="sm"
						disabled={!clientIdInput.trim() || saveClientId.isPending}
						onClick={() => saveClientId.mutate({ clientId: clientIdInput })}
					>
						Save
					</Button>
				</div>
				<button
					type="button"
					onClick={() =>
						openUrl.mutate("https://github.com/settings/developers")
					}
					className="text-xs text-muted-foreground underline-offset-2 hover:underline"
				>
					Create an OAuth app ↗ github.com
				</button>
			</div>
		);
	}

	if (code) {
		return (
			<div className="space-y-2">
				<p className="text-xs text-muted-foreground">
					Enter this code on GitHub (the page should already be open):
				</p>
				<div className="select-text cursor-text font-mono text-lg tracking-[.2em]">
					{code.userCode}
				</div>
				<p className="text-xs text-muted-foreground">Waiting for approval…</p>
				<button
					type="button"
					onClick={() => openUrl.mutate(code.verificationUri)}
					className="text-xs text-muted-foreground underline-offset-2 hover:underline"
				>
					Reopen {code.verificationUri} ↗
				</button>
			</div>
		);
	}

	return (
		<div className="space-y-2">
			<Button
				size="sm"
				disabled={start.isPending}
				onClick={() => start.mutate()}
			>
				{start.isPending
					? "Starting…"
					: add
						? "Sign in with another GitHub account"
						: "Sign in with GitHub"}
			</Button>
			<p className="text-xs text-muted-foreground">
				{add
					? "GitHub approves the account signed in on github.com - switch to the other account there first."
					: SCOPE_BLURB.github}
			</p>
		</div>
	);
}

/**
 * Gmail skips OAuth (it'd need a Google Cloud app and Google's review): an
 * app password is Basic auth on Gmail's Atom feed. The main process checks it
 * against the feed before saving, so a wrong one fails right here.
 */
/** Odin's own purple, filled - both steps of the form are the thing to click. */
const GMAIL_CTA =
	"rounded-[7px] bg-[#a394ff] px-3 py-1.5 text-xs font-semibold text-[#131126] transition-colors hover:bg-[#b8adff] disabled:opacity-40";

function GmailConnect({ onDone }: { onDone: () => void }) {
	const [address, setAddress] = useState("");
	const [appPassword, setAppPassword] = useState("");
	const openUrl = electronTrpc.external.openUrl.useMutation();
	const save = electronTrpc.connections.saveGmail.useMutation({
		onSuccess: () => {
			toast.success("Gmail connected");
			onDone();
		},
		onError: (error) => toast.error(error.message),
	});
	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				save.mutate({ address, appPassword });
			}}
		>
			<button
				type="button"
				className={GMAIL_CTA}
				onClick={() =>
					openUrl.mutate("https://myaccount.google.com/apppasswords")
				}
			>
				1. Create an app password ↗
			</button>
			<p className="text-xs text-muted-foreground">
				Needs 2-Step Verification. Then paste it below.
			</p>
			<Input
				type="email"
				placeholder="you@example.com"
				value={address}
				onChange={(event) => setAddress(event.target.value)}
			/>
			<Input
				type="password"
				placeholder="App password - abcd efgh ijkl mnop"
				value={appPassword}
				onChange={(event) => setAppPassword(event.target.value)}
			/>
			<button
				type="submit"
				className={GMAIL_CTA}
				disabled={!address || !appPassword || save.isPending}
			>
				{save.isPending ? "Checking…" : "2. Connect Gmail"}
			</button>
		</form>
	);
}

/** Like Gmail: ClickUp's OAuth needs a registered app, so it takes a pasted token. */
function ClickupConnect({ onDone }: { onDone: () => void }) {
	const [token, setToken] = useState("");
	const openUrl = electronTrpc.external.openUrl.useMutation();
	const save = electronTrpc.connections.saveClickup.useMutation({
		onSuccess: () => {
			toast.success("ClickUp connected");
			onDone();
		},
		onError: (error) => toast.error(error.message),
	});
	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				save.mutate({ token });
			}}
		>
			<button
				type="button"
				className={GMAIL_CTA}
				onClick={() => openUrl.mutate("https://app.clickup.com/settings/apps")}
			>
				1. Generate an API token ↗
			</button>
			<p className="text-xs text-muted-foreground">
				Settings → Apps → API Token. Then paste it below.
			</p>
			<Input
				type="password"
				placeholder="pk_…"
				value={token}
				onChange={(event) => setToken(event.target.value)}
			/>
			<button
				type="submit"
				className={GMAIL_CTA}
				disabled={!token || save.isPending}
			>
				{save.isPending ? "Checking…" : "2. Connect ClickUp"}
			</button>
		</form>
	);
}

/**
 * Determ has no OAuth, so a pasted token, plus the feed links whose
 * mentions are the feed.
 */
function LinkedConnect({
	name,
	tokenUrl,
	tokenHelp,
	guideUrl,
	tokenPlaceholder,
	linksHelp,
	linksPlaceholder,
	save: useSave,
	onDone,
}: {
	name: string;
	tokenUrl: string;
	tokenHelp: string;
	guideUrl: string;
	tokenPlaceholder: string;
	linksHelp: string;
	linksPlaceholder: string;
	save: typeof electronTrpc.connections.saveDeterm.useMutation;
	onDone: () => void;
}) {
	const [token, setToken] = useState("");
	const [links, setLinks] = useState("");
	const openUrl = electronTrpc.external.openUrl.useMutation();
	const save = useSave({
		onSuccess: () => {
			toast.success(`${name} connected`);
			onDone();
		},
		onError: (error) => toast.error(error.message),
	});
	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				save.mutate({ token, links: links.split("\n") });
			}}
		>
			<button
				type="button"
				className={GMAIL_CTA}
				onClick={() => openUrl.mutate(tokenUrl)}
			>
				1. Get an API token ↗
			</button>
			<p className="text-xs text-muted-foreground">
				{tokenHelp}{" "}
				<GuideLink url={guideUrl}>{`${name}'s API guide`}</GuideLink>
			</p>
			<Input
				type="password"
				placeholder={tokenPlaceholder}
				value={token}
				onChange={(event) => setToken(event.target.value)}
			/>
			<p className="text-xs text-muted-foreground">{linksHelp}</p>
			<Textarea
				placeholder={linksPlaceholder}
				value={links}
				onChange={(event) => setLinks(event.target.value)}
			/>
			<button
				type="submit"
				className={GMAIL_CTA}
				disabled={!token || !links.trim() || save.isPending}
			>
				{save.isPending ? "Checking…" : `2. Connect ${name}`}
			</button>
		</form>
	);
}

/**
 * Google signs in like the other OAuth rows. Outlook and iCloud have no app
 * here, so their secret iCal address stays a way in - and it is the only one
 * in a build that has no Google app yet.
 */
function CalendarConnect({ onDone }: { onDone: () => void }) {
	const configured = electronTrpc.connections.oauthConfigured.useQuery({
		provider: "calendar",
	});
	const [other, setOther] = useState<"ical" | "app" | null>(null);
	if (configured.isLoading) return null;
	const toggle = (to: "ical" | "app", label: string) => (
		<button
			type="button"
			onClick={() => setOther(other === to ? null : to)}
			className="text-xs text-muted-foreground underline-offset-2 hover:underline"
		>
			{label}
		</button>
	);

	if (configured.data?.configured) {
		return (
			<div className="space-y-2">
				<OAuthConnect provider="calendar" onDone={onDone} />
				{toggle(
					"ical",
					"No Google sign-in? Paste your calendar's secret iCal address instead",
				)}
				{other === "ical" && <ICalConnect onDone={onDone} />}
			</div>
		);
	}
	return (
		<div className="space-y-2">
			<ICalConnect onDone={onDone} />
			{toggle("app", "Sign in with Google instead")}
			{other === "app" && (
				<OAuthAppForm
					provider="calendar"
					onSaved={() => void configured.refetch()}
				/>
			)}
		</div>
	);
}

/** Google, Outlook and iCloud each publish a private, read-only iCal address. */
function ICalConnect({ onDone }: { onDone: () => void }) {
	const [url, setUrl] = useState("");
	const openUrl = electronTrpc.external.openUrl.useMutation();
	const save = electronTrpc.connections.saveCalendar.useMutation({
		onSuccess: () => {
			toast.success("Calendar connected");
			onDone();
		},
		onError: (error) => toast.error(error.message),
	});
	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				save.mutate({ url });
			}}
		>
			<button
				type="button"
				className={GMAIL_CTA}
				onClick={() =>
					openUrl.mutate("https://calendar.google.com/calendar/r/settings")
				}
			>
				1. Copy your secret iCal address ↗
			</button>
			<ol className="list-decimal space-y-0.5 pl-4 text-xs text-muted-foreground">
				<li>
					In Google Calendar's settings, click your calendar under Settings for
					my calendars.
				</li>
				<li>
					Scroll to Integrate calendar and copy Secret address in iCal format.
				</li>
				<li>Paste it below. It works like a password: keep it private.</li>
			</ol>
			<p className="text-xs text-muted-foreground">
				No secret address there? Your Google Workspace admin turned it off.
				Outlook and iCloud share links work too.
			</p>
			<Input
				type="password"
				placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics"
				value={url}
				onChange={(event) => setUrl(event.target.value)}
			/>
			<button
				type="submit"
				className={GMAIL_CTA}
				disabled={!url || save.isPending}
			>
				{save.isPending ? "Checking…" : "2. Connect Calendar"}
			</button>
		</form>
	);
}
