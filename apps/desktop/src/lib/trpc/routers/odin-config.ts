import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Host } from "main/lib/remote-host/host-base";
import { hostFrom } from "main/lib/remote-host/host-kind";
import { DEFAULT_PROFILE_ID, PROFILE_RESTORE_MS } from "shared/odin-profile";

/**
 * Odin's own config file - `~/.config/odin.json`.
 *
 * Every Odin feed (Notion tasks, Jira, GitHub, Slack) reads its credentials
 * from this file, and every one of them is an OAuth token Settings →
 * Connections wrote after a sign-in. Nothing here is pasted or exported from a
 * shell - a packaged app launched from Finder has no shell env anyway.
 *
 * The file holds one bundle of credentials **per profile** - work and personal
 * are different Slack workspaces, different Jiras, different GitHub accounts -
 * and everything else in Odin that is account-shaped (the Slack queue, board
 * sessions, my tasks) is scoped by the same profile id.
 *
 * Main process only: the tokens must never reach the renderer.
 */

/** One extra GitHub connection, signed in through the same device flow. */
export interface GithubAccount {
	login: string;
	token: string;
	refreshToken?: string;
	expiresAt?: number;
}

/** One email I told Odin to ignore mail like. */
export interface IgnoredEmail {
	from: string | null;
	fromEmail: string | null;
	subject: string;
}

/** A remote host as Odin's config file keeps it (main/lib/remote-host/host-kind). */
export interface RemoteHostConfig {
	on: boolean;
	instanceId: string;
	name: string;
	profile?: string;
	region?: string;
	/** Set for a machine reached over SSH, no AWS (main/lib/remote-host/ssh-host). */
	address?: string;
	/** That machine's SSH port; 22, or its ssh config's, when unset. */
	port?: number;
	/** The Linux user sessions run as: this Odin user's own (linuxUserName). */
	user: string;
	/** The host's own login with sudo (ubuntu), for root's work. Unset: from when users shared `user`, or no sudo on a machine over SSH. */
	adminUser?: string;
	/** Where the host keeps its clones, e.g. ~/repos. */
	reposRoot: string;
	/** Connectors whose tokens are kept on the host, for sessions there with this computer asleep. */
	connectors?: string[];
	/** Parts of ~/.claude copied to the host (main/lib/remote-host/claude-sync). */
	claudeSetup?: string[];
	/** When they were last copied, epoch ms. */
	claudeSetupSyncedAt?: number;
	/** Hooks the last sync left out on the host: they name files it doesn't have. */
	claudeSetupDropped?: string[];
	/** true: sessions there move to ANTHROPIC_API_KEY at the plan limit. Unset: as claude-auto does on this computer (api-key-fallback). */
	apiKeyFallback?: boolean;
	/**
	 * Logins of the connected GitHub accounts whose token may go to the
	 * host - with a session, and as the GitHub connector. Unset: the main
	 * connection alone, as before the switches existed
	 * (main/lib/remote-host/github-on-host).
	 */
	githubOnHost?: string[];
	/**
	 * Logins the host has a GitHub sign-in of its own for, done from
	 * Settings (main/lib/remote-host/github-host-login). The host keeps
	 * and refreshes those; this computer's token goes for the others.
	 */
	githubHostSignIns?: string[];
	/** The githubHostSignIns made since Odin asks GitHub for `workflow`. */
	githubHostWorkflowSignIns?: string[];
	/**
	 * The host has a Jira sign-in of its own (jira-oauth for the host),
	 * which it refreshes. Dropped with the Jira connector.
	 */
	jiraHostSignIn?: boolean;
	/** The same for Notion (notion-oauth for the host). Dropped with the Notion connector. */
	notionHostSignIn?: boolean;
	/** Claude Code connectors (mcpOAuth keys) the host has a sign-in of its own for, which its Claude Code refreshes. */
	mcpHostSignIns?: string[];
	/** AWS profile names defined on the host, signed in with its instance role (main/lib/remote-host/aws-on-host). */
	awsProfiles?: string[];
	/**
	 * Files under home the user brings to the host, one by one: copied to
	 * the same place in the host user's home, mode 0600
	 * (main/lib/remote-host/local-credentials). Unset or empty: none.
	 */
	bringFiles?: string[];
	/** Env var names the user brings: their values from this computer, for that user's host sessions only. */
	bringEnv?: string[];
	/**
	 * Settings > Remote > Phone, "Tasks with the Mac closed": the top of
	 * Next in line is kept on the host, for the phone to start there with
	 * this computer away (main/lib/remote-host/away). Unset: off.
	 */
	awayTasks?: boolean;
}

export interface OdinFileConfig {
	/** Notion OAuth access token. */
	notionToken?: string;
	/** Notion database the Tasks view lists rows from (picked in that view). */
	notionTaskDbId?: string;
	/** Also list open comment threads that @-mention me as Notion tasks. */
	notionMentions?: boolean;
	/** Legacy name for the same thing - still read, only ever cleared. */
	slackQueueDbId?: string;
	defaultRepo?: string;
	/** Settings > Remote: where to look for AWS hosts and the tags they carry, and what every host gets at setup. */
	awsInstances?: {
		profile?: string;
		region?: string;
		tags?: { key: string; value: string }[];
		/** An IAM policy Use puts on the host's role beside SSM's when it gives the host SSM access: what a plugin there needs, e.g. reads on your secrets (shared/host-setup). */
		hostPolicyArn?: string;
		/** OS packages Use installs on the host, space-separated: the tools those plugins and their skills run. */
		hostPackages?: string;
	};
	/**
	 * Hosts picked before the current one, newest first: a session keeps
	 * running on the host it started on, and its pane finds it here by name.
	 */
	pastRemoteHosts?: RemoteHostConfig[];
	/**
	 * More hosts new sessions may start on beside `remoteHost`, its
	 * cluster (AWS's by their tag, machines over SSH as added in Settings): a launch picks the one with the most free memory. Each runs
	 * with the main host's settings (main/lib/remote-host/host-by-name).
	 */
	clusterHosts?: {
		instanceId: string;
		name: string;
		profile?: string;
		region?: string;
		adminUser?: string;
		address?: string;
		port?: number;
		user?: string;
		reposRoot?: string;
	}[];
	/**
	 * What each host last got of the Claude setup: a fingerprint of the chosen
	 * parts of ~/.claude, by `instanceId:user` (main/lib/remote-host/setup-autosync).
	 * A session start copies them again only when this differs.
	 */
	claudeSetupSent?: Record<string, string>;
	/** The host new sessions run on while `on` is true: an EC2 instance, or a machine over SSH. */
	remoteHost?: RemoteHostConfig;
	/**
	 * The secret a remote host's service sends with every request through the
	 * tunnel to this computer's Odin (main/lib/notifications/listen
	 * listenForTunnel); made once, sent with the host user's tokens.
	 */
	hostTunnelSecret?: string;
	/** `claude setup-token`'s token for remote sessions, encrypted with safeStorage. */
	claudeToken?: string;
	/** An Anthropic API key host sessions move to at the plan limit, in place of ANTHROPIC_API_KEY, encrypted with safeStorage. */
	fallbackApiKey?: string;
	/** Double-tap this modifier to show or hide Odin (main/lib/double-tap). */
	doubleTapModifier?: string;
	/** Settings → Appearance → Text size (shared/text-size). */
	textSize?: number;

	/**
	 * Jira OAuth (Atlassian 3LO). These tokens expire and the refresh token
	 * rotates on every use, so the current pair and the expiry are all stored.
	 * cloudId identifies the site: OAuth calls go to
	 * api.atlassian.com/ex/jira/{cloudId}, never to the site host.
	 */
	jiraClientId?: string;
	jiraClientSecret?: string;
	jiraRedirectUrl?: string;
	jiraAccessToken?: string;
	jiraRefreshToken?: string;
	jiraTokenExpiresAt?: number;
	jiraCloudId?: string;
	/** Site host, for browse links - request paths use cloudId instead. */
	jiraSiteUrl?: string;

	/** Set once the in-app browser has offered to import your browser's sign-ins. */
	cookieImportOffered?: boolean;
	/** Set once the packaged app has rewritten its cookies, so they are encrypted on disk. */
	cookiesEncrypted?: boolean;
	/**
	 * Browsers' cookie keys by Keychain item, encrypted with Odin's safeStorage,
	 * so later imports don't show macOS's Keychain prompt again.
	 */
	cookieKeys?: Record<string, string>;
	/** 1Password accounts the in-app browser's key button searches, as named in 1Password's sidebar. */
	onePasswordAccounts?: string[];

	githubToken?: string;
	/**
	 * An OAuth app with expiring tokens enabled issues an eight-hour access
	 * token and a rotating refresh token; one without them sends neither, and
	 * then `githubToken` alone is the whole story. See `main/lib/github-token`.
	 */
	githubRefreshToken?: string;
	githubTokenExpiresAt?: number;
	/**
	 * Which GitHub account the token belongs to. Cached at sign-in so the `gh`
	 * CLI fallback in `main/lib/github-token` can ask for that same account.
	 */
	githubLogin?: string;
	/**
	 * More GitHub accounts beside the one above - a work and a personal one, say.
	 * Each is used for the repos it can read; see `main/lib/github-token`.
	 */
	githubAccounts?: GithubAccount[];
	/** OAuth app client id used for GitHub's device flow (not a secret). */
	githubClientId?: string;

	/**
	 * Gmail, without OAuth: an app password (myaccount.google.com/apppasswords)
	 * is Basic auth on Gmail's Atom feed of unread inbox mail.
	 */
	gmailAddress?: string;
	gmailAppPassword?: string;
	/** Mail I right-clicked "Ignore mail like this" on: its sender is junk, and the triage model sees it as an example. Newest last, capped. */
	ignoredEmails?: IgnoredEmail[];

	/**
	 * ClickUp personal API token (`pk_…`), pasted like Gmail's app password:
	 * ClickUp's OAuth needs a registered app per workspace. Read by /read only.
	 */
	clickupToken?: string;

	/**
	 * Airtable OAuth connection (data.records:read, schema.bases:read). Access
	 * tokens last an hour; refresh tokens last 60 days and rotate on use.
	 */
	airtableAccessToken?: string;
	airtableRefreshToken?: string;
	airtableTokenExpiresAt?: number;
	/** The view links whose records are the Airtable feed. */
	airtableViews?: string[];
	airtableClientId?: string;
	airtableClientSecret?: string;
	airtableRedirectUrl?: string;

	/**
	 * Determ API token (Settings → Account Settings in Determ) and the feed
	 * links whose mentions are the Determ feed.
	 */
	determToken?: string;
	determFeeds?: string[];

	/**
	 * The calendar's secret iCal address (Google: Settings → your calendar →
	 * Integrate calendar → Secret address in iCal format). Anyone holding it
	 * can read the calendar, so it is kept like a token. The way in for
	 * Outlook and iCloud, and for Google when no OAuth app is set up.
	 */
	calendarUrl?: string;
	/**
	 * Google Calendar OAuth connection (calendar.readonly). Access tokens last
	 * an hour, so the refresh token and the expiry are stored beside them.
	 * Wins over `calendarUrl` when both are set.
	 */
	calendarAccessToken?: string;
	calendarRefreshToken?: string;
	calendarTokenExpiresAt?: number;
	/** The Google Calendar OAuth app, like Notion's. */
	calendarClientId?: string;
	calendarClientSecret?: string;
	calendarRedirectUrl?: string;

	/** Slack **user** token (`xoxp-…`) - bot tokens can't read my reactions. */
	slackToken?: string;
	/** Reaction that queues a message - a Slack name, no colons. Default `eyes`. */
	slackReaction?: string;
	/** Reaction that queues a message and starts its session. Default `robot_face`. */
	slackLaunchReaction?: string;
	/**
	 * Settings > Connections > Slack: Odin reacts with the Queue emoji on its
	 * own to any new message that @-mentions me. Off by default. Needs the
	 * `reactions:write` scope, added to the connection by a Reconnect once this
	 * is on.
	 */
	slackAutoEyesMentions?: boolean;
	/**
	 * Epoch ms when the auto-react baseline was taken. Messages older than this
	 * are left alone, so turning the switch on doesn't react to every mention
	 * sitting in your history.
	 */
	slackAutoEyesSince?: number;
	/**
	 * Highest Slack `ts` auto-react has already walked past, so each sync only
	 * asks about newer mentions. Not strictly needed (`reactions.add` returns
	 * `already_reacted` when the Queue emoji is already there), but it skips the
	 * call and keeps the rate budget for new ones.
	 */
	slackAutoEyesLastTs?: string;
	/**
	 * The tags you added by hand from the board's tag menu. The renderer owns
	 * the list (localStorage); this copy is what the phone reads, so its cards
	 * show them too.
	 */
	customTags?: string[];
	/**
	 * When auto-launch first synced, ms - set once, and its presence means the
	 * baseline below was taken.
	 */
	slackLaunchSince?: number;
	/**
	 * Row ids already carrying the launch reaction on that first sync. They never
	 * start themselves - an old :robot_face: shouldn't open a dozen sessions.
	 */
	slackLaunchBaseline?: string[];
	/**
	 * Slack OAuth app, so people can connect with a click instead of minting a
	 * token by hand. Slack has no PKCE and refuses non-HTTPS redirects, so the
	 * secret lives here and the redirect points at a static page that bounces
	 * the code back into the app (see docs/oauth/README.md).
	 */
	slackClientId?: string;
	slackClientSecret?: string;
	slackRedirectUrl?: string;
	/** The company's AWS access portal, so connecting AWS asks for no address. */
	awsStartUrl?: string;
	/** GitHub teams whose people run sessions on the remote computer only: "acme/product, -alex". */
	cloudOnlyTeams?: string;
	/** GitHub's last answer about them for this profile, for when it gives none. */
	cloudOnlyKnown?: { key: string; answer: "yes" | "no" };

	/**
	 * Notion OAuth connection. Unlike Slack, Notion hands back a refresh token
	 * and its access tokens expire, so both are stored.
	 */
	notionClientId?: string;
	notionClientSecret?: string;
	notionRedirectUrl?: string;
	notionRefreshToken?: string;

	/** Checkout Odin rebuilds itself from. */
	odinRepo?: string;
	/** Remove a session worktree as soon as its PR merges. Unset = on. */
	pruneMergedWorktrees?: boolean;
	/** Settings > Advanced: install a new release while Odin is fully idle. Unset = on. */
	updateWhenIdle?: boolean;
	/** The last version the idle update tried: each gets one try (main/lib/auto-updater). */
	idleUpdateTried?: string;
	/**
	 * Settings > Personalization: sessions may send and schedule Slack
	 * messages as me, not only draft them. Unset or false: the send tools are
	 * denied in Claude's settings (main/lib/agent-setup/slack-tools).
	 */
	slackSendAllowed?: boolean;
	/**
	 * Settings on the Agent to agent page: sessions talk with teammates'
	 * Odin sessions over the encrypted relay line (main/lib/agent-talk).
	 * It also swaps session summaries with teammates' Odins to find the same
	 * work. `name` is the name teammates see (default: the OS user).
	 * Odin brings in only sessions on a remote host; a session on this
	 * computer talks only when the user asks it to (Talk with a teammate's agent).
	 * `topics`: what the user follows, in their words: a teammate's session
	 * about one is a match too. Unset: Odin picks them from the user's work.
	 * `topicsOn: false` follows none. `ignored`: what the user said to ignore,
	 * and matches like it aren't asked about.
	 */
	agentTalk?: {
		on?: boolean;
		name?: string;
		topics?: string[];
		topicsOn?: boolean;
		ignored?: string[];
	};
	/**
	 * Settings > Remote > Auto-start: the sources (AUTO_START_SOURCES) whose
	 * new tasks start a session on their own while the remote host is on.
	 */
	autoStartSources?: string[];
	/**
	 * Every task key Auto-start has already looked at, per source, so a task
	 * is judged new once: what a source shows the first time is its baseline,
	 * never started (main/lib/remote-host/auto-start).
	 */
	autoStartSeen?: Record<string, string[]>;
}

/** Override exists so tests can point at a temp file instead of $HOME. */
function configPath(): string {
	return process.env.ODIN_CONFIG_PATH ?? join(homedir(), ".config/odin.json");
}

// ---------------------------------------------------------------------------
// Profiles
//
// A profile is one set of accounts: its own Slack, Jira, GitHub and Notion.
// The id is what the rest of the app stamps on the things a profile owns -
// Slack queue rows, board sessions, my tasks - so it must be stable once
// written. The profile the flat pre-profiles file becomes keeps the literal id
// `default`, which is also what an unstamped row is read as.
// ---------------------------------------------------------------------------

export { DEFAULT_PROFILE_ID };

export interface OdinProfile {
	id: string;
	name: string;
	config: OdinFileConfig;
}

/**
 * Keys that describe this machine rather than an account, and so stay at the
 * top level and are shared by every profile. `odinRepo` is the checkout Odin
 * rebuilds itself from - a new profile that lost it would break Update Odin.
 */
const SHARED_KEYS = [
	"odinRepo",
	"doubleTapModifier",
	"pruneMergedWorktrees",
	"updateWhenIdle",
	"idleUpdateTried",
	"textSize",
	// Claude's settings are one file per machine, so the Slack send switch is too.
	"slackSendAllowed",
	// Tags you added on the board, as the renderer keeps them - one list per machine.
	"customTags",
	// The OAuth apps: which Slack/Jira/Notion app Odin *is*, and
	// GitHub's device-flow client id. They describe the build, not an account,
	// so every profile signs in through the same one - a profile that didn't
	// have them would offer no way to sign in at all.
	"slackClientId",
	"slackClientSecret",
	"slackRedirectUrl",
	"awsStartUrl",
	"cloudOnlyTeams",
	"jiraClientId",
	"jiraClientSecret",
	"jiraRedirectUrl",
	"notionClientId",
	"notionClientSecret",
	"notionRedirectUrl",
	"calendarClientId",
	"calendarClientSecret",
	"calendarRedirectUrl",
	"airtableClientId",
	"airtableClientSecret",
	"airtableRedirectUrl",
	"githubClientId",
	// Agent to agent: the team, its identity and the matches are one set per machine,
	// so the switch is too - per profile, changing profile turned it off unseen.
	"agentTalk",
] as const;

interface DeletedProfile extends OdinProfile {
	deletedAt: number;
}

interface RootConfig {
	activeProfileId: string;
	profiles: OdinProfile[];
	/** Deleted in the last 30 days, restorable. Older ones drop on read. */
	deletedProfiles: DeletedProfile[];
	shared: OdinFileConfig;
}

/**
 * The file, normalised. A pre-profiles file (credentials at the top level) is
 * read as the single `default` profile; it's rewritten in that shape by the
 * next write, so there is no separate migration step to run or to fail.
 */
function readRoot(): RootConfig {
	let raw: Record<string, unknown> = {};
	try {
		raw = JSON.parse(readFileSync(configPath(), "utf-8")) as Record<
			string,
			unknown
		>;
	} catch {
		raw = {};
	}

	const shared: OdinFileConfig = {};
	for (const key of SHARED_KEYS) {
		const value = raw[key];
		if (value !== undefined) (shared as Record<string, unknown>)[key] = value;
	}

	let profiles = Array.isArray(raw.profiles)
		? (raw.profiles as OdinProfile[]).filter((p) => p?.id && p?.name)
		: null;
	if (!profiles) {
		const { profiles: _p, activeProfileId: _a, ...flat } = raw;
		for (const key of SHARED_KEYS) delete flat[key];
		profiles = [
			{
				id: DEFAULT_PROFILE_ID,
				name: "Default",
				config: flat as OdinFileConfig,
			},
		];
	}
	if (profiles.length === 0) {
		profiles = [{ id: DEFAULT_PROFILE_ID, name: "Default", config: {} }];
	}

	// Files written before the apps became shared keep them inside a profile;
	// hoist them, or every other profile comes up with nothing to sign in
	// with.
	for (const key of SHARED_KEYS) {
		if (shared[key] !== undefined) continue;
		const owner = profiles.find((p) => p.config?.[key] !== undefined);
		if (owner) (shared as Record<string, unknown>)[key] = owner.config[key];
	}
	// A profile's own copy would override the shared value on read and outlive every change to it.
	for (const profile of profiles) {
		for (const key of SHARED_KEYS) {
			delete (profile.config as Record<string, unknown>)?.[key];
		}
	}

	// Jira's old API-token trio, from before sign-in existed. Dropped on read,
	// so a live token stops being handed out now and leaves the file on the
	// next write.
	for (const profile of profiles) {
		for (const key of ["jiraBaseUrl", "jiraEmail", "jiraToken"]) {
			delete (profile.config as Record<string, unknown>)?.[key];
		}
	}

	// An active id naming a profile that no longer exists falls back to the
	// first one - never to "no profile", which would read as "nothing connected".
	const wanted = raw.activeProfileId;
	const activeProfileId = profiles.some((p) => p.id === wanted)
		? (wanted as string)
		: profiles[0].id;

	const deletedProfiles = (
		Array.isArray(raw.deletedProfiles)
			? (raw.deletedProfiles as DeletedProfile[])
			: []
	).filter(
		(p) =>
			p?.id &&
			p?.name &&
			typeof p.deletedAt === "number" &&
			Date.now() - p.deletedAt < PROFILE_RESTORE_MS,
	);

	return { activeProfileId, profiles, deletedProfiles, shared };
}

function writeRoot(root: RootConfig): void {
	const path = configPath();
	mkdirSync(dirname(path), { recursive: true });
	const body = {
		activeProfileId: root.activeProfileId,
		...root.shared,
		profiles: root.profiles,
		deletedProfiles: root.deletedProfiles,
	};
	writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, "utf-8");
	// It holds API tokens - keep it owner-only like the rest of ~/.odin.
	chmodSync(path, 0o600);
}

/**
 * The config as Odin reads it: the file's, with its hosts as hosts
 * (hostFrom) instead of their JSON. Written back, they are JSON again.
 */
export type OdinConfig = Omit<
	OdinFileConfig,
	"remoteHost" | "pastRemoteHosts"
> & {
	remoteHost?: Host<RemoteHostConfig>;
	pastRemoteHosts?: Host<RemoteHostConfig>[];
};

function withHosts(config: OdinFileConfig): OdinConfig {
	const { remoteHost: host, pastRemoteHosts: past, ...rest } = config;
	return {
		...rest,
		...(host && { remoteHost: hostFrom(host) }),
		...(past && { pastRemoteHosts: past.map((one) => hostFrom(one)) }),
	};
}

/** The active profile's credentials, plus the machine-wide keys. */
export function readOdinConfig(): OdinConfig {
	const root = readRoot();
	const active = root.profiles.find((p) => p.id === root.activeProfileId);
	return withHosts({ ...root.shared, ...active?.config });
}

/**
 * Merge `patch` into the active profile and return the result. A key set to
 * `undefined` is deleted rather than written as null, so "disconnect" leaves
 * no residue.
 */
export function updateOdinConfig(patch: OdinFileConfig): OdinConfig {
	const root = readRoot();
	const active =
		root.profiles.find((p) => p.id === root.activeProfileId) ??
		root.profiles[0];
	const shared: Record<string, unknown> = { ...root.shared };
	const config: Record<string, unknown> = { ...active.config };
	for (const [key, value] of Object.entries(patch)) {
		const target = (SHARED_KEYS as readonly string[]).includes(key)
			? shared
			: config;
		if (value === undefined || value === "") delete target[key];
		else target[key] = value;
	}
	active.config = config as OdinFileConfig;
	writeRoot({ ...root, shared: shared as OdinFileConfig });
	return withHosts({ ...shared, ...config } as OdinFileConfig);
}

/** A profile's config as `readOdinConfig` gives the active one's; {} for an id Odin doesn't know. */
export function readProfileConfig(id: string): OdinConfig {
	const root = readRoot();
	const profile = root.profiles.find((p) => p.id === id);
	return profile ? withHosts({ ...root.shared, ...profile.config }) : {};
}

export function activeProfileId(): string {
	return readRoot().activeProfileId;
}

export function listProfiles(): {
	id: string;
	name: string;
	active: boolean;
}[] {
	const root = readRoot();
	return root.profiles.map((p) => ({
		id: p.id,
		name: p.name,
		active: p.id === root.activeProfileId,
	}));
}

/** Profiles deleted in the last 30 days, newest first. */
export function listDeletedProfiles(): {
	id: string;
	name: string;
	deletedAt: number;
}[] {
	return readRoot()
		.deletedProfiles.map(({ id, name, deletedAt }) => ({
			id,
			name,
			deletedAt,
		}))
		.sort((a, b) => b.deletedAt - a.deletedAt);
}

/** Bring a deleted profile back, credentials and all. It does not become active. */
export function restoreProfile(id: string): void {
	const root = readRoot();
	const deleted = root.deletedProfiles.find((p) => p.id === id);
	if (!deleted) throw new Error(`No deleted profile to restore: ${id}`);
	const { deletedAt: _d, ...profile } = deleted;
	writeRoot({
		...root,
		profiles: [...root.profiles, profile],
		deletedProfiles: root.deletedProfiles.filter((p) => p.id !== id),
	});
}

export function setActiveProfile(id: string): void {
	const root = readRoot();
	if (!root.profiles.some((p) => p.id === id)) {
		throw new Error(`No such profile: ${id}`);
	}
	writeRoot({ ...root, activeProfileId: id });
}

/** A new profile starts empty - you connect its accounts from scratch. */
export function createProfile(name: string): OdinProfile {
	const root = readRoot();
	const profile: OdinProfile = { id: crypto.randomUUID(), name, config: {} };
	writeRoot({ ...root, profiles: [...root.profiles, profile] });
	return profile;
}

export function renameProfile(id: string, name: string): void {
	const root = readRoot();
	const profile = root.profiles.find((p) => p.id === id);
	if (!profile) throw new Error(`No such profile: ${id}`);
	profile.name = name;
	writeRoot(root);
}

/**
 * Delete a profile. It moves to `deletedProfiles` and can be restored for 30
 * days; after that the next read drops it and its credentials. Returns the
 * profile that is active afterwards. The last profile can't go: Odin always has exactly one set of
 * accounts in play, and "none" has no meaning anywhere downstream.
 */
export function deleteProfile(id: string): string {
	const root = readRoot();
	if (root.profiles.length <= 1) {
		throw new Error("The last profile can't be deleted");
	}
	const gone = root.profiles.find((p) => p.id === id);
	if (!gone) throw new Error(`No such profile: ${id}`);
	const profiles = root.profiles.filter((p) => p.id !== id);
	const activeProfileId =
		root.activeProfileId === id ? profiles[0].id : root.activeProfileId;
	writeRoot({
		...root,
		profiles,
		activeProfileId,
		deletedProfiles: [
			...root.deletedProfiles,
			{ ...gone, deletedAt: Date.now() },
		],
	});
	return activeProfileId;
}

// ---------------------------------------------------------------------------
// Credential resolution
//
// One place per provider, so the feed that uses a credential and the
// Connections screen that reports on it can never disagree.
//
// An account credential comes from the active profile and nowhere else: it is
// there because someone signed in *on this profile*. The environment is not
// consulted at all - a shell exports one set of accounts, so falling back to
// it would mean a brand-new empty profile came up already signed into the work
// Jira, GitHub and Notion, which is exactly what profiles exist to stop.
//
// The OAuth *apps* below (which Slack/Jira/Notion app Odin is, and
// GitHub's device-flow client id) are not account credentials - they describe
// the build - so those do read the environment, and are shared by every
// profile.
// ---------------------------------------------------------------------------

function fromEnv(...names: string[]): string | null {
	for (const name of names) {
		const value = process.env[name];
		if (value) return value;
	}
	return null;
}

/** App config - this machine's override, else the environment. */
function appValue(
	envNames: string[],
	fileValue: string | undefined,
): string | null {
	if (fileValue) return fileValue;
	return fromEnv(...envNames);
}

/** Slack **user** token - a bot token cannot read my reactions. */
export function resolveSlackToken(): string | null {
	return readOdinConfig().slackToken ?? null;
}

export function resolveGithubToken(): string | null {
	return readOdinConfig().githubToken ?? null;
}

export function resolveNotionToken(): string | null {
	return readOdinConfig().notionToken ?? null;
}

export interface JiraOAuthApp {
	clientId: string;
	clientSecret: string;
	redirectUrl: string;
}

/**
 * The Jira OAuth app, if one is configured. All three parts are required, for
 * the same reason as the others: a half-configured app fails at the exchange,
 * after consent has already been given.
 */
export function resolveJiraOAuthApp(): JiraOAuthApp | null {
	const file = readOdinConfig();
	const clientId =
		appValue(["ODIN_JIRA_CLIENT_ID"], file.jiraClientId) ||
		process.env.ODIN_JIRA_CLIENT_ID_BAKED;
	const clientSecret =
		appValue(["ODIN_JIRA_CLIENT_SECRET"], file.jiraClientSecret) ||
		process.env.ODIN_JIRA_CLIENT_SECRET_BAKED;
	const redirectUrl =
		appValue(["ODIN_JIRA_REDIRECT_URL"], file.jiraRedirectUrl) ||
		process.env.ODIN_JIRA_REDIRECT_URL_BAKED;
	if (!clientId || !clientSecret || !redirectUrl) return null;
	return { clientId, clientSecret, redirectUrl };
}

export interface SlackOAuthApp {
	clientId: string;
	clientSecret: string;
	/** Must match a Redirect URL registered on the Slack app, exactly. */
	redirectUrl: string;
}

/**
 * The Slack app compiled into this build (electron.vite.config.ts `define`).
 *
 * Spelled out statically on purpose: the bundler substitutes literal
 * `process.env.FOO` text and leaves a dynamic `process.env[name]` lookup
 * alone, so these can't go through `fromEnv`. Empty in a build that wasn't
 * given credentials, which is why the checks below test truthiness.
 */
function bakedSlackApp() {
	return {
		clientId: process.env.ODIN_SLACK_CLIENT_ID_BAKED,
		clientSecret: process.env.ODIN_SLACK_CLIENT_SECRET_BAKED,
		redirectUrl: process.env.ODIN_SLACK_REDIRECT_URL_BAKED,
	};
}

/**
 * The Slack OAuth app, if one is configured. All three parts are required -
 * a half-configured app would fail at the exchange, after the person already
 * approved the consent screen, which is the worst place to find out.
 */
export function resolveSlackOAuthApp(): SlackOAuthApp | null {
	const file = readOdinConfig();
	const baked = bakedSlackApp();
	// Baked values come last: a packaged app works out of the box, and anyone
	// pointing Odin at their own Slack app can still override it per machine.
	const clientId =
		appValue(["ODIN_SLACK_CLIENT_ID"], file.slackClientId) || baked.clientId;
	const clientSecret =
		appValue(["ODIN_SLACK_CLIENT_SECRET"], file.slackClientSecret) ||
		baked.clientSecret;
	const redirectUrl =
		appValue(["ODIN_SLACK_REDIRECT_URL"], file.slackRedirectUrl) ||
		baked.redirectUrl;
	if (!clientId || !clientSecret || !redirectUrl) return null;
	return { clientId, clientSecret, redirectUrl };
}

/** The cloud-only GitHub teams this Odin came with, or this machine's own. */
export function resolveCloudOnlyTeams(): string | null {
	return (
		appValue(["ODIN_CLOUD_ONLY_TEAMS"], readOdinConfig().cloudOnlyTeams) ||
		process.env.ODIN_CLOUD_ONLY_TEAMS_BAKED ||
		null
	);
}

/** The AWS access portal this Odin came with, or this machine's own; null asks for it. */
export function resolveAwsStartUrl(): string | null {
	return (
		appValue(["ODIN_AWS_START_URL"], readOdinConfig().awsStartUrl) ||
		process.env.ODIN_AWS_START_URL_BAKED ||
		null
	);
}

export interface NotionOAuthApp {
	clientId: string;
	clientSecret: string;
	redirectUrl: string;
}

/**
 * The Notion OAuth connection, if one is configured. All three parts are
 * required: a half-configured app fails at the exchange, after the person has
 * already picked pages on the consent screen.
 */
export function resolveNotionOAuthApp(): NotionOAuthApp | null {
	const file = readOdinConfig();
	const clientId =
		appValue(["ODIN_NOTION_CLIENT_ID"], file.notionClientId) ||
		process.env.ODIN_NOTION_CLIENT_ID_BAKED;
	const clientSecret =
		appValue(["ODIN_NOTION_CLIENT_SECRET"], file.notionClientSecret) ||
		process.env.ODIN_NOTION_CLIENT_SECRET_BAKED;
	const redirectUrl =
		appValue(["ODIN_NOTION_REDIRECT_URL"], file.notionRedirectUrl) ||
		process.env.ODIN_NOTION_REDIRECT_URL_BAKED;
	if (!clientId || !clientSecret || !redirectUrl) return null;
	return { clientId, clientSecret, redirectUrl };
}

export interface CalendarOAuthApp {
	clientId: string;
	clientSecret: string;
	redirectUrl: string;
}

/**
 * The Google Calendar OAuth app, if one is configured. All three parts are
 * required, like Notion's: a half-configured app fails at the exchange.
 */
export function resolveCalendarOAuthApp(): CalendarOAuthApp | null {
	const file = readOdinConfig();
	const clientId =
		appValue(["ODIN_CALENDAR_CLIENT_ID"], file.calendarClientId) ||
		process.env.ODIN_CALENDAR_CLIENT_ID_BAKED;
	const clientSecret =
		appValue(["ODIN_CALENDAR_CLIENT_SECRET"], file.calendarClientSecret) ||
		process.env.ODIN_CALENDAR_CLIENT_SECRET_BAKED;
	const redirectUrl =
		appValue(["ODIN_CALENDAR_REDIRECT_URL"], file.calendarRedirectUrl) ||
		process.env.ODIN_CALENDAR_REDIRECT_URL_BAKED;
	if (!clientId || !clientSecret || !redirectUrl) return null;
	return { clientId, clientSecret, redirectUrl };
}

export interface AirtableOAuthApp {
	clientId: string;
	clientSecret: string;
	redirectUrl: string;
}

/** The Airtable OAuth integration, if one is configured. All three parts are required. */
export function resolveAirtableOAuthApp(): AirtableOAuthApp | null {
	const file = readOdinConfig();
	const clientId =
		appValue(["ODIN_AIRTABLE_CLIENT_ID"], file.airtableClientId) ||
		process.env.ODIN_AIRTABLE_CLIENT_ID_BAKED;
	const clientSecret =
		appValue(["ODIN_AIRTABLE_CLIENT_SECRET"], file.airtableClientSecret) ||
		process.env.ODIN_AIRTABLE_CLIENT_SECRET_BAKED;
	const redirectUrl =
		appValue(["ODIN_AIRTABLE_REDIRECT_URL"], file.airtableRedirectUrl) ||
		process.env.ODIN_AIRTABLE_REDIRECT_URL_BAKED;
	if (!clientId || !clientSecret || !redirectUrl) return null;
	return { clientId, clientSecret, redirectUrl };
}

/**
 * GitHub OAuth app client id for the device flow. Not a secret - that flow has
 * no client secret at all, which is why it suits a desktop app.
 *
 * Same precedence as the Slack app: runtime env, then this machine's config,
 * then whatever the build was compiled with. The baked name is spelled out
 * statically so the bundler can substitute it.
 */
export function resolveGithubClientId(): string | null {
	// `||`, not `??`: an unbaked build substitutes "", and an empty client id
	// would otherwise read as configured and start a doomed device flow.
	return (
		readOdinConfig().githubClientId ||
		fromEnv("ODIN_GITHUB_CLIENT_ID") ||
		process.env.ODIN_GITHUB_CLIENT_ID_BAKED ||
		null
	);
}
