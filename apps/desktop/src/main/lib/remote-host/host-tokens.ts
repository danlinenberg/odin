import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import {
	readOdinConfig,
	resolveNotionToken,
	resolveSlackToken,
	updateOdinConfig,
} from "lib/trpc/routers/odin-config";
import { getShellEnvironment } from "lib/trpc/routers/workspaces/utils/shell-env";
import type { Client } from "ssh2";
import type { HostJiraPair } from "../jira-oauth";
import { jiraRequestContext } from "../jira-token";
import type { HostNotionPair } from "../notion-oauth";
import { awsHostConfigScript, localAwsProfiles } from "./aws-on-host";
import type { HostGithubPair } from "./github-host-login";
import {
	hostGithubAccounts,
	hostGithubLogin,
	hostGithubToken,
	hostGithubTokens,
} from "./github-on-host";
import type { Host } from "./host-base";
import {
	HOST_MEMORY_WATCH_FILE,
	HOST_MEMORY_WATCH_SH,
	HOST_PORT_SH,
	HOST_PRUNE_ALL_SH,
	HOST_SERVICE_PY,
	type HostConnector,
	type HostTokensFile,
	hostGithubLoginFile,
	hostServiceInstallScript,
	lingerCurrent,
	ownServiceCurrentScript,
	ownServiceInstallScript,
} from "./host-service";
import { credentialsPayload, WRITE_CREDENTIALS_PY } from "./local-credentials";
import {
	hostMcpSignIns,
	localClaudeCredentials,
	MERGE_MCP_SIGN_INS_PY,
} from "./mcp-sign-ins";
import { GITHUB_HELPERS_SCRIPT, pruneInstallScript, sh } from "./session";
import { runOnHost } from "./ssh";

/**
 * A GitHub token sent to the host is good for at least this long. Copies go
 * every 30 minutes while this computer is awake (the remote-host router), so
 * one sent with less left than that would die before the next.
 */
export const HOST_GITHUB_TOKEN_MARGIN_MS = 45 * 60_000;

/**
 * The tokens of the connectors the user keeps on the host, as the host
 * service reads them, and this computer's GitHub tokens for sessions there:
 * those go whether or not the GitHub connector is on, since a session's git
 * and gh get their token from the service now (session.ts).
 */
export async function hostTokens(
	connectors: readonly HostConnector[],
): Promise<HostTokensFile> {
	const config = readOdinConfig();
	const tokens: HostTokensFile = {};
	for (const name of connectors) {
		if (name === "slack") {
			const token = resolveSlackToken();
			if (token) tokens.slack = token;
			if (config.slackSendAllowed) tokens.slackSend = true;
		} else if (name === "notion") {
			const token = resolveNotionToken();
			if (token) tokens.notion = token;
		} else if (name === "clickup") {
			const token = config.clickupToken;
			if (token) tokens.clickup = token;
		} else if (name === "jira") {
			const ctx = await jiraRequestContext();
			if (ctx) {
				tokens.jira = ctx.authorization.replace(/^Bearer /, "");
				tokens.jiraBase = ctx.base;
			}
		}
	}
	// The default account (the main one when it may go), and every allowed one by login.
	const github = await hostGithubToken(
		config,
		null,
		HOST_GITHUB_TOKEN_MARGIN_MS,
	);
	if (github) tokens.github = github;
	const login = hostGithubLogin(config);
	if (login) tokens.githubLogin = login.toLowerCase();
	const accounts = await hostGithubTokens(config, HOST_GITHUB_TOKEN_MARGIN_MS);
	if (Object.keys(accounts).length) tokens.githubAccounts = accounts;
	if (connectors.includes("github") && github) tokens.githubConnector = true;
	tokens.tunnel = hostTunnelSecret();
	return tokens;
}

/**
 * The secret this computer's Odin asks of every request through a host's
 * tunnel (listenForTunnel), made the first time it is needed and kept.
 */
export function hostTunnelSecret(): string {
	const saved = readOdinConfig().hostTunnelSecret;
	if (saved) return saved;
	const secret = randomBytes(32).toString("hex");
	updateOdinConfig({ hostTunnelSecret: secret });
	return secret;
}

/** The connectors a tokens file serves. */
export function keptConnectors(tokens: HostTokensFile): string[] {
	return [
		...(["slack", "notion", "clickup", "jira"] as const).filter(
			(name) => tokens[name],
		),
		...(tokens.githubConnector ? ["github"] : []),
	];
}

/**
 * The helper and wrapper a session's git and gh sign in through, put in the
 * user's home by the user themselves. A session running from before they
 * existed gets fresh tokens from its next git or gh call on. Under the
 * user's setup lock, as a session's own install is (session.ts).
 */
export const HELPERS_AS_USER = `mkdir -p "$HOME/.odin" && exec 9>"$HOME/.odin/setup.lock" && flock -w 120 9\n${GITHUB_HELPERS_SCRIPT}\ntrue\n`;

/** This computer's git `user.name` and `user.email`, either missing when unset. */
export async function localGitIdentity(): Promise<{
	name?: string;
	email?: string;
}> {
	const get = (key: string) =>
		promisify(execFile)("git", ["config", "--global", "--get", key], {
			timeout: 5_000,
		}).then(
			({ stdout }) => stdout.trim() || undefined,
			() => undefined,
		);
	const [name, email] = await Promise.all([
		get("user.name"),
		get("user.email"),
	]);
	return { name, email };
}

/**
 * Run as the host user: their git identity there is this computer's, so the
 * commits in a PR their own GitHub token opens are theirs too. A value the user
 * set on the host themselves stays.
 */
export function gitIdentityScript(identity: {
	name?: string;
	email?: string;
}): string {
	return (["name", "email"] as const)
		.filter((key) => identity[key])
		.map(
			(key) =>
				`git config --global --get user.${key} >/dev/null || git config --global user.${key} ${sh(identity[key] ?? "")}`,
		)
		.join("\n");
}

/**
 * Prints "current" when this user's service is installed and runs this Odin's
 * script, the host's memory watch and hourly prune run this Odin's, and the user's systemd
 * lingers (lingerScript); read as the user. A host set up before linger gets
 * it at the next update.
 */
export const SERVICE_CURRENT_SCRIPT = (user: string) =>
	`[ -f /etc/systemd/system/odin-host-${user}.service ] && cmp -s /usr/local/lib/odin/host-service.py - && [ "$(md5sum < ${HOST_MEMORY_WATCH_FILE} 2>/dev/null | cut -c1-32)" = ${createHash("md5").update(HOST_MEMORY_WATCH_SH).digest("hex")} ] && [ "$(md5sum < /usr/local/lib/odin/prune-all.sh 2>/dev/null | cut -c1-32)" = ${createHash("md5").update(HOST_PRUNE_ALL_SH).digest("hex")} ] && ${lingerCurrent(user)} && echo current; true`;

/** SERVICE_CURRENT_SCRIPT, or its like for a service the user runs themselves. */
export const serviceCurrentScript = (host: Host) =>
	host.hasRoot
		? SERVICE_CURRENT_SCRIPT(host.user)
		: ownServiceCurrentScript(host.user);

/** Sends `body` to the user's own host service at `path`, from stdin: no sudo, and no token on a command line. */
export const postToServiceScript = (path: string) =>
	`curl -sf -m 30 --data-binary @- "http://127.0.0.1:${HOST_PORT_SH}${path}" >/dev/null`;

/**
 * Agent to agent's teammates on this host: sends my team link while it is on
 * (null takes it away) and merges the other host users' links into my team.
 * A service from before /team answers 404, and nothing changes.
 */
export async function syncHostTeam(host: Host, client: Client): Promise<void> {
	const { mergeHostMates, myLink, talkOn } = await import(
		"../agent-talk/peers"
	);
	const on = talkOn();
	const out = await runOnHost(
		client,
		`curl -sf -m 30 --data-binary @- "http://127.0.0.1:${HOST_PORT_SH}/team"`,
		JSON.stringify({ link: on ? await myLink() : null }),
	);
	mergeHostMates(host.instanceId, on ? JSON.parse(out || "[]") : []);
}

/**
 * The service, installed or brought up to date, for this host user. Root's
 * work, so as the instance's own login - which only an administrator's AWS
 * sign-in may use. Everyone else's Odin skips it while their service runs a
 * script that takes their tokens; `required` says it can't go on without.
 */
async function ensureHostService(
	host: Host,
	client: Client,
	required: boolean,
): Promise<void> {
	const state = await runOnHost(
		client,
		serviceCurrentScript(host),
		HOST_SERVICE_PY,
	);
	if (state === "current") return;
	await updateHostService(host).catch((error: unknown) => {
		if (required) throw error;
		// Not fatal here, but an old service on the host breaks things later
		// (a stale tunnel timeout, say), so say why it stayed old.
		console.warn(
			`[remote-host] couldn't update the host service on ${host.name ?? host.instanceId} as ${host.asAdmin().user}:`,
			error,
		);
	});
}

/** Installs this Odin's service script for the host user, over the instance's own (administrator) login; as the user where Odin has no root. */
export async function updateHostService(host: Host): Promise<void> {
	if (!host.hasRoot) {
		await host.setUp(ownServiceInstallScript(host.user));
		return;
	}
	const admin = await host.asAdmin().connect();
	try {
		await runOnHost(
			admin,
			`sudo -n bash -c ${sh(hostServiceInstallScript(host.user))}`,
		);
	} finally {
		admin.end();
	}
}

const adminHint = (host: Host) =>
	`Setting up or updating Odin's service on the host for ${host.user} failed. Set it up from Settings > Remote > Connection check. If that fails too, ${host.adminHelp}`;

/**
 * Sends the host user's tokens: the connectors' and GitHub's for sessions.
 * Returns the connectors the host now serves.
 */
export async function pushHostTokens(
	host: Host & {
		awsProfiles?: string[];
		bringFiles?: string[];
		bringEnv?: string[];
		name?: string;
		jiraHostSignIn?: boolean;
		notionHostSignIn?: boolean;
	},
	connectors: readonly HostConnector[],
): Promise<string[]> {
	// The service, sign-ins, git identity and files all change the account's setup.
	const tokens = await hostTokens(connectors);
	// The AWS profiles picked for the host, on its role, with this computer's region for each.
	const regions = new Map(localAwsProfiles().map((p) => [p.name, p.region]));
	const awsConfig = awsHostConfigScript(
		(host.awsProfiles ?? []).map((name) => ({
			name,
			region: regions.get(name),
		})),
	);
	const allowed = hostGithubAccounts(readOdinConfig())
		.filter((account) => account.onHost)
		.map((account) => account.login);
	// As the host user: their own service takes the tokens, so no sudo.
	const client = await host.connect();
	try {
		await ensureHostService(host, client, false);
		await runOnHost(
			client,
			postToServiceScript("/tokens"),
			JSON.stringify({
				tokens,
				githubKeep: allowed,
				// The host's own Jira sign-in stays while the Jira connector does.
				// Read again here: a sign-in that landed while this send ran stays.
				jiraKeep:
					connectors.includes("jira") &&
					Boolean(
						host.jiraHostSignIn || readOdinConfig().remoteHost?.jiraHostSignIn,
					),
				notionKeep:
					connectors.includes("notion") &&
					Boolean(
						host.notionHostSignIn ||
							readOdinConfig().remoteHost?.notionHostSignIn,
					),
			}),
		);
		// Claude Code's connector sign-ins (Slack, Notion...), so sessions there need none of their own.
		const mcp = hostMcpSignIns(await localClaudeCredentials());
		if (Object.keys(mcp).length)
			await runOnHost(
				client,
				`python3 -c ${sh(MERGE_MCP_SIGN_INS_PY)}`,
				JSON.stringify(mcp),
			);
		const identity = gitIdentityScript(await localGitIdentity());
		const { pruneScriptText } = await import("../prune-worktrees");
		const prune = pruneInstallScript(pruneScriptText());
		await runOnHost(
			client,
			"bash",
			`${HELPERS_AS_USER}${awsConfig}\n${identity}\n${prune}\ntrue\n`,
		);
		// A file that can't be written there must not stop the tokens.
		await bringCredentials(host, client).catch((error: unknown) =>
			console.warn(
				`[remote-host] files and env vars for ${host.name ?? "the host"}:`,
				error instanceof Error ? error.message : String(error),
			),
		);
		// The phone server there, for the phone with this computer asleep.
		const { syncPhoneHost } = await import("./phone-host-sync");
		await syncPhoneHost(host, client);
	} catch (error) {
		throw new Error(
			`Couldn't send the tokens to the host: ${error instanceof Error ? error.message : String(error)}. ${adminHint(host)}`,
		);
	} finally {
		// Agent to agent: the other Odin users here are my teammates - even when a step above failed.
		await syncHostTeam(host, client).catch((error: unknown) =>
			console.warn(
				`[agent-talk] teammates on ${host.name ?? host.instanceId}:`,
				error instanceof Error ? error.message : String(error),
			),
		);
		client.end();
	}
	return keptConnectors(tokens);
}

/**
 * The files and env vars the user listed in Settings (local-credentials),
 * copied into the host user's own home, mode 0600. Nothing when none were
 * ever listed; an emptied env list removes the env file there. Names what is
 * missing here in the log, never a value.
 */
export async function bringCredentials(
	host: { bringFiles?: string[]; bringEnv?: string[]; name?: string },
	client: Client,
): Promise<void> {
	if (!host.bringFiles && !host.bringEnv) return;
	const env = host.bringEnv?.length
		? { ...process.env, ...(await getShellEnvironment().catch(() => ({}))) }
		: {};
	const { payload, missing } = await credentialsPayload(
		host.bringFiles ?? [],
		host.bringEnv ?? [],
		env,
	);
	if (missing.length)
		console.warn(
			`[remote-host] not on this computer, so not sent to ${host.name ?? "the host"}: ${missing.join(", ")}`,
		);
	await runOnHost(
		client,
		`python3 -c ${sh(WRITE_CREDENTIALS_PY)}`,
		JSON.stringify(payload),
	);
}

/**
 * Puts the host's own sign-in for one of Claude Code's connectors
 * (mcp-host-login) in its Claude Code credentials, where its Claude Code
 * refreshes it from then on. This computer keeps no copy.
 */
export async function pushHostMcpSignIn(
	host: Host,
	key: string,
	entry: Record<string, unknown>,
): Promise<void> {
	const client = await host.connect();
	try {
		await runOnHost(
			client,
			`python3 -c ${sh(MERGE_MCP_SIGN_INS_PY)}`,
			JSON.stringify({ [key]: entry }),
		);
	} catch (error) {
		throw new Error(
			`Couldn't send the sign-in to the host: ${error instanceof Error ? error.message : String(error)}. ${adminHint(host)}`,
		);
	} finally {
		client.end();
	}
}

/**
 * Sends the host its own Jira or Notion sign-in (from a consent flow run for
 * the host), which its service refreshes from then on. This computer keeps
 * no copy.
 */
export async function pushHostOwnPair(
	host: Host,
	service: "jira" | "notion",
	pair: HostJiraPair | HostNotionPair,
): Promise<void> {
	const client = await host.connect();
	try {
		await ensureHostService(host, client, false);
		await runOnHost(
			client,
			postToServiceScript(`/${service}-pair`),
			JSON.stringify(pair),
		);
	} catch (error) {
		throw new Error(
			`Couldn't send the ${service === "jira" ? "Jira" : "Notion"} sign-in to the host: ${error instanceof Error ? error.message : String(error)}. ${adminHint(host)}`,
		);
	} finally {
		client.end();
	}
}

/**
 * Sends the host its own GitHub sign-in for `login`: the pair from the device
 * flow run for it (github-host-login), which the service refreshes from then
 * on. This computer keeps no copy: the refresh token rotates on every use,
 * and two holders would sign each other out.
 */
export async function pushHostGithubPair(
	host: Host,
	login: string,
	pair: HostGithubPair,
): Promise<void> {
	hostGithubLoginFile(login);
	const client = await host.connect();
	try {
		await ensureHostService(host, client, false);
		await runOnHost(
			client,
			postToServiceScript(`/github-pair?login=${login.toLowerCase()}`),
			JSON.stringify(pair),
		);
		await runOnHost(client, "bash", HELPERS_AS_USER);
	} catch (error) {
		throw new Error(
			`Couldn't send the sign-in to the host: ${error instanceof Error ? error.message : String(error)}. ${adminHint(host)}`,
		);
	} finally {
		client.end();
	}
}
