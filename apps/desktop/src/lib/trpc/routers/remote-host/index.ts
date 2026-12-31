import { execFile } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { readFile, rm, stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import {
	app,
	BrowserWindow,
	Notification,
	powerMonitor,
	safeStorage,
	shell,
} from "electron";
import { getNotifyScriptPath } from "main/lib/agent-setup/notify-hook";
import { ODIN_HOME_DIR } from "main/lib/app-environment";
import { cloudOnly } from "main/lib/cloud-only";
import { githubOwner, onGithubTokensChanged } from "main/lib/github-token";
import {
	type HostJiraPair,
	readJiraOAuthResult,
	startJiraOAuth,
} from "main/lib/jira-oauth";
import {
	type HostNotionPair,
	readNotionOAuthResult,
	startNotionOAuth,
} from "main/lib/notion-oauth";
import type { HostFeeds } from "main/lib/phone/host/feeds";
import {
	activePlanLimit,
	apiKeyFallbackOn,
	clearPlanLimit,
	planLimitedUntil,
} from "main/lib/remote-host/api-key-fallback";
import {
	awayInbox,
	claimScheduledRun,
	clearAwayTasks,
	type HostSchedule,
	pushAwayTasks,
	pushSchedules,
} from "main/lib/remote-host/away";
import { AwsHost } from "main/lib/remote-host/aws-host";
import {
	bringUpHost,
	canUseHosts,
	findReadyHost,
	launchHost,
	listAwsProfiles,
	listInstances,
	listLaunchTemplates,
	listTagChoices,
	profilesWithHosts,
	setUpHost,
	type UseHostStep,
	waitForHost,
} from "main/lib/remote-host/aws-instances";
import { isAwsProfileName } from "main/lib/remote-host/aws-on-host";
import {
	fallbackAwsProfile,
	runsCredentialProgram,
} from "main/lib/remote-host/aws-profile";
import {
	bringMirrorHome,
	bringSessionHome,
	checkoutPushed,
	endHostSession,
	findMirror,
	type HostWork,
	lastCwd,
	movedNote,
	otherHostNote,
	stayedNote,
	unpackWork,
	unreachableNote,
} from "main/lib/remote-host/bring-home";
import { newestRun } from "main/lib/remote-host/claude-login-output";
import {
	CLAUDE_SETUP_PARTS,
	claudeSyncStatus,
	requestClaudeSync,
	syncClaudeSetup,
} from "main/lib/remote-host/claude-sync";
import {
	claudeSignInPrompt,
	runClaudeLogin,
	submitClaudeCode,
} from "main/lib/remote-host/claude-token";
import { downloadTarget, hostPath } from "main/lib/remote-host/download";
import {
	pollHostGithubLogin,
	startHostGithubLogin,
} from "main/lib/remote-host/github-host-login";
import {
	hostGithubAccounts,
	hostGithubLogin,
	repoStaysLocal,
} from "main/lib/remote-host/github-on-host";
import type { Host } from "main/lib/remote-host/host-base";
import {
	asLastRun,
	autoCluster,
	clusterMember,
	hostByName,
	pickedHost,
} from "main/lib/remote-host/host-by-name";
import {
	hostHasConversation,
	withSharedHost,
} from "main/lib/remote-host/host-conversations";
import {
	hostFileSources,
	rememberHostFiles,
} from "main/lib/remote-host/host-files";
import {
	checkHostHealth,
	clusterServiceProblem,
	hostProbe,
} from "main/lib/remote-host/host-health";
import { hostFrom } from "main/lib/remote-host/host-kind";
import { hostLoad } from "main/lib/remote-host/host-load";
import {
	HOST_CONNECTORS,
	type HostConnector,
} from "main/lib/remote-host/host-service";
import {
	pushHostGithubPair,
	pushHostMcpSignIn,
	pushHostOwnPair,
	pushHostTokens,
	syncHostTeam,
} from "main/lib/remote-host/host-tokens";
import { markHostUp } from "main/lib/remote-host/host-up";
import { bringProblem } from "main/lib/remote-host/local-credentials";
import {
	mcpDisplayName,
	mcpLoginEntries,
	readMcpHostLoginResult,
	startMcpHostLogin,
} from "main/lib/remote-host/mcp-host-login";
import { localClaudeCredentials } from "main/lib/remote-host/mcp-sign-ins";
import {
	clearNightPlan,
	NIGHT_PANE_PLACEHOLDER,
	NIGHT_PROMPT_B64_PLACEHOLDER,
	NIGHT_TASK_PLACEHOLDER,
	type NightFallback,
	pushNightPlan,
	readNightStarted,
	SECRETS_DIR_PLACEHOLDER,
} from "main/lib/remote-host/night";
import {
	dropSnapshot,
	pushWork,
	SHARED_COPY_WARNING,
	sentNote,
} from "main/lib/remote-host/send-to-host";
import {
	type ClaudeLogin,
	HOST_NOTIFY_HOOK,
	hostFiles,
	hostNote,
	httpsCloneUrl,
	issueTicket,
	linuxUserName,
	mainCheckoutOf,
	originFromGitConfig,
	type RemoteSessionSpec,
	repoNameOf,
	runScript,
	secretsFile,
	sessionBranch,
} from "main/lib/remote-host/session";
import {
	AUTO_SYNC_WAIT_MS,
	makeAutoSync,
	setupFingerprint,
	waitAtMost,
} from "main/lib/remote-host/setup-autosync";
import {
	copyFileFromHost,
	copyFilesToHost,
	runOnHost,
} from "main/lib/remote-host/ssh";
import {
	inspectSshHost,
	installKeyByPassword,
	SshHost,
} from "main/lib/remote-host/ssh-host";
import { forgetHostKey, sshSettings } from "main/lib/remote-host/ssh-login";
import { awsClientConfig } from "main/lib/remote-host/ssm";
import {
	closeForwards,
	forwardPort,
	viewInWindow,
	viewOnMac,
} from "main/lib/remote-host/view-on-mac";
import {
	bringShellToHost,
	remoteFolderUri,
	setVsCodeHostSettings,
	vscodeHost,
} from "main/lib/remote-host/vscode-bridge";
import { resolveElectronBinary } from "main/lib/terminal-host/electron-binary";
import { readVoice, voiceText } from "main/lib/voice-profile";
import { AUTO_START_SOURCES, newAutoStartRows } from "shared/auto-start";
import { AWAY_DAYS } from "shared/away-tasks";
import {
	awsSignInNeeded,
	bestHost,
	hostNameProblem,
	hostPackagesProblem,
	hostPolicyArnProblem,
	prodOnly,
} from "shared/host-setup";
import {
	pickClusterHost,
	remoteFrozenReason,
	remoteLaunchBlocker,
} from "shared/launch-gate";
import { neverTurnedOn } from "shared/never-turned-on";
import { type OdinRule, ruleHooks } from "shared/odin-rules";
import { remoteShellCommand } from "shared/remote-shell-command";
import type { Client } from "ssh2";
import { z } from "zod";
import { publicProcedure, router } from "../..";
import {
	activeProfileId,
	listProfiles,
	type OdinConfig,
	readOdinConfig,
	readProfileConfig,
	resolveAwsStartUrl,
	resolveGithubClientId,
	updateOdinConfig,
} from "../odin-config";
import { scanRepos } from "../repos";
import { normalizeReaction, QUEUE_REACTION } from "../slack/reactions";
import {
	awsSsoLogin,
	isAwsSignInExpired,
	reopenAwsSignIn,
} from "../terminal/aws-sso";
import {
	addProfile,
	firstAwsSignIn,
	roleThat,
} from "../terminal/aws-sso-setup";
import { getProcessEnvWithShellEnv } from "../workspaces/utils/shell-env";

const run = promisify(execFile);

/** The host a session runs on, by its pane's host name (see hostByName). */
function hostNamed(name?: string | null) {
	const here = hostIn(readOdinConfig(), name);
	if (!name || (here && (here.name || here.instanceId) === name)) return here;
	// A session started under another profile: that profile's host, as the
	// user it ran as. Without this, switching profiles left it unmovable.
	const elsewhere = listProfiles()
		.filter((profile) => !profile.active)
		.map((profile) => hostIn(readProfileConfig(profile.id), name))
		.find((host) => host && (host.name || host.instanceId) === name);
	return elsewhere ?? here;
}

function hostIn(config: OdinConfig, name?: string | null) {
	const { remoteHost, pastRemoteHosts = [] } = config;
	return hostByName(
		remoteHost,
		[...clusterExtras(config), ...pastRemoteHosts],
		name,
	);
}

/** The cluster's other hosts, each with the main host's settings. */
function clusterExtras(config = readOdinConfig()): ConfigHost[] {
	const { remoteHost, clusterHosts = [] } = config;
	if (!remoteHost) return [];
	return clusterHosts
		.filter((extra) => extra.instanceId !== remoteHost.instanceId)
		.map((extra) => clusterMember(remoteHost, extra));
}

/** A remote session's launch spec: one file per conversation, rewritten each launch. */
function specFile(pane: string) {
	return join(
		ODIN_HOME_DIR,
		"remote-specs",
		`${pane.replace(/[^\w-]/g, "_")}.json`,
	);
}

/** The spec of a session's last launch on a host; null when it never ran on one. */
function lastSpec(
	pane: string,
): { instanceId?: unknown; user?: unknown } | null {
	try {
		return JSON.parse(readFileSync(specFile(pane), "utf8"));
	} catch {
		return null;
	}
}

/** Every host new sessions may start on: the main host first, then its cluster. */
function clusterHostsNow(): ConfigHost[] {
	const host = readOdinConfig().remoteHost;
	return host ? [host, ...clusterExtras()] : [];
}

/**
 * The cluster host a new session starts on (pickClusterHost), from each
 * host's latest reading or a probe of `waitMs` at most. `reason` is set only
 * when every host would make the launch wait.
 */
async function pickHost(waitMs: number, since = 0) {
	const hosts = clusterHostsNow();
	const readings = await Promise.all(
		hosts.map((host) => hostLoad(host, waitMs, since).catch(() => null)),
	);
	const picked = pickClusterHost(hosts, readings, Date.now());
	return picked && { ...picked, reading: readings[hosts.indexOf(picked.host)] };
}

/** Whether VS Code has the Remote-SSH extension. */
function hasRemoteSsh(): boolean {
	try {
		return readdirSync(join(homedir(), ".vscode", "extensions")).some((dir) =>
			/^ms-vscode-remote\.remote-ssh-\d/.test(dir),
		);
	} catch {
		return false;
	}
}

/** A pane's host name, for the procedures that act on one session. */
const paneHost = z.string().nullable().optional();

/**
 * This Odin user's Linux user on the host: the one already chosen, so a
 * changed GitHub login never strands a home full of repos; else a new one.
 */
function hostUser(): string {
	const config = readOdinConfig();
	if (config.remoteHost?.adminUser) return config.remoteHost.user;
	return linuxUserName(config.githubLogin || userInfo().username);
}

/**
 * Runs an SSM call to the host; on an expired AWS SSO session it signs in
 * again (the browser approval) and tries once more, as host sessions do.
 */
async function withAwsSignIn<T>(host: ConfigHost, call: () => Promise<T>) {
	try {
		return await call();
	} catch (err) {
		if (!isAwsSignInExpired(err)) throw err;
		// The sign-in is { link, done }: done settles when the approval went through.
		await awsSsoLogin(host.profile ?? null).done;
		return call();
	}
}

/** One host per Linux user on an instance, for what it last got of the Claude setup. */
const setupKey = (host: { instanceId: string; user: string }) =>
	`${host.instanceId}:${host.user}`;

/** The chosen parts of ~/.claude as they are now, fingerprinted (setup-autosync). */
const claudeSetupPrint = (
	parts: readonly (typeof CLAUDE_SETUP_PARTS)[number][],
) => setupFingerprint(parts, join(homedir(), ".claude"));

/** Records that `host` got the Claude setup as `print` fingerprints it. */
function recordSetupSent(
	host: { instanceId: string; user: string },
	print: string,
) {
	updateOdinConfig({
		claudeSetupSent: {
			...readOdinConfig().claudeSetupSent,
			[setupKey(host)]: print,
		},
	});
}

/**
 * Before a session starts or resumes on a host: the parts of ~/.claude chosen
 * in Settings go there again when they changed since its last copy, so a
 * skill made here a minute ago works there. Nothing chosen: nothing copied.
 */
const autoSyncClaudeSetup = (host: ConfigHost) => claudeSetupAutoSync(host);

const claudeSetupAutoSync = makeAutoSync<ConfigHost>({
	parts: () =>
		(readOdinConfig().remoteHost?.claudeSetup ?? []).filter(
			(part): part is (typeof CLAUDE_SETUP_PARTS)[number] =>
				(CLAUDE_SETUP_PARTS as readonly string[]).includes(part),
		),
	fingerprint: claudeSetupPrint,
	keyOf: setupKey,
	sent: (key) => readOdinConfig().claudeSetupSent?.[key],
	record: (key, print) =>
		updateOdinConfig({
			claudeSetupSent: { ...readOdinConfig().claudeSetupSent, [key]: print },
		}),
	copy: async (host, parts) => {
		const { dropped } = await syncClaudeSetup(host, parts);
		const main = readOdinConfig().remoteHost;
		if (main?.instanceId === host.instanceId && main.user === host.user)
			updateOdinConfig({
				remoteHost: {
					...main,
					claudeSetupSyncedAt: Date.now(),
					claudeSetupDropped: dropped,
				},
			});
	},
});

/**
 * Runs `fn` over one SSH connection to the host a session runs on, by its
 * pane's host name, signing in to AWS again first when that expired.
 */
export async function withSessionHost<T>(
	name: string,
	fn: (client: Client) => Promise<T>,
): Promise<T> {
	const host = hostNamed(name);
	if (!host) throw new Error("No remote host is set up.");
	return withAwsSignIn(host, () => withSharedHost(host, fn));
}

/** The Night Agent's last alert, closed when the next one replaces it. */
let nightNotification: Notification | null = null;
/** Past hosts whose nights this run of Odin already stopped. */
const nightCleared = new Set<string>();

/** The host in Odin's config, as a host (main/lib/remote-host/host-base). */
type ConfigHost = NonNullable<OdinConfig["remoteHost"]>;

/**
 * The rules from Automations, as the renderer last sent them (setRules). They
 * live in the renderer's store; every host session, the ones the host starts
 * by itself included, gets its rule hooks from here.
 */
let hostRules: OdinRule[] = [];

/**
 * A session's spec for the host: the repo from the local checkout's origin, the
 * prompt with laptop files swapped for their copies and the host note added.
 */
async function buildSessionSpec(
	host: ConfigHost,
	input: {
		pane: string;
		repoPath: string | null;
		claudeArgs: string;
		prompt: string | null;
		odinPane?: string | null;
		fresh?: boolean;
	},
): Promise<Host<RemoteSessionSpec>> {
	const { repoPath, ...rest } = input;
	// The repo is its origin. A session worktree that is gone still
	// names its repo: it lived at <repo>/.worktrees/<name>.
	const origin = repoPath
		? ((await originOf(repoPath)) ?? (await originOf(mainCheckoutOf(repoPath))))
		: null;
	const repoName = origin ? repoNameOf(origin) : null;
	const { prompt, files } = rest.prompt
		? hostFiles(rest.prompt, host.user, isSmallFile)
		: { prompt: null, files: [] };
	// The chat view shows the prompt's screenshots from their files here.
	await rememberHostFiles(host.user, files);
	const note = hostNote({
		user: host.user,
		name: host.name || host.instanceId,
		repoName,
		pane: rest.pane,
		known: repoName ? [] : await knownRepos(),
		voiceGuide: voiceText(await readVoice()),
	});
	return hostFrom({
		...host,
		...rest,
		rules: ruleHooks(hostRules, repoPath ?? ""),
		// A resume, /clear or compaction gets it from the SessionStart hook.
		startNote: note,
		// A resumed conversation already has the host note.
		prompt:
			prompt === null || /--resume\b/.test(rest.claudeArgs)
				? prompt
				: prompt + note,
		files: existsSync(getNotifyScriptPath())
			? [...files, { local: getNotifyScriptPath(), remote: HOST_NOTIFY_HOOK }]
			: files,
		repoName,
		cloneUrl: origin,
		// The repo owner's account when it may go to the host (github-on-host).
		// Its login only: the session's git and gh get the token itself from
		// the host service at each use, so it never goes stale.
		githubLogin: hostGithubLogin(readOdinConfig(), githubOwner(origin ?? "")),
	});
}

/** A task as the renderer plans it for the host (use-start-item's planOnHost). */
const plannedTask = z.object({
	key: z.string(),
	title: z.string(),
	sessionId: z.string().min(1),
	repoPath: z.string().nullable(),
	prompt: z.string(),
});

/** Each task as a ready session script for the host, and the files their prompts name. */
async function readyTasks(
	host: ConfigHost,
	planned: z.infer<typeof plannedTask>[],
) {
	const files: { local: string; remote: string }[] = [];
	const tasks = [];
	for (const task of planned) {
		const spec = await buildSessionSpec(host, {
			pane: task.sessionId,
			// Its card's pane is its session id: without it the session can't
			// name itself to Odin (ODIN_PANE_ID), so asking for a secret failed.
			odinPane: task.sessionId,
			repoPath: task.repoPath,
			claudeArgs: `--session-id ${task.sessionId}`,
			prompt: task.prompt,
		});
		files.push(...(spec.files ?? []));
		tasks.push({
			key: task.key,
			title: task.title,
			sessionId: task.sessionId,
			script: runScript(spec, SECRETS_DIR_PLACEHOLDER),
		});
	}
	return { tasks, files };
}

/**
 * A session like the tasks', no repo, its id and message left blank for the
 * host: the runner puts a fresh id in place of NIGHT_PANE_PLACEHOLDER and a
 * task's text in place of NIGHT_TASK_PLACEHOLDER in `prompt`, base64 where
 * NIGHT_PROMPT_B64_PLACEHOLDER stands in the script.
 */
async function sessionTemplate(
	host: ConfigHost,
	prompt: string,
	repoPath: string | null = null,
) {
	const spec = await buildSessionSpec(host, {
		pane: NIGHT_PANE_PLACEHOLDER,
		odinPane: NIGHT_PANE_PLACEHOLDER,
		repoPath,
		claudeArgs: `--session-id ${NIGHT_PANE_PLACEHOLDER}`,
		prompt,
	});
	const text = spec.prompt ?? prompt;
	return {
		script: runScript(spec, SECRETS_DIR_PLACEHOLDER).replaceAll(
			Buffer.from(text).toString("base64"),
			NIGHT_PROMPT_B64_PLACEHOLDER,
		),
		prompt: text,
		files: spec.files ?? [],
	};
}

/** What the host fetches its own board with (phone/host/feeds): this computer's settings. */
function hostFeeds(): HostFeeds {
	const config = readOdinConfig();
	return {
		slackReaction: normalizeReaction(config.slackReaction ?? QUEUE_REACTION),
		jiraSiteUrl: config.jiraSiteUrl ?? null,
		notionDatabaseId:
			process.env.SLACK_QUEUE_NOTION_DB_ID ??
			config.notionTaskDbId ??
			config.slackQueueDbId ??
			null,
	};
}

/** What a session on the host starts with, as KEY='value' lines. */
async function sessionSecrets(): Promise<string> {
	return secretsFile({
		...claudeSecrets(),
		// The key saved in Settings, else the one claude-auto falls back to
		// here, for the same switch on the host.
		ODIN_FALLBACK_API_KEY: apiKeyFallbackOn(
			readOdinConfig().remoteHost?.apiKeyFallback,
		)
			? (customApiKey() ??
				(await getProcessEnvWithShellEnv()).ANTHROPIC_API_KEY)
			: undefined,
		ODIN_PLAN_LIMITED_UNTIL: String(planLimitedUntil()),
	});
}

/** The config file of the repo at `path`: its own, or a worktree's main one. */
async function gitConfigFile(path: string): Promise<string> {
	const dotGit = join(path, ".git");
	if ((await stat(dotGit)).isDirectory()) return join(dotGit, "config");
	// A worktree: `.git` is "gitdir: <dir>", and that dir's commondir is the clone's.
	const gitDir = resolve(
		path,
		(await readFile(dotGit, "utf8")).replace(/^gitdir:\s*/, "").trim(),
	);
	const common = await readFile(join(gitDir, "commondir"), "utf8").catch(
		() => null,
	);
	return join(common ? resolve(gitDir, common.trim()) : gitDir, "config");
}

/**
 * A checkout's origin as an https clone URL, or null. Read from the repo's
 * config, not `git remote get-url`: listing every repo spawned one git per
 * repo, and each spawn held Odin's main process for up to a second. git
 * itself still answers when the config doesn't name origin (an include, a
 * url rewrite).
 */
const originOf = async (path: string): Promise<string | null> => {
	const config = await gitConfigFile(path)
		.then((file) => readFile(file, "utf8"))
		.catch(() => null);
	const url = config === null ? null : originFromGitConfig(config);
	if (url) return httpsCloneUrl(url);
	// No origin and nothing that could add one: a local-only repo.
	if (config !== null && !/\[include|insteadof/i.test(config)) return null;
	return run("git", ["-C", path, "remote", "get-url", "origin"])
		.then(({ stdout }) => httpsCloneUrl(stdout))
		.catch(() => null);
};

/**
 * Every repo Odin knows on this computer, by clone URL, so an agent on the
 * host can pick the one its task is about the way a local agent picks a
 * folder.
 */
async function knownRepos(): Promise<string[]> {
	const urls = await Promise.all((await scanRepos()).map(originOf));
	return [...new Set(urls.filter((url): url is string => Boolean(url)))].sort();
}

/** This computer's checkout of the repo cloned from `url`, if it has one. */
async function localCheckoutOf(url: string): Promise<string | null> {
	for (const repo of await scanRepos())
		if ((await originOf(repo)) === url) return repo;
	return null;
}

/** A file small enough to copy to the host with the prompt. */
function isSmallFile(path: string): boolean {
	try {
		const st = statSync(path);
		return st.isFile() && st.size < 50 * 1024 * 1024;
	} catch {
		return false;
	}
}

/** The connector a board source's tasks need on the host. */
const CONNECTOR_OF: Record<string, HostConnector> = {
	slack: "slack",
	reactions: "slack",
	notion: "notion",
	jira: "jira",
};

const launchInput = z.object({
	repoPath: z.string().nullable(),
	source: z.string().nullable(),
});

/** Where a new session runs (see launchTarget), and why not the host. */
async function launchPlace(
	input: z.infer<typeof launchInput>,
): Promise<{ host: string | null; why: string | null }> {
	const config = readOdinConfig();
	const host = config.remoteHost;
	if (!host?.on) return { host: null, why: null };
	const name = host.name || host.instanceId;
	const needs = input.source ? CONNECTOR_OF[input.source] : undefined;
	if (needs && !host.connectors?.includes(needs))
		return {
			host: null,
			why: `the ${needs} connector isn't on ${name} (Settings > Remote > Connectors on the host)`,
		};
	// A repo owned by a GitHub account kept off the host stays here.
	if (input.repoPath) {
		const origin =
			(await originOf(input.repoPath)) ??
			(await originOf(mainCheckoutOf(input.repoPath)));
		const owner = githubOwner(origin ?? "");
		if (repoStaysLocal(config, owner))
			return {
				host: null,
				why: `its repo belongs to ${owner}, a GitHub account kept off ${name} (Settings > Remote > GitHub accounts on the host)`,
			};
	}
	// With a cluster, the host with the most room; the queue's gate
	// (launchGate) holds the launch while every one of them is full.
	if (!clusterExtras().length) return { host: name, why: null };
	const picked = (await pickHost(3_000))?.host ?? host;
	return { host: picked.name || picked.instanceId, why: null };
}

/** Keeps these connectors' tokens on the host, and takes the others off it. */
async function setHostConnectors(input: HostConnector[]) {
	const host = readOdinConfig().remoteHost;
	if (!host) throw new Error("No remote host is set up.");
	// A connector off drops the host's own sign-in for it there too.
	const next = hostFrom({
		...host,
		connectors: input,
		jiraHostSignIn: input.includes("jira") && host.jiraHostSignIn,
		notionHostSignIn: input.includes("notion") && host.notionHostSignIn,
	});
	const kept = await withAwsSignIn(host, () => pushHostTokens(next, input));
	// The host as it is now: a Jira sign-in that landed meanwhile stays.
	const now = readOdinConfig().remoteHost ?? host;
	updateOdinConfig({
		remoteHost: {
			...now,
			connectors: input,
			jiraHostSignIn: input.includes("jira") && now.jiraHostSignIn,
			notionHostSignIn: input.includes("notion") && now.notionHostSignIn,
		},
	});
	return kept;
}

/** Turns the host on once Claude is approved; one that was never on gets every connector, as in Settings. */
async function turnOnHost(): Promise<void> {
	const profileId = activeProfileId();
	await ensureClaudeToken();
	// The approval can take minutes: a profile switched to meanwhile is not this one's.
	if (activeProfileId() !== profileId) return;
	const host = readOdinConfig().remoteHost;
	if (host && neverTurnedOn(host))
		await setHostConnectors([...HOST_CONNECTORS]);
	const now = readOdinConfig().remoteHost;
	if (activeProfileId() !== profileId || !now) return;
	updateOdinConfig({ remoteHost: { ...now, on: true } });
	usedWhileOff.clear();
	void refreshHostTokens();
}

/** One try per profile until Odin restarts: a sign-in you turned down isn't asked for on every task. */
const simpleTurnOns = new Map<string, Promise<void>>();

/**
 * A task started in Simple mode turns on a host Odin connected to by itself,
 * with every connector, as the switch in Settings does the first time.
 * Nothing goes to the host before Claude is approved, and a failure leaves
 * the switch off.
 */
async function turnOnForSimple(): Promise<void> {
	const profileId = activeProfileId();
	const tried = simpleTurnOns.get(profileId);
	if (tried) return tried.catch(() => {});
	const host = readOdinConfig().remoteHost;
	if (!host || !neverTurnedOn(host)) return;
	const turningOn = turnOnHost();
	simpleTurnOns.set(profileId, turningOn);
	return turningOn;
}

/** Where Odin looks for hosts until a region is picked, as Settings shows it. */
const DEFAULT_AWS_REGION = "us-east-1";
const awsTarget = z.object({
	profile: z.string().optional(),
	region: z.string().optional(),
});
const tagPairs = z.array(z.object({ key: z.string(), value: z.string() }));
/** What every host gets at setup, from Settings (shared/host-setup); empty clears. */
const hostSetup = {
	hostPolicyArn: z
		.string()
		.trim()
		.refine((arn) => !hostPolicyArnProblem(arn), {
			message:
				"Not an IAM policy ARN: arn:aws:iam::<account id>:policy/<name>.",
		})
		.optional(),
	hostPackages: z
		.string()
		.trim()
		.refine((text) => !hostPackagesProblem(text), {
			message:
				"Package names: letters, digits and . + - _ only, separated by spaces.",
		})
		.optional(),
};

/** The step a host under way is on - a New host's launch, or Use's steps. */
export type HostStep = "launching" | UseHostStep;
/** The one host under way (New host or Use), for Settings to show; null when none. */
export interface AwsHostStep {
	step: HostStep;
	/** The instance, once there is one: a New host has none while launching. */
	id: string | null;
	action: "new" | "use";
}
let hostStep: AwsHostStep | null = null;

/**
 * A saved sign-in (JSON, from `claude auth login`) goes to the host to sign in
 * with; an older `claude setup-token` token is used as it is until renewed.
 */
function claudeSecrets(): Record<string, string | undefined> {
	const saved = claudeToken();
	if (!saved?.startsWith("{"))
		return { CLAUDE_CODE_OAUTH_TOKEN: saved ?? undefined };
	const login = JSON.parse(saved) as ClaudeLogin;
	return {
		ODIN_CLAUDE_REFRESH_TOKEN: login.refreshToken,
		ODIN_CLAUDE_SCOPES: login.scopes,
		ODIN_CLAUDE_LOGIN_ID: login.id,
	};
}

function claudeToken(): string | null {
	const saved = readOdinConfig().claudeToken;
	if (!saved || !safeStorage.isEncryptionAvailable()) return null;
	try {
		return safeStorage.decryptString(Buffer.from(saved, "base64"));
	} catch {
		return null;
	}
}

/** The API key saved in Settings for the plan limit, or null. */
function customApiKey(): string | null {
	const saved = readOdinConfig().fallbackApiKey;
	if (!saved || !safeStorage.isEncryptionAvailable()) return null;
	try {
		return safeStorage.decryptString(Buffer.from(saved, "base64"));
	} catch {
		return null;
	}
}

/**
 * The sign-in sessions on the host run Claude with: `claude auth login`, run
 * by Odin, so turning the host on asks only for an approval in the browser.
 * It bills the user's own plan, and is kept encrypted with safeStorage.
 */
async function ensureClaudeToken(renew = false): Promise<void> {
	if (!renew && claudeToken()) return;
	// Several sessions started together ask for one approval, not one each.
	if (!renew && claudeSigningIn) return claudeSigningIn;
	const signingIn = signInClaude().finally(() => {
		if (claudeSigningIn === signingIn) claudeSigningIn = null;
	});
	claudeSigningIn = signingIn;
	return signingIn;
}
let claudeSigningIn: Promise<void> | null = null;

const signInClaude = newestRun(async (): Promise<void> => {
	if (!safeStorage.isEncryptionAvailable()) {
		throw new Error("This computer can't encrypt the Claude token.");
	}
	const login = await runClaudeLogin();
	updateOdinConfig({
		claudeToken: safeStorage
			.encryptString(JSON.stringify(login))
			.toString("base64"),
	});
});

/**
 * GitHub and Jira tokens expire (8 hours, 1 hour). A GitHub account signed
 * in on the host refreshes there on its own (github-host-login); the others,
 * and Jira, get this computer's token, which the host can't refresh - two
 * holders of one rotating refresh token would sign each other out. So while
 * this computer is awake, Odin sends fresh copies: every half hour, at start
 * (an updated Odin brings the host service up to date this way too), and
 * soon after a token here changes.
 */
async function refreshHostTokens(): Promise<void> {
	const on = readOdinConfig().remoteHost?.on;
	await Promise.all(
		clusterHostsNow()
			.filter((host) => on || usedWhileOff.has(host.instanceId))
			.map((host) =>
				pushHostTokens(
					host,
					on ? ((host.connectors ?? []) as HostConnector[]) : [],
				).catch((error) =>
					console.warn(`[remote-host] token refresh on ${host.name}:`, error),
				),
			),
	);
}

/**
 * The hosts sessions run on while the switch is off (Remote picked for one
 * session), each with the send of its sign-ins. A host nobody used gets none.
 */
const usedWhileOff = new Map<string, Promise<void>>();

/**
 * Before a session runs on a host with the switch off: the sign-ins turning
 * it on would have sent (Claude, GitHub), without the connectors' tokens. A
 * new session waits for them, since it clones its repo with them; one that
 * reconnects has what it needs, so they follow behind it.
 */
async function sendSignInsWhileOff(
	host: ConfigHost,
	isNew: boolean,
): Promise<void> {
	if (
		readOdinConfig().remoteHost?.on ||
		!clusterHostsNow().some((each) => each.instanceId === host.instanceId)
	)
		return;
	if (isNew) await ensureClaudeToken();
	let sending = usedWhileOff.get(host.instanceId);
	if (!sending) {
		const send = () => pushHostTokens(host, []);
		sending = (isNew ? withAwsSignIn(host, send) : send()).then(
			() => {},
			(error) => {
				usedWhileOff.delete(host.instanceId);
				console.warn(`[remote-host] sign-ins for ${host.name}:`, error);
			},
		);
		usedWhileOff.set(host.instanceId, sending);
	}
	if (isNew) await sending;
}

type ClusterEntry = NonNullable<
	ReturnType<typeof readOdinConfig>["clusterHosts"]
>[number];

/**
 * Adds a host to the main host's cluster: new sessions may start there
 * too. It gets the main host's tokens and Claude setup straight away.
 */
async function addClusterMember(extra: ClusterEntry): Promise<void> {
	const { remoteHost, clusterHosts = [] } = readOdinConfig();
	if (!remoteHost || extra.instanceId === remoteHost.instanceId) return;
	updateOdinConfig({
		clusterHosts: [
			...clusterHosts.filter((each) => each.instanceId !== extra.instanceId),
			extra,
		],
	});
	const member = clusterExtras().find(
		(each) => each.instanceId === extra.instanceId,
	);
	// Off: it gets them when a session first starts there.
	if (!member || !remoteHost.on) return;
	await pushHostTokens(
		member,
		(member.connectors ?? []) as HostConnector[],
	).catch((error) => console.warn("[remote-host] cluster tokens:", error));
	// Logs its own failure; recorded, so its first session doesn't copy again.
	void autoSyncClaudeSetup(member);
}

/**
 * Takes a host out of the cluster: no new sessions start there. Its
 * sessions keep running and still find it (pastRemoteHosts).
 */
async function removeClusterMember(instanceId: string): Promise<void> {
	const leaving = clusterExtras().find(
		(extra) => extra.instanceId === instanceId,
	);
	const { clusterHosts = [], pastRemoteHosts = [] } = readOdinConfig();
	updateOdinConfig({
		clusterHosts: clusterHosts.filter(
			(extra) => extra.instanceId !== instanceId,
		),
		...(leaving
			? {
					pastRemoteHosts: [
						leaving,
						...pastRemoteHosts.filter((host) => host.instanceId !== instanceId),
					].slice(0, 5),
				}
			: {}),
	});
	// No connector tokens stay behind on it.
	if (leaving?.connectors?.length)
		await pushHostTokens(leaving, []).catch(() => {});
}

/** Agent to agent's teammates on every host I use, now (main/lib/agent-talk/peers). */
export async function syncHostTeams(): Promise<void> {
	if (!readOdinConfig().remoteHost?.on) return;
	await Promise.all(
		clusterHostsNow().map(async (host) => {
			const client = await host.connect();
			try {
				await syncHostTeam(host, client);
			} finally {
				client.end();
			}
		}),
	);
}

/** The host new sessions run on. `restored`: picked before, so its connectors and setup are as they were. */
function makeMainHost(input: {
	profile?: string;
	region?: string;
	on: boolean;
	instanceId: string;
	name: string;
	user: string;
	reposRoot: string;
}): { restored: boolean } {
	const { remoteHost: previous, pastRemoteHosts = [] } = readOdinConfig();
	const kept = pastRemoteHosts.filter(
		(host) =>
			host.instanceId !== input.instanceId &&
			host.instanceId !== previous?.instanceId,
	);
	// `user` from the picker is the instance's login; sessions run as this user's own.
	// A host picked before gets back the settings it had there.
	const { host, restored } = pickedHost(
		{ ...input, user: hostUser(), adminUser: input.user },
		[previous, ...pastRemoteHosts],
	);
	// A machine over SSH stays one of the hosts; another instance is left behind.
	const sshStays =
		previous instanceof SshHost && previous.instanceId !== input.instanceId
			? [sshEntry(previous)]
			: [];
	const { clusterHosts = [] } = readOdinConfig();
	updateOdinConfig({
		remoteHost: host,
		// The new main host is no longer one of its own cluster.
		clusterHosts: [
			...clusterHosts.filter((extra) => extra.instanceId !== input.instanceId),
			...sshStays,
		],
		// The host left behind keeps its sessions, so they can still find it.
		pastRemoteHosts:
			previous && previous.instanceId !== input.instanceId && !sshStays.length
				? [previous, ...kept].slice(0, 5)
				: kept,
	});
	if (input.on) void refreshHostTokens();
	// The new host's cluster: its other Odin = host instances.
	void syncAutoCluster();
	return { restored };
}

/** What Connect AWS is on; the host's own steps are in hostStep. */
export type AwsConnectStep =
	| "approve-aws"
	| "finding"
	| "host"
	| "approve-claude";
let awsConnect: { step: AwsConnectStep | null; error: string | null } = {
	step: null,
	error: null,
};

/** "" is the profile AWS falls back to, so that one's name decides. */
const profilesToTry = (known: string[]): string[] =>
	prodOnly(
		["", ...known].filter((name) => !runsCredentialProgram(name)),
		(name) =>
			name || process.env.AWS_PROFILE || fallbackAwsProfile(known) || "",
	);

/** The profile to run hosts with: from a first sign-in, or one that is here. */
async function awsProfileForHosts(
	startUrl: string | null,
	region: string,
): Promise<string> {
	const picked = readOdinConfig().awsInstances?.profile;
	const known = listAwsProfiles();
	const profiles = picked ? [picked] : profilesToTry(known);
	const [usable] = await profilesWithHosts(profiles, region);
	if (usable !== undefined) return usable;

	awsConnect.step = "approve-aws";
	if (startUrl) {
		const signIn = await firstAwsSignIn(startUrl, (url) => {
			shell.openExternal(url).catch(() => {});
		});
		awsConnect.step = "finding";
		const found = await roleThat(signIn, (credentials) =>
			canUseHosts({ region, credentials }),
		);
		if (found.role) return addProfile(signIn.sso, found.role);
		throw new Error(
			`You are signed in to AWS, but none of your ${signIn.roles.length} roles can run sessions on a production Odin computer in ${region}. Ask whoever manages AWS for access.${found.problem ? ` AWS said: ${found.problem}` : ""}`,
		);
	}
	if (!known.length)
		throw new Error("Paste your company's AWS access portal address first.");
	if (!profiles.length)
		throw new Error(
			"The AWS profiles on this computer are for tests or development. To use one, pick it in Settings > Remote.",
		);
	await awsSsoLogin(profiles.find(Boolean) ?? null).done;
	awsConnect.step = "finding";
	const [signedIn] = await profilesWithHosts(profiles, region);
	if (signedIn === undefined)
		throw new Error(
			`You are signed in to AWS, but no profile here can run sessions on an Odin computer in ${region}. Ask whoever manages AWS for access.`,
		);
	return signedIn;
}

/**
 * Connect, in one click: signs in to AWS, finds the role that can run
 * sessions on a host, sets that host up, signs Claude in for it and turns it
 * on. Runs here, so it goes on when its screen is left.
 */
async function connectAws(startUrl: string | null): Promise<void> {
	if (awsConnect.step || hostStep)
		throw new Error("A computer is already on its way.");
	const { remoteHost: found } = readOdinConfig();
	awsConnect = { step: "finding", error: null };
	const odinProfile = activeProfileId();
	try {
		// Odin may have set one up by itself already (autoConnectHost).
		if (found) {
			awsConnect.step = "approve-claude";
			return await turnOnHost();
		}
		const settings = readOdinConfig().awsInstances;
		const region = settings?.region ?? DEFAULT_AWS_REGION;
		const profile = await awsProfileForHosts(startUrl, region);
		const target = { ...(profile && { profile }), region };
		const { instances } = await listInstances(target, []);
		const instance = bestHost(prodOnly(instances, ({ name }) => name));
		if (!instance)
			throw new Error(
				`No production Odin computer in ${region}. To use another one, pick it in Settings > Remote.`,
			);
		if (hostStep) throw new Error("A computer is already on its way.");
		awsConnect.step = "host";
		hostStep = { step: "checking", id: instance.id, action: "use" };
		const { tools } = await bringUpHost(
			target,
			instance.id,
			hostUser(),
			{
				hostPolicyArn: settings?.hostPolicyArn,
				hostPackages: settings?.hostPackages,
			},
			{
				onStep: (step) => {
					hostStep = { step, id: instance.id, action: "use" };
				},
			},
		).finally(() => {
			hostStep = null;
		});
		if (!tools.claude)
			throw new Error(`Setup could not install Claude on ${instance.name}.`);
		awsConnect.step = "approve-claude";
		await ensureClaudeToken();
		// This takes minutes: a profile switched to meanwhile is not this one's.
		if (activeProfileId() !== odinProfile) return;
		const { restored } = makeMainHost({
			...target,
			on: true,
			instanceId: instance.id,
			name: instance.name,
			user: "ubuntu",
			reposRoot: "~/repos",
		});
		const host = readOdinConfig().remoteHost;
		updateOdinConfig({
			awsInstances: { ...settings, ...target },
			...(host &&
				!restored && {
					remoteHost: {
						...host,
						connectors: [...HOST_CONNECTORS],
						claudeSetup: [...CLAUDE_SETUP_PARTS],
					},
				}),
		});
		void refreshHostTokens();
	} catch (error) {
		awsConnect.error = error instanceof Error ? error.message : String(error);
		throw error;
	} finally {
		awsConnect.step = null;
	}
}

/**
 * With no host yet, connects to one by itself when an AWS profile here can
 * already use it, with the switch off: new sessions stay on this computer
 * until Remote is picked for one, or the switch is turned on. Only your Linux
 * user is made on the host; no sign-in goes there before a session does.
 * Needs GitHub connected, which names that user. Never asks to sign in.
 */
async function autoConnectHost(): Promise<void> {
	const { githubLogin, awsInstances: picked } = readOdinConfig();
	const known = listAwsProfiles();
	if (!githubLogin || !known.length || hostStep || awsConnect.step) return;
	const profileId = activeProfileId();
	const user = hostUser();
	const profiles = picked?.profile ? [picked.profile] : profilesToTry(known);
	const found = await findReadyHost(
		profiles.filter((profile) => !runsCredentialProgram(profile)),
		picked?.region ?? DEFAULT_AWS_REGION,
	);
	// The search takes seconds: Connect may have been pressed meanwhile.
	if (!found || hostStep) return;
	const { target, instance } = found;
	hostStep = { step: "setting-up", id: instance.id, action: "use" };
	try {
		const tools = await setUpHost(
			hostFrom({ ...target, instanceId: instance.id, user }),
			picked?.hostPackages,
		);
		if (!tools.claude)
			throw new Error(`setup could not install Claude on ${instance.name}`);
		// Setup takes minutes: a profile switched to meanwhile is not this one's.
		if (activeProfileId() !== profileId || readOdinConfig().remoteHost) return;
		updateOdinConfig({
			awsInstances: { ...readOdinConfig().awsInstances, ...target },
			remoteHost: {
				...target,
				on: false,
				instanceId: instance.id,
				name: instance.name,
				user,
				adminUser: "ubuntu",
				reposRoot: "~/repos",
				// Copied when a session first starts there (autoSyncClaudeSetup).
				claudeSetup: [...CLAUDE_SETUP_PARTS],
			},
		});
	} finally {
		hostStep = null;
	}
}

/**
 * Looks at a machine over SSH through `host`'s login (its admin one when it
 * has one) and sets it up: who sessions run as and what gets installed depend
 * on sudo there (sshHostPlan). Ends with a login as that user, so a machine
 * that would refuse sessions is refused here.
 */
async function setUpSshHost(host: Host) {
	const login = hostFrom({ ...host.asAdmin(), adminUser: undefined });
	const plan = await inspectSshHost(
		login,
		host.adminUser ? host.user : hostUser(),
	);
	if (hostStep) hostStep = { ...hostStep, step: "setting-up" };
	const ready = hostFrom({
		...login,
		user: plan.user,
		adminUser: plan.adminUser,
	});
	const tools = await setUpHost(
		ready,
		readOdinConfig().awsInstances?.hostPackages,
	);
	(await ready.connect()).end();
	return { plan, tools };
}

/** A machine over SSH as the cluster keeps it. */
const sshEntry = (host: ConfigHost): ClusterEntry => ({
	instanceId: host.instanceId,
	name: host.name,
	address: host.address,
	port: host.port,
	user: host.user,
	adminUser: host.adminUser,
	reposRoot: host.reposRoot,
});

let clusterSyncing: Promise<void> | null = null;
/**
 * Every other instance Odin lists for the main host's account and region
 * (tagged Odin = host) joins its cluster, set up as Use sets up a host
 * (autoCluster); a member leaves once it is terminated or no longer
 * listed. With no main host yet, it looks for one first (autoConnectHost).
 * Runs at start, every 30 minutes and when a host is picked. One run at a time; a failed AWS call waits for the next run,
 * with no sign-in prompt.
 */
function syncAutoCluster(): Promise<void> {
	if (clusterSyncing) return clusterSyncing;
	clusterSyncing = (async () => {
		if (!readOdinConfig().remoteHost) await autoConnectHost();
		const host = readOdinConfig().remoteHost;
		// Only an AWS host has a cluster kept by tag; machines over SSH are added in Settings.
		if (!(host instanceof AwsHost)) return;
		const target = {
			...(host.profile ? { profile: host.profile } : {}),
			...(host.region ? { region: host.region } : {}),
		};
		const { instances } = await listInstances(target, []);
		const { join, leave } = autoCluster(
			host.instanceId,
			instances,
			readOdinConfig().clusterHosts ?? [],
		);
		for (const id of leave) await removeClusterMember(id);
		// Beside a test host you picked yourself, others for tests are welcome.
		const isTestHost = !prodOnly([host.name ?? ""], (name) => name).length;
		const joining = isTestHost ? join : prodOnly(join, ({ name }) => name);
		for (const instance of joining) {
			const tools = await setUpHost(
				hostFrom({ ...target, instanceId: instance.id, user: hostUser() }),
				readOdinConfig().awsInstances?.hostPackages,
			);
			if (!tools.claude) {
				console.warn(
					`[remote-host] cluster: setup could not install Claude on ${instance.name}`,
				);
				continue;
			}
			await addClusterMember({
				instanceId: instance.id,
				name: instance.name,
				...target,
				...(host.adminUser ? { adminUser: host.adminUser } : {}),
			});
		}
	})()
		.catch((error) => console.warn("[remote-host] cluster by tag:", error))
		.finally(() => {
			clusterSyncing = null;
		});
	return clusterSyncing;
}

setInterval(() => {
	void refreshHostTokens();
	void syncAutoCluster();
}, 30 * 60_000).unref();
setTimeout(() => {
	void refreshHostTokens();
	void syncAutoCluster();
}, 20_000).unref();
// The phone's list on the hosts follows the board here: a session marked Done
// or started on this computer is there within a minute.
setInterval(() => {
	if (!readOdinConfig().remoteHost?.on) return;
	void import("main/lib/remote-host/phone-host-sync")
		.then(({ syncPhoneBoards }) => syncPhoneBoards(clusterHostsNow()))
		.catch((error) => console.warn("[phone-host] board:", error));
}, 60_000).unref();
// The half-hourly timer doesn't run while this computer sleeps: send fresh
// copies the moment it wakes or unlocks, not up to half an hour later.
void app.whenReady().then(() => {
	powerMonitor.on("resume", () => void refreshHostTokens());
	powerMonitor.on("unlock-screen", () => void refreshHostTokens());
});
let tokenChangePush: ReturnType<typeof setTimeout> | null = null;
onGithubTokensChanged(() => {
	// Several accounts refreshing together go as one write.
	if (tokenChangePush) clearTimeout(tokenChangePush);
	tokenChangePush = setTimeout(() => void refreshHostTokens(), 5_000);
	tokenChangePush.unref();
});

/**
 * Sessions on an EC2 instance the user created: pick it by tags, and the
 * board's sessions run there in tmux, on the user's own Claude plan.
 */
/** What a sign-in of the host's own is for: Jira, Notion, or `mcp:<key>` for a Claude Code connector. */
const OWN_SIGN_IN = z.union([
	z.enum(["jira", "notion"]),
	z.string().regex(/^mcp:.+/),
]);

export const createRemoteHostRouter = () =>
	router({
		/** The profile, region and tags you picked, and what every host gets at setup, kept in odin.json. */
		awsSettings: publicProcedure.query(
			() => readOdinConfig().awsInstances ?? {},
		),
		setAwsSettings: publicProcedure
			.input(awsTarget.extend({ tags: tagPairs, ...hostSetup }))
			.mutation(({ input }) => {
				updateOdinConfig({ awsInstances: input });
			}),
		awsProfiles: publicProcedure.query(() => listAwsProfiles()),
		/** The profiles that can use the region's hosts, "" for AWS's default; see profilesWithHosts. */
		awsHostProfiles: publicProcedure
			.input(awsTarget.pick({ region: true }))
			.query(({ input }) =>
				profilesWithHosts(["", ...listAwsProfiles()], input.region),
			),
		/** The profile Odin signs in with when none is picked and the AWS config has no [default]; null when AWS's own default works. */
		awsFallbackProfile: publicProcedure.query(
			() => fallbackAwsProfile() ?? null,
		),
		/** Until when claude-auto keeps this computer on the API key, epoch seconds; 0 when it doesn't. */
		planLimitedUntil: publicProcedure.query(() => planLimitedUntil()),
		/** claude-auto's plan-limit note while it keeps sessions here on the API key; null when it doesn't. */
		planLimit: publicProcedure.query(() => activePlanLimit()),
		/** `claude-auto --use-plan`: the next launch here runs on the plan again. */
		usePlan: publicProcedure.mutation(() => clearPlanLimit()),
		/** The host's AWS profile is signed in, so a pane blocked on the sign-in can go on. */
		awsSignedIn: publicProcedure.query(async () => {
			const host = readOdinConfig().remoteHost;
			if (!host) return false;
			// A machine over SSH needs no AWS sign-in.
			if (!(host instanceof AwsHost)) return true;
			return awsClientConfig(host)
				.credentials()
				.then(
					() => true,
					() => false,
				);
		}),
		/** The approval page for the host's AWS sign-in, for a pane blocked on it whose tab never came up. */
		openAwsSignIn: publicProcedure.mutation(() =>
			reopenAwsSignIn(readOdinConfig().remoteHost?.profile || null),
		),
		awsTags: publicProcedure
			.input(awsTarget)
			.query(({ input }) => listTagChoices(input)),
		/** Every instance in the profile and region, the tags narrowing; see listInstances. */
		awsInstances: publicProcedure
			.input(awsTarget.extend({ tags: tagPairs }))
			.query(({ input }) => listInstances(input, input.tags)),
		/**
		 * Use on an instance in the list: given SSM access if SSM does not see
		 * it, started if stopped, waited for, then set up (what sessions need -
		 * Claude, gh, tmux, git, this user's Linux user - and the packages from
		 * Settings, each only when missing). Reports what it found, for Settings
		 * to pick the host with. One host at a time; awsHostStep says how far.
		 */
		awsUseHost: publicProcedure
			.input(awsTarget.extend({ id: z.string().min(1) }))
			.mutation(async ({ input }) => {
				if (hostStep) throw new Error("A host is already on its way.");
				hostStep = { step: "checking", id: input.id, action: "use" };
				try {
					const settings = readOdinConfig().awsInstances;
					return await bringUpHost(
						input,
						input.id,
						hostUser(),
						{
							hostPolicyArn: settings?.hostPolicyArn,
							hostPackages: settings?.hostPackages,
						},
						{
							onStep: (step) => {
								hostStep = { step, id: input.id, action: "use" };
							},
						},
					);
				} finally {
					hostStep = null;
				}
			}),
		/** The launch templates New host can use: the account's ones tagged Odin = host. */
		awsLaunchTemplates: publicProcedure
			.input(awsTarget)
			.query(({ input }) => listLaunchTemplates(input)),
		/**
		 * A new host from a launch template: launched with the name and the
		 * picker's tags, waited for until SSM sees it, then set up as awsUseHost
		 * does. One host at a time; awsHostStep says how far it is.
		 */
		awsNewHost: publicProcedure
			.input(
				awsTarget.extend({
					templateId: z.string().min(1),
					name: z
						.string()
						.trim()
						.refine((name) => !hostNameProblem(name), {
							message:
								"A host name: 1 to 64 characters, no control characters.",
						}),
					tags: tagPairs,
				}),
			)
			.mutation(async ({ input }) => {
				if (hostStep) throw new Error("A host is already on its way.");
				hostStep = { step: "launching", id: null, action: "new" };
				try {
					const id = await launchHost(
						input,
						input.templateId,
						input.name,
						input.tags,
					);
					hostStep = { step: "waiting", id, action: "new" };
					await waitForHost(input, id);
					hostStep = { step: "setting-up", id, action: "new" };
					const tools = await setUpHost(
						hostFrom({ ...input, instanceId: id, user: hostUser() }),
						readOdinConfig().awsInstances?.hostPackages,
					);
					return { id, tools };
				} finally {
					hostStep = null;
				}
			}),
		/** The host under way - New host or Use - and its step; null when none. */
		awsHostStep: publicProcedure.query(() => hostStep),
		/**
		 * Sets this user up on the current host: their Linux user, their
		 * service and their tools (setUpHost) - the connection check's Set up.
		 * On AWS it needs ssm:SendCommand on the host. A machine over SSH is
		 * looked at again: its login may have got sudo, or lost it.
		 */
		setUpUser: publicProcedure
			.input(
				z
					.string()
					.trim()
					.regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/, "Not a Linux user name."),
			)
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host) throw new Error("No remote host is set up.");
				if (host instanceof SshHost) {
					const { plan, tools } = await setUpSshHost(host);
					const { remoteHost } = readOdinConfig();
					if (remoteHost?.instanceId === host.instanceId)
						updateOdinConfig({
							remoteHost: {
								...remoteHost,
								user: plan.user,
								adminUser: plan.adminUser,
							},
						});
					return { user: plan.user, tools };
				}
				const tools = await withAwsSignIn(host, () =>
					setUpHost(
						hostFrom({ ...host, user: input }),
						readOdinConfig().awsInstances?.hostPackages,
					),
				).catch((error: unknown) => {
					const message =
						error instanceof Error ? error.message : String(error);
					throw new Error(
						/AccessDenied|not authorized/i.test(message)
							? "Your AWS role needs the permissions in docs/remote-host.md (Who can use a host); ask an administrator to add them."
							: message,
					);
				});
				return { user: input, tools };
			}),

		/**
		 * Whether new sessions can start on the host: each step they need,
		 * done or missing, with the fix for a missing one (checkHostHealth).
		 * Logs in to the host, so it takes seconds; null with no host.
		 */
		health: publicProcedure.query(async () => {
			const host = readOdinConfig().remoteHost;
			if (!host) return null;
			const [health, others] = await Promise.all([
				checkHostHealth(host, Boolean(claudeToken()), hostProbe(host)),
				Promise.all(
					clusterExtras().map(async (extra) => ({
						name: extra.name,
						help: extra.adminHelp,
						problem: await clusterServiceProblem(extra),
					})),
				),
			]);
			const stale = others.filter((other) => other.problem);
			const service = health.checks.find((check) => check.id === "service");
			if (service && others.length > 0)
				if (stale.length === 0)
					service.detail += " Up to date on the other cluster hosts too.";
				else {
					if (service.state === "ok") service.state = "warn";
					service.fix ??= "setup";
					service.detail += ` Out of date on ${stale.map((other) => `${other.name} (${other.problem}): ${other.help}`).join(" ")}`;
				}
			return health;
		}),
		/** Connect, in one click (connectAws); the address only when Odin has none. */
		awsConnect: publicProcedure
			.input(
				z
					.object({
						startUrl: z
							.string()
							.trim()
							.regex(/^https:\/\/[^\s/]+\S*$/, {
								message: "The address starts with https://",
							}),
					})
					.nullable(),
			)
			.mutation(({ input }) =>
				connectAws(input?.startUrl ?? resolveAwsStartUrl()),
			),
		/** Whether this person's sessions may run on this computer (main/lib/cloud-only.ts). */
		cloudOnly: publicProcedure.query(() => cloudOnly()),
		awsConnectState: publicProcedure.query(() => {
			return {
				...awsConnect,
				host: hostStep?.step ?? null,
				startUrl: resolveAwsStartUrl(),
				needsGithub: !readOdinConfig().githubLogin,
				/** AWS was never used on this computer. */
				isFirst: !listAwsProfiles().length && !process.env.AWS_ACCESS_KEY_ID,
			};
		}),
		/**
		 * Sign in to AWS: the SSO sign-in, done once approved in the browser.
		 * The connection check signs in the host's profile; the host picker,
		 * before there is a host, the profile picked there.
		 */
		signInAws: publicProcedure
			.input(z.object({ profile: z.string().optional() }).optional())
			.mutation(async ({ input }) => {
				const profile = input
					? input.profile
					: readOdinConfig().remoteHost?.profile;
				await awsSsoLogin(profile || null).done;
			}),
		/**
		 * The connection check's Reboot, or the board's for the host its
		 * sessions run on (by name): a host out of memory refuses logins until
		 * it restarts. A minute later its panes all try again (markHostUp),
		 * stopped ones included, instead of each waiting out its own timer.
		 */
		/** Whether you may reboot the host (your AWS role, or sudo there): the board offers Reboot only then. */
		canRebootHost: publicProcedure
			.input(z.object({ host: z.string().optional() }).optional())
			.query(async ({ input }) => {
				const host = hostNamed(input?.host);
				return host ? host.mayReboot() : false;
			}),
		rebootHost: publicProcedure
			.input(z.object({ host: z.string().optional() }).optional())
			.mutation(async ({ input }) => {
				const host = hostNamed(input?.host);
				if (!host) throw new Error("No remote host is set up.");
				await withAwsSignIn(host, () => host.reboot());
				setTimeout(() => void markHostUp(host.instanceId), 60_000);
			}),
		/** The host sessions start on; `on: false` keeps them on this computer. */
		get: publicProcedure.query(() => {
			// The host and the profile from one read: a launch stamps the session
			// with this profile, so the two can't come from either side of a switch.
			const profileId = activeProfileId();
			const host = readProfileConfig(profileId).remoteHost;
			return {
				profileId,
				// Its data: the renderer gets the fields, never the kind's methods.
				host: host ? { ...host } : null,
				/** The cluster's other hosts, by instance id and name. */
				cluster: clusterExtras().map(({ instanceId, name }) => ({
					instanceId,
					name,
				})),
				/** The machines over SSH among the hosts, each with what Settings edits. */
				sshHosts: clusterHostsNow()
					.filter((each) => each instanceof SshHost)
					.map(({ instanceId, name, user, reposRoot, hasRoot }) => ({
						instanceId,
						name,
						user,
						reposRoot,
						hasRoot,
					})),
				/** The Linux user this computer's sessions run as on a host. */
				hostUser: host instanceof SshHost ? host.user : hostUser(),
				hasClaudeToken: Boolean(claudeToken()),
				/** Whether sessions there move to the API key at the plan limit. */
				apiKeyFallback: apiKeyFallbackOn(
					readOdinConfig().remoteHost?.apiKeyFallback,
				),
				/** The last 4 characters of the key saved in Settings; null: ANTHROPIC_API_KEY. */
				customApiKeyEnd: customApiKey()?.slice(-4) ?? null,
				/** The connected GitHub accounts and which may go to the host. */
				githubAccounts: hostGithubAccounts(readOdinConfig()),
				/** The Claude setup copy under way, if any, and why the last one failed. */
				claudeSetupSync: claudeSyncStatus(),
			};
		}),
		/**
		 * Whether a launch to the host should wait: `reason` from a remote
		 * pane's latest memory and load reading, else from one probe, and `at`,
		 * when that reading was taken. No host, or no reading to be had, lets
		 * the launch through.
		 */
		launchGate: publicProcedure
			.input(
				z
					.object({
						host: paneHost,
						/** The last start on the host: an older reading doesn't count. */
						since: z.number().optional(),
					})
					.optional(),
			)
			.query(async ({ input }) => {
				// A new session (no host yet) on a cluster: the host it would
				// start on, waiting only while every host is full.
				const picked =
					!input?.host && clusterExtras().length
						? await pickHost(15_000, input?.since)
						: null;
				const host = picked?.host ?? hostNamed(input?.host);
				const reading = picked
					? picked.reading
					: host
						? await hostLoad(host, undefined, input?.since)
						: null;
				return {
					reason: picked
						? picked.reason
						: host
							? remoteLaunchBlocker(
									reading,
									host.name || host.instanceId,
									Date.now(),
								)
							: null,
					/** Set while the host is too short of memory to run its sessions. */
					frozen: host
						? remoteFrozenReason(
								reading,
								host.name || host.instanceId,
								Date.now(),
							)
						: null,
					/** The host's free memory in GB, for the header's host pill. */
					freeGb: reading
						? Math.round(reading.memAvailableMb / 102.4) / 10
						: null,
					/** The host's free disk in GB, for the same pill. */
					diskFreeGb:
						reading?.diskFreeGb != null ? Math.floor(reading.diskFreeGb) : null,
					at: reading?.at ?? null,
				};
			}),
		/** Picks the host. Turning it on gets a Claude token first if none is saved. */
		set: publicProcedure
			.input(
				awsTarget.extend({
					on: z.boolean(),
					instanceId: z.string().min(1),
					name: z.string(),
					user: z.string(),
					reposRoot: z.string().min(1),
				}),
			)
			.mutation(async ({ input }) => {
				if (input.on) await ensureClaudeToken();
				return makeMainHost(input);
			}),
		/**
		 * Adds a machine reached over SSH: looked at and set up (setUpSshHost),
		 * then the main host when there is none, else one more in the cluster.
		 * Adding one Odin has already sets it up again. `advice` is what its
		 * administrator should install.
		 */
		addSshHost: publicProcedure
			.input(
				z.object({
					/** A name or address, or a Host from ~/.ssh/config. */
					address: z
						.string()
						.trim()
						.regex(/^[^\s@-][^\s@]*$/, "Not an address: type a name or IP."),
					/** Unset: the ssh config's User for it, else this computer's login name. */
					user: z
						.string()
						.trim()
						.regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/, "Not a Linux user name.")
						.optional(),
					port: z.number().int().min(1).max(65535).optional(),
					/** The login's password, for a machine that refuses its keys: used once, kept nowhere. */
					password: z.string().min(1).max(1024).optional(),
				}),
			)
			.mutation(async ({ input }) => {
				if (hostStep) throw new Error("A host is already on its way.");
				const profileId = activeProfileId();
				const name = `${input.address}${input.port ? `:${input.port}` : ""}`;
				const machine = {
					instanceId: `ssh-${name}`,
					name,
					address: input.address,
					...(input.port && { port: input.port }),
				};
				hostStep = { step: "checking", id: machine.instanceId, action: "use" };
				try {
					const login =
						input.user ||
						(await sshSettings(input.address))?.user ||
						userInfo().username;
					if (
						(await installKeyByPassword(
							hostFrom({ ...machine, user: login }),
							input.password,
						)) === "password"
					)
						return { name, needsPassword: login };
					const { plan, tools } = await setUpSshHost(
						hostFrom({ ...machine, user: login }),
					);
					if (!tools.claude)
						throw new Error(`Setup could not install Claude on ${name}.`);
					// Setup takes minutes: a profile switched to meanwhile is not this one's.
					if (activeProfileId() !== profileId)
						throw new Error("You switched profiles while it was set up.");
					const { user, adminUser, advice } = plan;
					const { remoteHost: main, pastRemoteHosts = [] } = readOdinConfig();
					if (main && main.instanceId !== machine.instanceId) {
						const saved = readOdinConfig().clusterHosts?.find(
							(extra) => extra.instanceId === machine.instanceId,
						);
						await addClusterMember({
							...machine,
							user,
							adminUser,
							reposRoot: saved?.reposRoot ?? "~/repos",
						});
						return { name, advice, restored: true };
					}
					await ensureClaudeToken();
					const { host, restored } = pickedHost(
						{ ...machine, user, adminUser, on: true },
						[main, ...pastRemoteHosts],
					);
					updateOdinConfig({
						remoteHost: { ...host, reposRoot: host.reposRoot ?? "~/repos" },
						pastRemoteHosts: pastRemoteHosts.filter(
							(past) => past.instanceId !== machine.instanceId,
						),
					});
					void refreshHostTokens();
					return { name, advice, restored };
				} finally {
					hostStep = null;
				}
			}),
		/** Where a machine reached over SSH keeps its clones. */
		setReposRoot: publicProcedure
			.input(
				z.object({
					instanceId: z.string(),
					reposRoot: z.string().trim().min(1),
				}),
			)
			.mutation(({ input: { instanceId, reposRoot } }) => {
				const { remoteHost: main, clusterHosts = [] } = readOdinConfig();
				if (main?.instanceId === instanceId)
					updateOdinConfig({ remoteHost: { ...main, reposRoot } });
				else
					updateOdinConfig({
						clusterHosts: clusterHosts.map((extra) =>
							extra.instanceId === instanceId ? { ...extra, reposRoot } : extra,
						),
					});
			}),
		/**
		 * Takes a machine reached over SSH out of the hosts. It stays a past
		 * host: its running sessions still find it by name, and adding it again
		 * brings its settings back. When it was the main host, the next one
		 * takes its place, with its settings.
		 */
		removeSshHost: publicProcedure
			.input(z.string())
			.mutation(async ({ input: instanceId }) => {
				const host = clusterHostsNow().find(
					(each) => each.instanceId === instanceId,
				);
				if (!(host instanceof SshHost)) return;
				const { remoteHost: main, pastRemoteHosts = [] } = readOdinConfig();
				if (main?.instanceId !== instanceId)
					await removeClusterMember(instanceId);
				else {
					const [next] = clusterExtras();
					updateOdinConfig({
						remoteHost: next,
						clusterHosts: readOdinConfig().clusterHosts?.filter(
							(extra) => extra.instanceId !== next?.instanceId,
						),
						pastRemoteHosts: [
							{ ...main, on: false },
							...pastRemoteHosts.filter(
								(past) => past.instanceId !== instanceId,
							),
						].slice(0, 5),
					});
					// No connector tokens stay behind on it.
					if (main.connectors?.length)
						await pushHostTokens(main, []).catch(() => {});
				}
				await forgetHostKey(host);
			}),
		setOn: publicProcedure.input(z.boolean()).mutation(async ({ input }) => {
			const host = readOdinConfig().remoteHost;
			if (!host) return;
			if (input) await ensureClaudeToken();
			updateOdinConfig({ remoteHost: { ...host, on: input } });
			usedWhileOff.clear();
			// Off: no connector tokens stay behind on the hosts.
			if (!input && host.connectors?.length)
				await Promise.all(
					clusterHostsNow().map((each) =>
						pushHostTokens(each, []).catch(() => {}),
					),
				);
			else if (input) void refreshHostTokens();
		}),
		/** Before a task starts in Simple mode: see turnOnForSimple. */
		turnOnForSimple: publicProcedure.mutation(() => turnOnForSimple()),
		/** Settings > Remote > Auto-start new tasks: the sources switched on. */
		autoStart: publicProcedure.query(
			() => readOdinConfig().autoStartSources ?? [],
		),
		setAutoStart: publicProcedure
			.input(z.object({ sources: z.array(z.enum(AUTO_START_SOURCES)) }))
			.mutation(({ input }) => {
				updateOdinConfig({ autoStartSources: input.sources });
				return input.sources;
			}),
		/**
		 * Every row the feeds show, waiting or not, handed in on every look:
		 * answers the ones to start now - new since the last look, from a source
		 * switched on, while the host is on. Every row but one due on a later day
		 * is recorded either way,
		 * so a source switched on later starts only what arrives after, and a
		 * task whose session ended is not new when it waits again. Here, not in the
		 * window, so a reload can't start a row twice.
		 */
		claimNewTasks: publicProcedure
			.input(
				z.object({
					rows: z.array(
						z.object({
							source: z.string(),
							key: z.string(),
							later: z.boolean().optional(),
						}),
					),
					/** Sources whose feed has answered, even with no rows. */
					loaded: z.array(z.string()).optional(),
				}),
			)
			.mutation(({ input }) => {
				const config = readOdinConfig();
				const { fresh, seen, changed } = newAutoStartRows(
					config.autoStartSeen,
					input.rows,
					input.loaded,
				);
				if (changed) updateOdinConfig({ autoStartSeen: seen });
				if (!config.remoteHost?.on) return [];
				const on = new Set(config.autoStartSources ?? []);
				return fresh.filter((row) => on.has(row.source)).map((row) => row.key);
			}),
		/**
		 * The connectors whose tokens live on the host, so sessions there can
		 * use them with this computer asleep. Written at once; Gmail never.
		 */
		setConnectors: publicProcedure
			.input(z.array(z.enum(HOST_CONNECTORS)))
			.mutation(async ({ input }) => {
				const kept = await setHostConnectors(input);
				return { kept };
			}),
		/**
		 * Copies the chosen parts of ~/.claude (instructions, skills, commands,
		 * plugins, settings) to the host, so sessions there work as here. The
		 * copy runs behind this call, here in the main process, so it goes on
		 * when Settings is left; `get` reports it until it lands.
		 */
		syncClaudeSetup: publicProcedure
			.input(z.array(z.enum(CLAUDE_SETUP_PARTS)))
			.mutation(({ input }) => {
				const chosen = readOdinConfig().remoteHost;
				if (!chosen) throw new Error("No remote host is set up.");
				void requestClaudeSync(input, async (parts) => {
					const host = readOdinConfig().remoteHost;
					if (!host) throw new Error("No remote host is set up.");
					// Taken first, so a change made during the copy goes with the next session.
					const print = await claudeSetupPrint(parts).catch(() => null);
					const { dropped } = await withAwsSignIn(host, () =>
						syncClaudeSetup(host, parts),
					);
					if (print) recordSetupSent(host, print);
					// The cluster gets the same copy; one that fails says so in the log.
					await Promise.all(
						clusterExtras().map((extra) =>
							syncClaudeSetup(extra, parts).then(
								() => print && recordSetupSent(extra, print),
								(error) =>
									console.warn(
										`[remote-host] Claude setup on ${extra.name}:`,
										error,
									),
							),
						),
					);
					// The host as it is now, so a switch flipped meanwhile stays flipped.
					updateOdinConfig({
						remoteHost: {
							...(readOdinConfig().remoteHost ?? host),
							claudeSetup: [...parts],
							claudeSetupSyncedAt: Date.now(),
							claudeSetupDropped: dropped,
						},
					});
				});
			}),
		/** Whether host sessions move to ANTHROPIC_API_KEY at the plan limit. */
		setApiKeyFallback: publicProcedure
			.input(z.boolean())
			.mutation(({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host) throw new Error("No remote host is set up.");
				updateOdinConfig({ remoteHost: { ...host, apiKeyFallback: input } });
			}),
		/** An API key for the plan limit in place of ANTHROPIC_API_KEY; empty forgets it. */
		setCustomApiKey: publicProcedure
			.input(z.string())
			.mutation(async ({ input }) => {
				const key = input.trim();
				if (!key) {
					updateOdinConfig({ fallbackApiKey: undefined });
					return;
				}
				if (!safeStorage.isEncryptionAvailable()) {
					throw new Error("This computer can't encrypt the API key.");
				}
				// A bad key only shows up at the plan limit, as every session failing
				// with "Invalid API key". Ask Anthropic now; offline, save it anyway.
				const res = await fetch("https://api.anthropic.com/v1/models", {
					headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
					signal: AbortSignal.timeout(10_000),
				}).catch(() => null);
				if (res?.status === 401 || res?.status === 403) {
					throw new Error("Anthropic doesn't accept this API key.");
				}
				updateOdinConfig({
					fallbackApiKey: safeStorage.encryptString(key).toString("base64"),
				});
			}),
		/**
		 * Which connected GitHub accounts may go to the host, by login. The
		 * host's tokens follow at once: an account turned off loses its token
		 * there, its own sign-in included.
		 */
		setGithubOnHost: publicProcedure
			.input(z.array(z.string()))
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host) throw new Error("No remote host is set up.");
				const allowed = (login: string) =>
					input.some((l) => l.toLowerCase() === login.toLowerCase());
				updateOdinConfig({
					remoteHost: {
						...host,
						githubOnHost: input,
						githubHostSignIns: host.githubHostSignIns?.filter(allowed),
					},
				});
				await withAwsSignIn(host, () =>
					pushHostTokens(host, (host.connectors ?? []) as HostConnector[]),
				);
			}),
		/**
		 * The AWS profile names defined on the host, signed in with its
		 * instance role, so `--profile <name>` works there. Written to the
		 * host's ~/.aws/config at once; a profile turned off is gone there.
		 */
		setAwsProfiles: publicProcedure
			.input(z.array(z.string().refine(isAwsProfileName)))
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host) throw new Error("No remote host is set up.");
				const next = hostFrom({ ...host, awsProfiles: input });
				await withAwsSignIn(host, () =>
					pushHostTokens(next, (host.connectors ?? []) as HostConnector[]),
				);
				updateOdinConfig({ remoteHost: next });
			}),
		/**
		 * The files (under home) and env var names you bring to the host, one
		 * by one: saved, then copied to every host now, into your own home
		 * there, mode 0600. Nothing goes by default. A host that can't be
		 * reached gets them on the next token send (every 30 minutes).
		 */
		setBringCredentials: publicProcedure
			.input(
				z.object({
					files: z
						.array(z.string().trim().min(1))
						.max(50)
						.refine((list) => list.every((f) => !bringProblem("file", f)), {
							message: "Only files in your home folder can go to the host",
						}),
					env: z
						.array(z.string().trim().min(1))
						.max(50)
						.refine((list) => list.every((n) => !bringProblem("env", n)), {
							message: "That is not an env var name Odin can bring",
						}),
				}),
			)
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host) throw new Error("No remote host is set up.");
				updateOdinConfig({
					remoteHost: {
						...host,
						bringFiles: [...new Set(input.files)],
						bringEnv: [...new Set(input.env)],
					},
				});
				const failed: string[] = [];
				await withAwsSignIn(host, () => {
					failed.length = 0;
					return Promise.all(
						clusterHostsNow().map((each) =>
							pushHostTokens(
								each,
								(each.connectors ?? []) as HostConnector[],
							).catch((error) => {
								// An AWS sign-in that ran out: withAwsSignIn asks for it and tries again.
								if (isAwsSignInExpired(error)) throw error;
								failed.push(each.name || each.instanceId);
							}),
						),
					);
				});
				// Saved either way: the next send (every 30 minutes) tries again.
				if (failed.length)
					throw new Error(
						`Saved, but ${failed.join(", ")} could not be reached. Odin tries again within 30 minutes.`,
					);
			}),
		/**
		 * A GitHub sign-in of the host's own for one account: the device flow,
		 * started here. Settings shows the code; the page opens in the browser.
		 */
		githubHostSignInStart: publicProcedure
			// The account it is for: carried back to the row, not used here.
			.input(z.object({ login: z.string() }))
			.mutation(async () => {
				const clientId = resolveGithubClientId();
				if (!clientId)
					throw new Error(
						"No GitHub client id: connect GitHub in Settings > Connections first.",
					);
				const code = await startHostGithubLogin(clientId);
				await shell.openExternal(code.verificationUri);
				return code;
			}),
		/**
		 * One poll of that flow, on the interval GitHub asked for. Approved as
		 * `login`, the pair goes to the host and nowhere else: the host
		 * refreshes it from then on (host-service). Approved as some other
		 * account, nothing is kept and the error says so.
		 */
		githubHostSignInPoll: publicProcedure
			.input(z.object({ deviceCode: z.string().min(1), login: z.string() }))
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host) throw new Error("No remote host is set up.");
				const clientId = resolveGithubClientId();
				if (!clientId) throw new Error("No GitHub client id configured.");
				const result = await pollHostGithubLogin(clientId, input.deviceCode);
				if (result.state === "pending") return result;
				if (result.login.toLowerCase() !== input.login.toLowerCase())
					throw new Error(
						`GitHub signed in as ${result.login}, not ${input.login}: sign out of GitHub in the browser, then try again as ${input.login}.`,
					);
				await withAwsSignIn(host, () =>
					pushHostGithubPair(host, result.login, result.pair),
				);
				const current = readOdinConfig().remoteHost ?? host;
				const withLogin = (logins: string[] = []) => [
					...logins.filter(
						(l) => l.toLowerCase() !== result.login.toLowerCase(),
					),
					result.login,
				];
				updateOdinConfig({
					remoteHost: {
						...current,
						githubHostSignIns: withLogin(current.githubHostSignIns),
						githubHostWorkflowSignIns: withLogin(
							current.githubHostWorkflowSignIns,
						),
					},
				});
				return { state: "signed-in" as const, login: result.login };
			}),
		/**
		 * Claude Code's connectors signed in here (any MCP server with OAuth),
		 * and whether the host has a sign-in of its own for each. Reading
		 * Claude Code's credentials can ask for Keychain access once.
		 */
		mcpConnectors: publicProcedure.query(async () => {
			const own = new Set(readOdinConfig().remoteHost?.mcpHostSignIns ?? []);
			return Object.entries(
				mcpLoginEntries(await localClaudeCredentials()),
			).map(([key, entry]) => ({
				key,
				name: mcpDisplayName(key, entry),
				hostSignIn: own.has(key),
			}));
		}),
		/**
		 * A sign-in of the host's own for Jira, Notion or one of Claude Code's
		 * connectors (`mcp:<key>`): its consent page opens in the browser, and
		 * the sign-in goes to the host and nowhere else. The host refreshes it
		 * from then on, so the connector works there with this computer shut.
		 */
		ownHostSignInStart: publicProcedure
			.input(z.object({ service: OWN_SIGN_IN }))
			.mutation(async ({ input: { service } }) => {
				const host = readOdinConfig().remoteHost;
				if (!host) throw new Error("No remote host is set up.");
				const open = (url: string) => shell.openExternal(url);
				if (service.startsWith("mcp:")) {
					const key = service.slice(4);
					const entry = mcpLoginEntries(await localClaudeCredentials())[key];
					if (!entry)
						throw new Error("That connector isn't signed in here anymore.");
					return startMcpHostLogin(entry, open, async (signIn) => {
						await withAwsSignIn(host, () =>
							pushHostMcpSignIn(host, key, signIn),
						);
						const current = readOdinConfig().remoteHost ?? host;
						updateOdinConfig({
							remoteHost: {
								...current,
								mcpHostSignIns: [
									...(current.mcpHostSignIns ?? []).filter((k) => k !== key),
									key,
								],
							},
						});
					});
				}
				const flag = service === "jira" ? "jiraHostSignIn" : "notionHostSignIn";
				const deliver = async (pair: HostJiraPair | HostNotionPair) => {
					// Marked first, so a token send meanwhile doesn't drop the new sign-in.
					const current = readOdinConfig().remoteHost ?? host;
					updateOdinConfig({ remoteHost: { ...current, [flag]: true } });
					await withAwsSignIn(host, () =>
						pushHostOwnPair(host, service === "jira" ? "jira" : "notion", pair),
					);
				};
				const { state } =
					service === "jira"
						? await startJiraOAuth(open, deliver)
						: await startNotionOAuth(open, deliver);
				return { state };
			}),
		/** Where that sign-in stands: pending, connected or failed (with why). */
		ownHostSignInResult: publicProcedure
			.input(z.object({ service: OWN_SIGN_IN, state: z.string().min(1) }))
			.mutation(({ input }) => {
				const result = input.service.startsWith("mcp:")
					? readMcpHostLoginResult(input.state)
					: input.service === "jira"
						? readJiraOAuthResult(input.state)
						: readNotionOAuthResult(input.state);
				if (!result) return { status: "failed" as const, error: "Timed out" };
				return result.status === "failed"
					? { status: "failed" as const, error: result.error }
					: { status: result.status };
			}),
		/** A fresh token from `claude setup-token`, replacing the saved one. */
		renewClaudeToken: publicProcedure.mutation(() => ensureClaudeToken(true)),
		/**
		 * Sends the hosts fresh copies of this computer's sign-ins now, rather
		 * than at the next half-hour push: a host session whose connector lost
		 * its sign-in restarts on them.
		 */
		refreshTokens: publicProcedure.mutation(() => refreshHostTokens()),
		/** Ends the host's Claude sign-in under way and opens a new link; whoever waits on the first gets this one's result. */
		newClaudeSignInLink: publicProcedure.mutation(() => {
			if (claudeSignInPrompt()) void ensureClaudeToken(true).catch(() => {});
		}),
		/** A Claude sign-in for the host waiting on you: the page to approve on and whether Claude asks for its code; null when none. */
		claudeSignIn: publicProcedure.query(() => claudeSignInPrompt()),
		/** The code the Claude sign-in page showed, typed at Claude's prompt. */
		submitClaudeCode: publicProcedure
			.input(z.object({ code: z.string().trim().min(1) }))
			.mutation(({ input }) => submitClaudeCode(input.code)),

		/**
		 * A session on this computer, moved to the host: its branch goes to
		 * origin, and a shared checkout's uncommitted work as a copy (pushWork) and `note` is what the Claude resumed there is
		 * told first - that it moved, where its work is, and the host note a
		 * new host session starts with. The pane's Resume on the host sends
		 * the conversation over. With `stayed` (bringHome's, on a move between
		 * hosts) `cwd` holds none of the session's work, so nothing is pushed:
		 * it can be a shared checkout, or a folder of every project here.
		 */
		sendToHost: publicProcedure
			.input(
				z.object({
					sessionId: z.string().min(1),
					cwd: z.string(),
					stayed: z.string().nullish(),
				}),
			)
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host) throw new Error("No remote host is set up.");
				const work =
					input.stayed == null && existsSync(input.cwd)
						? await pushWork(input.cwd, input.sessionId)
						: { branch: null, committed: false, left: false, snapshot: null };
				const origin =
					(await originOf(input.cwd)) ??
					(await originOf(mainCheckoutOf(input.cwd)));
				const repoName = origin ? repoNameOf(origin) : null;
				return {
					/** Shown to the person: the copy carries the shared checkout's other edits too. */
					warning: work.snapshot ? SHARED_COPY_WARNING : null,
					note:
						(input.stayed == null
							? sentNote(work, input.cwd, sessionBranch(input.sessionId))
							: otherHostNote(input.stayed)) +
						hostNote({
							user: host.user,
							name: host.name || host.instanceId,
							repoName,
							pane: input.sessionId,
							known: repoName ? [] : await knownRepos(),
							voiceGuide: voiceText(await readVoice()),
						}),
				};
			}),

		/** A move to the host failed after sendToHost: its copy leaves origin. */
		dropSent: publicProcedure
			.input(z.object({ sessionId: z.string().min(1), cwd: z.string() }))
			.mutation(({ input }) =>
				existsSync(input.cwd)
					? dropSnapshot(input.cwd, input.sessionId)
					: undefined,
			),

		/**
		 * A remote session, moved to this computer with its code: the host
		 * branch, its commits and its uncommitted work land in a worktree of
		 * this computer's checkout of the same repo, named after the branch (a
		 * branch already pushed is checked out from origin under its own name),
		 * and the conversation
		 * resumes there; its tmux session on the host ends. A session on the
		 * host's default branch (the shared checkout) brings no code and lands
		 * in this computer's checkout itself. With no such checkout: the folder
		 * asked for if it exists, else the repo a gone session worktree
		 * belonged to, else home. `note` is what the resumed Claude is told
		 * first. `stayed` is null when the session's branch landed here, else
		 * what became of its code (sendToHost takes it).
		 */
		bringHome: publicProcedure
			.input(
				z.object({
					sessionId: z.string().min(1),
					cwd: z.string(),
					host: paneHost,
				}),
			)
			.mutation(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host) throw new Error("No remote host is set up.");
				let branch: string | null = null;
				const placeIn = async (work: HostWork | null) => {
					const origin = work?.origin ? httpsCloneUrl(work.origin) : null;
					const repo = origin ? await localCheckoutOf(origin) : null;
					if (repo && work?.bundle && work.branch) {
						const unpacked = await unpackWork(repo, {
							...work,
							bundle: work.bundle,
							branch: work.branch,
						});
						branch = unpacked.branch;
						return join(unpacked.dir, work.sub);
					}
					// Its own branch, already pushed: check that out, not the checkout's own branch.
					if (repo && work?.own && work.branch) {
						const pushed = await checkoutPushed(repo, work.branch).catch(
							() => null,
						);
						if (pushed) {
							branch = pushed.branch;
							const sub = join(pushed.dir, work.sub);
							return existsSync(sub) ? sub : pushed.dir;
						}
					}
					if (repo) {
						const sub = join(repo, work?.sub ?? "");
						return existsSync(sub) ? sub : repo;
					}
					return (
						[input.cwd, mainCheckoutOf(input.cwd)].find(
							(path) => path && existsSync(path),
						) ?? homedir()
					);
				};
				try {
					const { cwd, work } = await withAwsSignIn(host, () =>
						bringSessionHome(host, input.sessionId, placeIn),
					);
					return {
						cwd,
						note: movedNote(cwd, work, branch),
						offline: false,
						stayed: branch ? null : stayedNote(work),
					};
				} catch (err) {
					// The way out for a stuck host can't need the host: move the mirror.
					const cwd = await bringMirrorHome(input.sessionId, placeIn);
					if (!cwd) throw err;
					return {
						cwd,
						note: unreachableNote(cwd),
						offline: true,
						stayed: stayedNote("unreachable"),
					};
				}
			}),

		/**
		 * Done on a remote session: its tmux session on the host ends too, and
		 * its worktree there goes (its branch stays, uncommitted files are
		 * saved to refs/pruned first) - the host has no pruner, and a full
		 * install per finished session filled its disk.
		 */
		endSession: publicProcedure
			.input(z.object({ sessionId: z.string().min(1), host: paneHost }))
			.mutation(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host) return;
				const lines = await withAwsSignIn(host, () =>
					endHostSession(host, input.sessionId, host.reposRoot),
				);
				if (lines.length)
					console.warn(
						`[remote-host] done ${input.sessionId}:`,
						lines.join("\n"),
					);
			}),

		/**
		 * Where a new session runs: the remote host's name, or null for this
		 * computer. With the host on, everything goes there - a task without a
		 * repo picks one from the list the host note gives it. Except a Slack,
		 * reactions, Notion or Jira task whose connector isn't on the host: it
		 * would fail there, so it stays here.
		 */
		launchTarget: publicProcedure
			.input(launchInput)
			.query(async ({ input }) => (await launchPlace(input)).host),

		/**
		 * launchTarget, plus why a session stays on this computer while the
		 * host switch is on - the launch says so instead of quietly running
		 * here. `why` is null when it goes to the host or the switch is off.
		 */
		launchPlace: publicProcedure
			.input(launchInput)
			.query(({ input }) => launchPlace(input)),

		/**
		 * The host a session sent to the remote host runs on, by name. A new one:
		 * the cluster host with the most free memory. A resume (`sessionId`): the
		 * host that keeps its conversation, asked of every cluster and past host
		 * at once; the main host when every cluster host answers that it does
		 * not. Throws when a cluster host does not answer. Null with no host set up.
		 */
		hostFor: publicProcedure
			.input(z.object({ sessionId: z.string().nullable() }))
			.query(async ({ input }) => {
				const main = readOdinConfig().remoteHost;
				if (!main) return null;
				const nameOf = (host: { name?: string; instanceId: string }) =>
					host.name || host.instanceId;
				const id = input.sessionId;
				if (!id) return nameOf((await pickHost(3_000))?.host ?? main);
				if (!/^[\w-]+$/.test(id)) return nameOf(main);
				const cluster = clusterHostsNow();
				// Its last launch names the host: no login to every host to ask,
				// which held Resume back for many seconds with nothing on screen.
				const last = lastSpec(id)?.instanceId;
				const ranOn = cluster.find((host) => host.instanceId === last);
				if (ranOn) return nameOf(ranOn);
				const hosts = [...cluster, ...(readOdinConfig().pastRemoteHosts ?? [])];
				const silent = new Set<string>();
				const keeps = async (host: ConfigHost) => {
					let out: string;
					try {
						// A host that is stopped or out of reach can hold a login
						// for minutes: 20s without an answer counts as no answer.
						out = await Promise.race([
							host.connect().then(async (client) => {
								try {
									return await runOnHost(
										client,
										`ls ~/.claude/projects/*/${id}.jsonl 2>/dev/null | head -1`,
									);
								} finally {
									client.end();
								}
							}),
							new Promise<never>((_, reject) =>
								setTimeout(() => reject(new Error("late")), 20_000).unref(),
							),
						]);
					} catch (error) {
						silent.add(nameOf(host));
						throw error;
					}
					if (!out.trim()) throw new Error("not here");
					return nameOf(host);
				};
				try {
					return await Promise.any(hosts.map(keeps));
				} catch {
					// No host has it. Only a cluster host that never answered may
					// still keep it (with the session's folder): starting it on
					// the main host then gives a fresh checkout, and the session's
					// uncommitted files look lost. A past host is gone for good.
					const missing = cluster
						.map(nameOf)
						.filter((name) => silent.has(name));
					if (missing.length > 0)
						throw new Error(
							`${missing.join(", ")} did not answer, so Odin can't tell which host keeps this session - try again in a minute`,
						);
					return nameOf(main);
				}
			}),

		/**
		 * A message to a session on the host: the laptop files it names or
		 * attaches, copied to ~/.odin/files there, and the text and paths
		 * rewritten to the copies. Unchanged when nothing is a laptop file.
		 */
		filesToHost: publicProcedure
			.input(
				z.object({
					text: z.string(),
					paths: z.array(z.string()),
					/** The session's host (its pane's odinRemote); the main host when unset. */
					host: paneHost,
				}),
			)
			.mutation(async ({ input: { host: hostName, ...input } }) => {
				// The session's own host: in a cluster, the main host's copy is
				// a path the session can't open.
				const host = hostNamed(hostName);
				if (!host) return input;
				const marker = "\u0000ODIN-PATH\u0000";
				const { prompt, files } = hostFiles(
					[input.text, ...input.paths].join(marker),
					host.user,
					isSmallFile,
					`${Date.now()}-`,
				);
				if (!files.length) return input;
				// Signs in to AWS again on an expired SSO session, as the pane's
				// connection does: otherwise the raw SDK error lands as a toast.
				await withAwsSignIn(host, () => copyFilesToHost(host, files));
				await rememberHostFiles(host.user, files);
				const [text = "", ...paths] = prompt.split(marker);
				return { text, paths };
			}),

		/**
		 * A `!view <port> <password>` block: the VNC screen a session started on
		 * its host: an ssh tunnel to it over the host's bridge (view-on-mac).
		 * Returns the tunnel's local port, for noVNC in the drawer's View tab.
		 */
		viewOnMac: publicProcedure
			.input(
				z.object({
					host: paneHost,
					port: z.number().int().min(1).max(65535),
				}),
			)
			.mutation(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host) throw new Error("No remote host is set up.");
				return {
					port: await withAwsSignIn(host, () => viewOnMac(host, input.port)),
				};
			}),

		/** The View tab's Open in window: the host's screen in its own Odin window. */
		viewInWindow: publicProcedure
			.input(
				z.object({
					host: paneHost,
					port: z.number().int().min(1).max(65535),
					password: z.string(),
				}),
			)
			.mutation(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host) throw new Error("No remote host is set up.");
				await withAwsSignIn(host, () =>
					viewInWindow(host, input.port, input.password),
				);
			}),

		/**
		 * A `!port <port>` block: a server a session started on its host's
		 * localhost, tunnelled to this computer the way the viewer is. Returns
		 * the local port (the same number when it is free here). The tunnel is
		 * the session's until its Done (closeForwards).
		 */
		forwardPort: publicProcedure
			.input(
				z.object({
					host: paneHost,
					port: z.number().int().min(1).max(65535),
					paneId: z.string().min(1),
				}),
			)
			.mutation(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host) throw new Error("No remote host is set up.");
				return {
					port: await withAwsSignIn(host, () =>
						forwardPort(host, input.port, input.paneId),
					),
				};
			}),

		/** Done on a session: the tunnels its `!port` blocks opened close. */
		closeForwards: publicProcedure
			.input(z.object({ paneId: z.string().min(1) }))
			.mutation(({ input }) => closeForwards(input.paneId)),

		/**
		 * A `!download` block's file: copied from the session's host to this
		 * computer's Downloads folder (a new name when one is taken), and
		 * shown in Finder unless `reveal` is off. Returns where it landed.
		 */
		downloadFromHost: publicProcedure
			.input(
				z.object({
					host: paneHost,
					path: z.string().trim().min(1),
					reveal: z.boolean().default(true),
				}),
			)
			.mutation(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host) throw new Error("No remote host is set up.");
				const remote = hostPath(input.path);
				const local = downloadTarget(app.getPath("downloads"), remote);
				try {
					await withAwsSignIn(host, () =>
						copyFileFromHost(host, remote, local),
					);
				} catch (error) {
					// fastGet leaves what it wrote so far: no half file in Downloads.
					await rm(local, { force: true });
					const why = error instanceof Error ? error.message : String(error);
					throw new Error(`Couldn't download ${input.path}: ${why}`);
				}
				if (input.reveal) shell.showItemInFolder(local);
				return { path: local };
			}),

		/**
		 * Each copy on the host and the laptop file it came from: the chat
		 * view shows a remote session's screenshots from the files here.
		 */
		fileSources: publicProcedure.query(() => hostFileSources()),

		/** The renderer's rules, for the host sessions' rule hooks. */
		setRules: publicProcedure
			.input(z.array(z.unknown()))
			.mutation(({ input }) => {
				hostRules = input.filter(
					(rule): rule is OdinRule => typeof rule === "object" && rule !== null,
				);
			}),

		/** The command a remote session's pane runs. */
		sessionCommand: publicProcedure
			.input(
				z.object({
					pane: z.string().min(1),
					/** The local checkout; the host clones the same origin. */
					repoPath: z.string().nullable(),
					claudeArgs: z.string(),
					prompt: z.string().nullable(),
					/** Odin's pane, for the session's calls back to Odin. */
					odinPane: z.string().nullable().optional(),
					/** Quit the host's Claude and start it again, not reattach. */
					fresh: z.boolean().optional(),
					/** The host the session runs on; unset for a new session (the current host). */
					host: paneHost,
				}),
			)
			.mutation(async ({ input }) => {
				// Not gated on `on`: that switch picks where new sessions start,
				// and a session already on the host resumes there either way.
				const named = hostNamed(input.host);
				if (!named) throw new Error("No remote host is set up.");
				// The spec goes in a file, not on the command line: Git Bash on
				// Windows cuts a long command line short, and the prompt alone
				// runs to several KB. One file per pane, rewritten each launch.
				const spec = specFile(input.pane);
				// The pane's last spec names the Linux user it ran as; the active
				// profile may name another one now.
				const last = lastSpec(input.pane);
				const host = asLastRun(named, last);
				// A skill or setting changed here since the host's last copy goes
				// first; a slow copy carries on behind the session, never holding it.
				await waitAtMost(autoSyncClaudeSetup(host), AUTO_SYNC_WAIT_MS);
				await sendSignInsWhileOff(host, !last || !!input.fresh);
				const session = await buildSessionSpec(host, input);
				mkdirSync(join(ODIN_HOME_DIR, "remote-specs"), {
					recursive: true,
					mode: 0o700,
				});
				writeFileSync(spec, JSON.stringify(session), { mode: 0o600 });
				const ticket = issueTicket(await sessionSecrets());
				const script = join(
					app.getAppPath(),
					"dist",
					"main",
					"remote-shell.js",
				);
				return remoteShellCommand({
					exe: resolveElectronBinary(),
					script,
					spec,
					ticket,
				});
			}),

		/**
		 * The tmux sessions running on the host (`odin-<session id>`), over one
		 * connection for the whole board: a pane per connection is what wedged
		 * the host's SSM before. Null when Odin doesn't know `host` (the current
		 * one or one picked before it) or the host can't be reached; no AWS
		 * sign-in, nobody asked for this.
		 */
		liveSessions: publicProcedure
			.input(z.object({ host: z.string().min(1) }))
			.query(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host || (host.name || host.instanceId) !== input.host) return null;
				try {
					const client = await host.connect();
					try {
						const out = await runOnHost(
							client,
							"tmux ls -F '#S' 2>/dev/null; true",
						);
						return out.split("\n").filter(Boolean);
					} finally {
						client.end();
					}
				} catch (error) {
					console.warn("[remote-host] tmux sessions:", error);
					return null;
				}
			}),

		/**
		 * Whether a session's host can take it back: Odin still knows it by
		 * that name, and its instance runs with SSM in reach. False sends a
		 * Resume to this computer instead. Null when AWS didn't answer.
		 */
		hostUp: publicProcedure
			.input(z.object({ host: z.string().min(1) }))
			.query(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host || (host.name || host.instanceId) !== input.host)
					return false;
				return host.up().catch((error) => {
					console.warn("[remote-host] host up:", error);
					return null;
				});
			}),

		/**
		 * Where a session whose host is down can go instead: a host new
		 * sessions run on (the main one or one in its cluster, the one with the
		 * most free memory first), when that is another instance and it is up.
		 * Null while the session's own host is up (unless its pane stopped
		 * reconnecting), when there is no other
		 * host, or when AWS didn't answer.
		 */
		fallbackHost: publicProcedure
			.input(
				z.object({
					host: z.string().min(1),
					// The session's pane stopped reconnecting: its host may be up
					// and still not take it back, so the other host is offered anyway.
					stuck: z.boolean().optional(),
				}),
			)
			.query(async ({ input }) => {
				try {
					const found = hostNamed(input.host);
					const own =
						found && (found.name || found.instanceId) === input.host
							? found
							: null;
					// The hosts new sessions go to, less the session's own; with a
					// cluster, the one with the most free memory first.
					const others = clusterHostsNow().filter(
						(host) =>
							(host.name || host.instanceId) !== input.host &&
							host.instanceId !== own?.instanceId,
					);
					if (!others.length) return null;
					if (own && !input.stuck && (await own.up())) return null;
					const readings = await Promise.all(
						others.map((host) => hostLoad(host, 3_000).catch(() => null)),
					);
					const ranked = others
						.map((host, i) => ({
							host,
							free: readings[i]?.memAvailableMb ?? -1,
						}))
						.sort((a, b) => b.free - a.free);
					for (const { host } of ranked)
						if (await host.up()) return host.name || host.instanceId;
					return null;
				} catch (error) {
					console.warn("[remote-host] fallback host:", error);
					return null;
				}
			}),

		/**
		 * A session's folder on the host, in VS Code over Remote-SSH (see
		 * vscode-bridge). The folder is the session's last cwd, from its
		 * transcript mirror here; without one, the login's home. Remote-SSH is
		 * added to VS Code through its own CLI when it is missing. The
		 * conversation stays on the host.
		 */
		openInVsCode: publicProcedure
			.input(
				z.object({
					host: paneHost,
					sessionId: z
						.string()
						.regex(/^[\w-]+$/)
						.nullable()
						.optional(),
				}),
			)
			.mutation(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host) throw new Error("No remote host is set up.");
				const vscode = await app
					.getApplicationInfoForProtocol("vscode://")
					.catch(() => null);
				if (!vscode)
					throw new Error(
						"VS Code isn't installed - get it from code.visualstudio.com",
					);
				// VS Code's own connections can't sign in to AWS: sign in here first.
				const up = await withAwsSignIn(host, () => host.up());
				if (!up)
					throw new Error(`${host.name || host.instanceId} is not running.`);
				const mirror = input.sessionId
					? await findMirror(
							input.sessionId,
							join(homedir(), ".claude", "projects"),
						)
					: undefined;
				const cwd =
					(mirror && lastCwd(await readFile(mirror, "utf8").catch(() => ""))) ||
					`/home/${host.user}`;
				const alias = await vscodeHost(host);
				const cli =
					process.platform === "darwin"
						? join(vscode.path, "Contents/Resources/app/bin/code")
						: null;
				// VS Code there should feel like here: this computer's extensions
				// and zsh setup come along, only the folder is the host's.
				const extensions =
					cli && existsSync(cli)
						? await run(cli, ["--list-extensions"]).then(
								({ stdout }) => stdout.split("\n").filter(Boolean),
								() => [],
							)
						: [];
				await setVsCodeHostSettings(alias, extensions).catch((error) =>
					console.warn("[remote-host] VS Code settings:", error),
				);
				void withAwsSignIn(host, () => bringShellToHost(host)).catch((error) =>
					console.warn("[remote-host] VS Code shell:", error),
				);
				if (cli && existsSync(cli)) {
					if (!hasRemoteSsh())
						await run(cli, [
							"--install-extension",
							"ms-vscode-remote.remote-ssh",
						]).catch((error) =>
							console.warn("[remote-host] Remote-SSH install:", error),
						);
					const opened = await run(cli, [
						"--folder-uri",
						remoteFolderUri(alias, cwd),
					]).then(
						() => true,
						() => false,
					);
					if (opened) return { alias, cwd };
				}
				await shell.openExternal(
					`vscode://vscode-remote/ssh-remote+${alias}${encodeURI(cwd)}`,
				);
				return { alias, cwd };
			}),

		/**
		 * Whether the host has Claude's conversation for a session. A host
		 * session's transcript here is only a mirror, kept while its pane is
		 * connected, so Resume asks here before it calls a remote session's
		 * conversation gone. Throws when the host can't be reached: no answer
		 * is not a no.
		 */
		hasConversation: publicProcedure
			.input(
				z.object({ sessionId: z.string().regex(/^[\w-]+$/), host: paneHost }),
			)
			.query(async ({ input }) => {
				const host = hostNamed(input.host);
				if (!host) throw new Error("No remote host is set up.");
				return withAwsSignIn(host, () =>
					hostHasConversation(host, input.sessionId),
				);
			}),

		/**
		 * Tonight's Night Agent plan, sent to the host's runner: each task as a
		 * ready session script (its prompt built here, as a launch would), the
		 * window as epoch seconds, the cap. With `nights`, `until`, `exclude` and
		 * `fallback`, the host keeps going for nights with this computer away.
		 * See main/lib/remote-host/night.
		 */
		nightPush: publicProcedure
			.input(
				z.object({
					from: z.number(),
					to: z.number(),
					cap: z.number().int().min(0),
					tasks: z.array(plannedTask),
					nights: z
						.array(z.object({ from: z.number(), to: z.number() }))
						.optional(),
					until: z.number().optional(),
					exclude: z.array(z.string()).optional(),
					/** The ranking words and the Night Agent instructions, for the night's own picks. */
					fallback: z
						.object({ rank: z.string(), instructions: z.string() })
						.optional(),
				}),
			)
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host?.on) throw new Error("The remote host is off.");
				// A host this computer sent nights to before stops having them.
				for (const past of readOdinConfig().pastRemoteHosts ?? []) {
					if (
						past.instanceId === host.instanceId ||
						nightCleared.has(past.instanceId)
					)
						continue;
					await clearNightPlan(past).then(
						() => nightCleared.add(past.instanceId),
						(error) =>
							console.warn(
								`[remote-host] clearing ${past.name || past.instanceId}'s nights:`,
								error,
							),
					);
				}
				const { tasks, files } = await readyTasks(host, input.tasks);
				let fallback: NightFallback | undefined;
				if (input.fallback) {
					const template = await sessionTemplate(
						host,
						[NIGHT_TASK_PLACEHOLDER, input.fallback.instructions]
							.filter(Boolean)
							.join("\n\n"),
					);
					files.push(...template.files);
					fallback = {
						script: template.script,
						prompt: template.prompt,
						rank: input.fallback.rank,
					};
				}
				await pushNightPlan(
					host,
					{
						id: crypto.randomUUID(),
						from: input.from,
						to: input.to,
						cap: input.cap,
						tasks,
						nights: input.nights,
						until: input.until,
						exclude: input.exclude,
						fallback,
					},
					await sessionSecrets(),
					files,
				);
				return { sent: tasks.length };
			}),
		/**
		 * Tasks with the Mac closed: the top of Next in line, sent to the host
		 * as ready session scripts, for the phone to start there while this
		 * computer is away (main/lib/remote-host/away). Only while the switch is on.
		 */
		awayPush: publicProcedure
			.input(
				z.object({
					tasks: z.array(plannedTask).max(30),
					/** The prompt any other row starts with on the host, NIGHT_TASK_PLACEHOLDER for its text. */
					template: z.string().max(200_000).optional(),
					/** My own Tasks, for the host's board. */
					todos: z
						.array(
							z.object({
								id: z.string(),
								title: z.string(),
								notes: z.string(),
								createdAt: z.number(),
								priority: z.number().optional(),
								skill: z.string().optional(),
							}),
						)
						.optional(),
					/** Done here, so the host's own board leaves it out. */
					done: z
						.record(
							z.string(),
							z.object({ at: z.number(), url: z.string().nullable() }),
						)
						.optional(),
				}),
			)
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host?.on || !host.awayTasks)
					throw new Error("Tasks with the Mac closed is off.");
				const { tasks, files } = await readyTasks(host, input.tasks);
				const template = input.template
					? await sessionTemplate(host, input.template)
					: null;
				if (template) files.push(...template.files);
				await pushAwayTasks(
					host,
					{
						tasks,
						until: Math.floor(Date.now() / 1000) + AWAY_DAYS * 86_400,
						...(template && {
							template: { script: template.script, prompt: template.prompt },
							feeds: hostFeeds(),
							done: input.done ?? {},
							todos: input.todos ?? [],
						}),
					},
					await sessionSecrets(),
					files,
				);
				return { sent: tasks.length };
			}),
		/**
		 * Automations on the host with this computer away (Tasks with the Mac
		 * closed): each one's session, planned here as its launch would be,
		 * goes as a template the host's runner starts a run in when this
		 * computer didn't take it (main/lib/remote-host/away pushSchedules).
		 */
		schedulesPush: publicProcedure
			.input(
				z.object({
					schedules: z
						.array(plannedTask.extend({ at: z.array(z.number()).max(1000) }))
						.max(50),
				}),
			)
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host?.on || !host.awayTasks)
					throw new Error("Tasks with the Mac closed is off.");
				const files: { local: string; remote: string }[] = [];
				const schedules: HostSchedule[] = [];
				for (const run of input.schedules) {
					// The plan's own session id stands where the host puts a fresh one.
					const prompt = run.prompt
						.replaceAll(run.sessionId, NIGHT_PANE_PLACEHOLDER)
						.replaceAll(
							run.sessionId.slice(0, 8),
							NIGHT_PANE_PLACEHOLDER.slice(0, 8),
						);
					const template = await sessionTemplate(host, prompt, run.repoPath);
					files.push(...template.files);
					schedules.push({
						key: run.key,
						title: run.title,
						script: template.script,
						prompt: template.prompt,
						at: run.at,
					});
				}
				await pushSchedules(host, schedules, await sessionSecrets(), files);
				return { sent: schedules.length };
			}),
		/**
		 * Takes an automation's run on the host before this computer starts it:
		 * false when the host already started that run while this computer slept.
		 */
		claimRun: publicProcedure
			.input(z.object({ key: z.string().min(1).max(500) }))
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host?.on || !host.awayTasks) return { taken: true };
				return { taken: await claimScheduledRun(host, input.key) };
			}),
		/**
		 * A session started on a Slack message, written to the host's ledger so
		 * the Night Agent's own :eyes: picks skip it even when the last plan
		 * (and its exclude list) went out before this start.
		 */
		claimSlackStart: publicProcedure
			.input(z.object({ key: z.string().min(1).max(500) }))
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host?.on) return;
				await claimScheduledRun(
					host,
					input.key,
					"/usr/local/lib/odin/night-runner.py",
				).catch(() => {});
			}),
		/**
		 * What the phone typed and marked Done on the host with this computer
		 * away; with `before`, what this computer already took in is dropped
		 * (from `only`, when given).
		 */
		awayInbox: publicProcedure
			.input(
				z
					.object({
						before: z.number().optional(),
						only: z.enum(["added", "done"]).optional(),
					})
					.optional(),
			)
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host?.on || !host.awayTasks) return { added: [], done: [] };
				// A Done mark keeps its session off the host's list while the
				// board there still has its card: the board goes first.
				if (input?.before !== undefined && input.only !== "added") {
					const { syncPhoneBoards } = await import(
						"main/lib/remote-host/phone-host-sync"
					);
					if (!(await syncPhoneBoards(clusterHostsNow())))
						throw new Error("The remote host doesn't have the board yet.");
				}
				return awayInbox(host, input?.before, input?.only);
			}),
		/** The switch; off deletes the list and its secrets from the host. */
		setAwayTasks: publicProcedure
			.input(z.boolean())
			.mutation(async ({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host) throw new Error("No remote host is set up.");
				updateOdinConfig({
					remoteHost: { ...host, awayTasks: input || undefined },
				});
				if (!input) await withAwsSignIn(host, () => clearAwayTasks(host));
			}),
		/**
		 * What the host's runner started tonight, for the board to adopt; which
		 * night its plan is for; the windows that opened there with no plan.
		 */
		nightStarted: publicProcedure.query(async () => {
			const host = readOdinConfig().remoteHost;
			if (!host?.on)
				return {
					started: [],
					planFrom: null,
					planUntil: null,
					missed: [],
					scheduled: [],
				};
			const read = await readNightStarted(host);
			// A message the host picked keeps Slack's raw text (<@U123>): names here,
			// since the card is titled from it.
			const { slackReadable } = await import("lib/trpc/routers/slack");
			const started = await Promise.all(
				read.started.map(async (run) => ({
					...run,
					title: await slackReadable(run.title),
				})),
			);
			return { ...read, started };
		}),
		/**
		 * The window opens soon and the host still has no plan for it: a
		 * notification with the error. When an AWS sign-in fixes it, clicking it
		 * starts that sign-in; otherwise it brings Odin forward.
		 */
		nightAlert: publicProcedure
			.input(z.object({ error: z.string(), opensAt: z.number() }))
			.mutation(({ input }) => {
				const host = readOdinConfig().remoteHost;
				if (!host || !Notification.isSupported()) return { shown: false };
				const aws = awsSignInNeeded(input.error);
				const opens = new Date(input.opensAt * 1000).toLocaleTimeString([], {
					hour: "2-digit",
					minute: "2-digit",
				});
				const notification = new Notification({
					title: `Night Agent: ${host.name || host.instanceId} has no plan for tonight`,
					body: `The window opens at ${opens}. ${aws ? "Click to sign in to AWS - Odin sends the plan once you approve." : "Odin keeps retrying."} ${input.error}`.slice(
						0,
						240,
					),
				});
				notification.on("click", () => {
					if (aws) {
						void awsSsoLogin(host.profile ?? null).done.catch(() => {});
						return;
					}
					const window = BrowserWindow.getAllWindows()[0];
					window?.show();
					window?.focus();
				});
				nightNotification?.close();
				nightNotification = notification;
				notification.show();
				return { shown: true };
			}),
	});
