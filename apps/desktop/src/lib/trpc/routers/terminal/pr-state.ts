import { access } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { feedFile } from "main/lib/claude-sessions/lines";
import { githubAccountTokens } from "main/lib/github-token";
import { execWithShellEnv } from "../workspaces/utils/shell-env";
import { ghOverHttp, PR_STATE_FIELDS } from "./gh-http";

/**
 * Odin fork: has this PR shipped, and is its CI done? The brief lists the PRs a
 * session opened, and the next two questions are always which of them got
 * merged and whether the bots have finished arguing about the rest.
 */

export type PullRequestState = "OPEN" | "MERGED" | "CLOSED";

export interface PullRequestStatus {
	state: PullRequestState;
	/** Open but not ready for review - the brief says "draft", not "open". */
	isDraft: boolean;
	/** GitHub's review decision is APPROVED: all that's left is the merge click. */
	approved: boolean;
	/** Checks still running, by name - "Cursor Bugbot" is the one you're waiting on. */
	pending: string[];
	/**
	 * Checks that only move when a person acts, by name. A Terrateam apply sits at
	 * PENDING from the moment its plan lands until someone comments `terrateam
	 * apply`, so counting it as running reads as stuck CI.
	 */
	awaiting: string[];
	/** Checks that failed, by name. */
	failed: string[];
	/** Checks that came back green. Skipped ones aren't counted either way. */
	passed: number;
	/**
	 * GitHub says the branch conflicts with its base. False while GitHub is
	 * still working that out (UNKNOWN), so nothing flashes up and away.
	 */
	conflicting: boolean;
	/** The branch the PR merges into - "main". */
	base: string | null;
	/** The PR author's login. */
	author: string | null;
	/**
	 * Opened by one of the logged-in gh accounts. A teammate's PR the session only
	 * linked is context, not its output. Null when either side is unknown.
	 */
	mine: boolean | null;
	/** What the PR does: its title, for the link's hover. */
	title: string | null;
	/** The description's first paragraph, plain text, clipped. */
	summary: string | null;
	/** The head commit the checks ran on: one CI run per push. */
	headSha?: string | null;
	/** When the newest failed check finished (ISO), null while none has. */
	failedAt?: string | null;
	/** The base branch's commit as GitHub has it: a new one can change a conflict. */
	baseSha?: string | null;
	/** The PR's branch: a session that pushed to it is working on the PR. */
	headRef?: string | null;
	/** When it was opened and, once it is, merged (ISO): the chat link's hover. */
	createdAt?: string | null;
	mergedAt?: string | null;
}

/** Injectable so the retry below is testable without a GitHub account. */
export type GhExec = (
	args: string[],
	env?: Record<string, string>,
) => Promise<{ stdout: string }>;

const TOKEN_MS = 5 * 60_000;
let active: { at: number; token: Promise<string | null> } | null = null;

/** The active gh account's token, kept for a few minutes: gh reads the keychain. */
function activeToken(): Promise<string | null> {
	if (active && Date.now() - active.at < TOKEN_MS) return active.token;
	const token = execWithShellEnv("gh", [
		"auth",
		"token",
		"--hostname",
		"github.com",
	]).then(
		({ stdout }) => stdout.trim() || null,
		() => null,
	);
	active = { at: Date.now(), token };
	return token;
}

/** gh as a process only for what ghOverHttp can't answer. */
const gh: GhExec = async (args, env) => {
	try {
		const answer = await ghOverHttp(args, async () =>
			env ? (env.GH_TOKEN ?? null) : activeToken(),
		);
		if (answer) return answer;
	} catch (error) {
		// Signed out or switched since: ask gh for its token again next time.
		if (!env && error instanceof Error && error.message.startsWith("HTTP 401"))
			active = null;
		throw error;
	}
	return execWithShellEnv("gh", args, { env });
};

/** `✓ Logged in to github.com account NAME (keyring)` - one per account. */
const ACCOUNT = /Logged in to \S+ account (\S+)/g;

/**
 * One rollup entry. GitHub mixes two shapes here: Actions jobs (`CheckRun`,
 * still running until `status` is COMPLETED) and the older commit statuses
 * (`StatusContext`, which only ever has a `state`). Bots land as either.
 */
interface RollupEntry {
	name?: string;
	context?: string;
	status?: string;
	conclusion?: string;
	state?: string;
	workflowName?: string;
	startedAt?: string;
	completedAt?: string;
}

/**
 * The rollup keeps every run of a check, so a re-run that went green still
 * lists the runs that failed before it. Only the newest run per check counts.
 */
function latestRuns(entries: RollupEntry[]): RollupEntry[] {
	const latest = new Map<string, RollupEntry>();
	for (const entry of entries) {
		const key = `${entry.workflowName ?? ""}/${entry.name ?? entry.context}`;
		const seen = latest.get(key);
		if (!seen || (entry.startedAt ?? "") >= (seen.startedAt ?? "")) {
			latest.set(key, entry);
		}
	}
	return [...latest.values()];
}

const MANUAL_GATE = /^terrateam apply\b/;

const FAILED = new Set([
	"FAILURE",
	"ERROR",
	"TIMED_OUT",
	"CANCELLED",
	"ACTION_REQUIRED",
	"STARTUP_FAILURE",
]);

const SUMMARY_MAX = 280;

/**
 * The opening paragraph of a PR description, minus markdown headings and
 * emphasis - the hover is plain text. Odin's PRs lead with what changed.
 */
export function firstParagraph(body: string): string | null {
	for (const block of body.split(/\n\s*\n/)) {
		const text = block
			.split("\n")
			.filter((line) => !/^\s*#/.test(line))
			.join("\n")
			.replace(/\*\*|__|`/g, "")
			.trim();
		if (!text) continue;
		return text.length > SUMMARY_MAX
			? `${text.slice(0, SUMMARY_MAX).trimEnd()}…`
			: text;
	}
	return null;
}

/**
 * Whether a PR is approved. GitHub's review decision says so when the repo
 * requires a review. A repo that requires none has no decision (null) even
 * after someone approves: then a reviewer's latest approval counts, a bot's or
 * an app's too, as long as nobody's latest review asks for changes.
 */
export function approvedBy(
	decision: string | null | undefined,
	reviews: { login?: string; state?: string }[],
): boolean {
	if (decision) return decision === "APPROVED";
	const latest = new Map<string, string>();
	for (const { login, state } of reviews)
		if (login && (state === "APPROVED" || state === "CHANGES_REQUESTED"))
			latest.set(login, state);
	const states = [...latest.values()];
	return states.includes("APPROVED") && !states.includes("CHANGES_REQUESTED");
}

/** `gh pr view --json` shape; the REST fallback is mapped onto it. */
interface PrJson {
	state?: string;
	isDraft?: boolean;
	reviewDecision?: string | null;
	latestReviews?: { author?: { login?: string } | null; state?: string }[];
	statusCheckRollup?: RollupEntry[] | null;
	mergeable?: string | null;
	mergeStateStatus?: string | null;
	baseRefName?: string | null;
	author?: { login?: string } | null;
	title?: string;
	body?: string;
	headRefOid?: string;
	baseRefOid?: string;
	headRefName?: string;
	createdAt?: string;
	mergedAt?: string | null;
}

function status(stdout: string): PullRequestStatus | null {
	return statusOf(JSON.parse(stdout) as PrJson);
}

function statusOf(pr: PrJson): PullRequestStatus | null {
	if (pr.state !== "OPEN" && pr.state !== "MERGED" && pr.state !== "CLOSED") {
		return null;
	}
	const out: PullRequestStatus = {
		state: pr.state,
		isDraft: pr.isDraft === true,
		approved: approvedBy(
			pr.reviewDecision,
			(pr.latestReviews ?? []).map((r) => ({
				login: r.author?.login,
				state: r.state,
			})),
		),
		pending: [],
		awaiting: [],
		failed: [],
		passed: 0,
		conflicting:
			pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY",
		base: pr.baseRefName || null,
		author: pr.author?.login ?? null,
		mine: null,
		title: pr.title || null,
		summary: firstParagraph(pr.body ?? ""),
		headSha: pr.headRefOid || null,
		failedAt: null,
		baseSha: pr.baseRefOid || null,
		headRef: pr.headRefName || null,
		createdAt: pr.createdAt || null,
		mergedAt: pr.mergedAt || null,
	};
	for (const entry of latestRuns(pr.statusCheckRollup ?? [])) {
		const name = entry.name ?? entry.context ?? "check";
		// A CheckRun carries `status`; a StatusContext only `state`. Anything not
		// finished is still in flight - that's the bit worth showing live.
		const done = entry.status ? entry.status === "COMPLETED" : true;
		const result = entry.conclusion ?? entry.state ?? "";
		if (result === "PENDING" && MANUAL_GATE.test(name)) {
			out.awaiting.push(name);
		} else if (!done || result === "PENDING" || result === "EXPECTED") {
			out.pending.push(name);
		} else if (FAILED.has(result)) {
			out.failed.push(name);
			const at = entry.completedAt ?? entry.startedAt ?? null;
			if (at && at > (out.failedAt ?? "")) out.failedAt = at;
		} else if (result === "SUCCESS") {
			out.passed += 1;
		}
		// SKIPPED / NEUTRAL: didn't run, didn't fail. Counting them as green
		// inflates "12 checks passed" on repos that skip half their matrix.
	}
	return out;
}

/**
 * The token that last read each owner's repos, by gh runner. Without it every
 * poll of a PR the active account can't see spawned a failing `gh` first, and
 * a spawn from Odin's main process can hold it for a second on a busy Mac.
 */
const tokenByOwner = new WeakMap<GhExec, Map<string, string>>();

/**
 * GitHub can't be reached at all: no network, DNS, a proxy or firewall cutting
 * the connection, a timeout. Another account can't do better, so the fallback
 * stops there instead of spawning a dozen more gh (and keychain) processes.
 */
const OFFLINE =
	/error connecting to|could not resolve host|timed? ?out|i\/o timeout|connection (refused|reset)|network is unreachable|no such host|ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|TLS handshake/i;

export function isOffline(error: unknown): boolean {
	const stderr =
		error && typeof error === "object" && "stderr" in error
			? String((error as { stderr?: unknown }).stderr ?? "")
			: "";
	const message = error instanceof Error ? error.message : String(error);
	return OFFLINE.test(`${stderr}\n${message}`);
}

/**
 * Each logged-in gh account's token. `gh auth status` and every `gh auth token`
 * read the keychain, and a busy board asked for them on every missed poll, so
 * Odin's own gh keeps the list for a few minutes.
 */
let defaultTokens: { at: number; tokens: Promise<string[]> } | null = null;

function accountTokens(exec: GhExec): Promise<string[]> {
	if (exec === gh && defaultTokens && Date.now() - defaultTokens.at < TOKEN_MS)
		return defaultTokens.tokens;
	const tokens = (async () => {
		const { stdout } = await exec(["auth", "status"]);
		const out: string[] = [];
		for (const [, account] of stdout.matchAll(ACCOUNT)) {
			try {
				const { stdout: token } = await exec([
					"auth",
					"token",
					"--user",
					account,
				]);
				if (token.trim()) out.push(token.trim());
			} catch {
				// This account's keychain entry is gone: the others may still work.
			}
		}
		return out;
	})().catch(() => [] as string[]);
	if (exec === gh) {
		const entry = { at: Date.now(), tokens };
		defaultTokens = entry;
		// Nothing found is not worth keeping: gh may be signing in right now.
		void tokens.then((found) => {
			if (!found.length && defaultTokens === entry) defaultTokens = null;
		});
	}
	return tokens;
}
const OWNER = /github\.com\/([\w.-]+)\/|(?:^|\s)repos\/([\w.-]+)\//;

/**
 * `gh` talks to github.com as its *active* account, so a repo only a second
 * logged-in account can see 404s - a work org while the personal account is
 * active, or the reverse. The owner in the url doesn't name the account that
 * can read it (`acme/...` is read by `dan-acme`), so on a
 * miss try each of Odin's own GitHub connections (Settings > Connections can
 * hold a work and a personal account), then each logged-in gh account's token
 * in turn. The connections matter when gh's keyring token for the right
 * account has gone bad. Null when none of them can (no gh, no access, deleted
 * repo).
 */
export async function ghAsAnyAccount<T>(
	args: string[],
	parse: (stdout: string) => T,
	exec: GhExec = gh,
	connections: () => Promise<string[]> = exec === gh
		? async () => (await githubAccountTokens()).map((a) => a.token)
		: async () => [],
	/** Each account's failure as it happens, for a caller that reports why. */
	onError?: (error: unknown) => void,
): Promise<T | null> {
	const owner = args.join(" ").match(OWNER)?.slice(1).find(Boolean);
	const remembered = tokenByOwner.get(exec) ?? new Map<string, string>();
	tokenByOwner.set(exec, remembered);
	const known = owner ? remembered.get(owner) : undefined;
	if (known) {
		try {
			return parse((await exec(args, { GH_TOKEN: known })).stdout);
		} catch (error) {
			onError?.(error);
			if (isOffline(error)) return null;
			// Revoked or rotated: look again from the top.
			if (owner) remembered.delete(owner);
		}
	}
	const found = (token: string) => {
		if (owner) remembered.set(owner, token);
	};
	try {
		return parse((await exec(args)).stdout);
	} catch (error) {
		onError?.(error);
		if (isOffline(error)) return null;
		// Fall through to the connections and the other accounts.
	}
	for (const token of await connections().catch(() => [])) {
		if (token === known) continue;
		try {
			const out = parse((await exec(args, { GH_TOKEN: token })).stdout);
			found(token);
			return out;
		} catch (error) {
			// Not this connection's repo either.
			onError?.(error);
		}
	}
	for (const token of await accountTokens(exec)) {
		try {
			const out = parse((await exec(args, { GH_TOKEN: token })).stdout);
			found(token);
			return out;
		} catch (error) {
			// Not this account's repo either.
			onError?.(error);
			if (isOffline(error)) return null;
		}
	}
	return null;
}

/**
 * What gh said when a call failed: its first stderr line minus the icon, else
 * the error's own message (gh missing altogether).
 */
function ghSaid(error: unknown): string {
	const stderr =
		error && typeof error === "object" && "stderr" in error
			? String((error as { stderr?: unknown }).stderr ?? "")
			: "";
	const line = stderr.split("\n").find((l) => l.trim());
	if (line) return line.trim().replace(/^[!✓✗X-]\s+/, "");
	return error instanceof Error ? error.message : String(error);
}

/** An account that can't see the repo at all, as GitHub and gh put it. */
const NOT_FOUND = /could not resolve|not found|\b404\b/i;

/**
 * `gh pr close` on the PR, as whichever account can. The brief's right-click
 * closes a PR a session opened that you've decided against - a duplicate, a
 * second take on the same change - without a trip to the browser. The branch
 * stays: the worktree sweep removes its checkout once the PR is closed, and it
 * is the way back if you reopen. When no account could, the error is gh's own
 * line - from the account that sees the PR ("can't be closed because it was
 * already merged", no write access), not another account's not-found.
 */
export async function closePullRequest(
	url: string,
	exec: GhExec = gh,
): Promise<{ closed: true } | { closed: false; error: string }> {
	sharedStates.delete(url);
	const errors: string[] = [];
	const closed = await ghAsAnyAccount(
		["pr", "close", url],
		() => true,
		exec,
		undefined,
		(error) => errors.push(ghSaid(error)),
	);
	if (closed) return { closed: true };
	return {
		closed: false,
		error:
			errors.find((error) => !NOT_FOUND.test(error)) ??
			errors[0] ??
			"gh is not signed in to an account that can see it",
	};
}

let defaultAccounts: Promise<Set<string>> | null = null;

/** Every logged-in gh login. Empty when gh can't say. */
function loggedInAccounts(exec: GhExec): Promise<Set<string>> {
	if (exec === gh && defaultAccounts) return defaultAccounts;
	const accounts = exec(["auth", "status"]).then(
		({ stdout }) => new Set([...stdout.matchAll(ACCOUNT)].map(([, a]) => a)),
		() => new Set<string>(),
	);
	if (exec === gh) {
		defaultAccounts = accounts.then((found) => {
			if (!found.size) defaultAccounts = null;
			return found;
		});
	}
	return accounts;
}

interface RestPull {
	state?: string;
	merged?: boolean;
	created_at?: string;
	merged_at?: string | null;
	draft?: boolean;
	title?: string;
	body?: string | null;
	user?: { login?: string } | null;
	head?: { sha?: string; ref?: string };
	base?: { ref?: string; sha?: string };
	mergeable_state?: string;
}

interface RestCheckRun {
	name?: string;
	status?: string;
	conclusion?: string | null;
	started_at?: string | null;
	completed_at?: string | null;
}

/**
 * The same status from the REST API, when `gh pr view` fails. That one is
 * GraphQL, whose hourly quota is shared with every tool on the account, and
 * GitHub answers "API rate limit already exceeded" until it resets; REST has a
 * quota of its own. Two calls: the PR, then its head's check runs.
 */
async function restPullRequest(
	url: string,
	exec: GhExec,
): Promise<PullRequestStatus | null> {
	const [, owner, name, number] = PR_PARTS.exec(url) ?? [];
	if (!number) return null;
	const pull = await ghAsAnyAccount(
		["api", `repos/${owner}/${name}/pulls/${number}`],
		(stdout) => JSON.parse(stdout) as RestPull,
		exec,
	);
	if (!pull) return null;
	const runs = pull.head?.sha
		? await ghAsAnyAccount(
				[
					"api",
					`repos/${owner}/${name}/commits/${pull.head.sha}/check-runs?per_page=100`,
				],
				(stdout) =>
					(JSON.parse(stdout) as { check_runs?: RestCheckRun[] }).check_runs ??
					[],
				exec,
			)
		: [];
	return statusOf({
		state: pull.merged_at ? "MERGED" : pull.state?.toUpperCase(),
		isDraft: pull.draft,
		reviewDecision: null,
		mergeStateStatus: pull.mergeable_state?.toUpperCase(),
		baseRefName: pull.base?.ref,
		statusCheckRollup: (runs ?? []).map((run) => ({
			name: run.name,
			status: run.status?.toUpperCase(),
			conclusion: run.conclusion?.toUpperCase(),
			startedAt: run.started_at ?? undefined,
			completedAt: run.completed_at ?? undefined,
		})),
		author: { login: pull.user?.login },
		title: pull.title,
		body: pull.body ?? "",
		headRefOid: pull.head?.sha,
		baseRefOid: pull.base?.sha,
		headRefName: pull.head?.ref,
		createdAt: pull.created_at,
		mergedAt: pull.merged_at,
	});
}

/** Null when no logged-in account can see the PR; the panel shows no label. */
export async function pullRequestState(
	url: string,
	exec: GhExec = gh,
): Promise<PullRequestStatus | null> {
	const pr =
		(await ghAsAnyAccount(
			["pr", "view", url, "--json", PR_STATE_FIELDS],
			status,
			exec,
		)) ?? (await restPullRequest(url, exec));
	if (!pr?.author) return pr;
	const accounts = await loggedInAccounts(exec);
	return { ...pr, mine: accounts.size ? accounts.has(pr.author) : null };
}

/**
 * pullRequestState shared for a short while. The board, the brief, the chat
 * drawer and the diff view each poll the same PRs once a minute, per card, and
 * every call was one or more `gh` processes. Callers within this window share
 * one answer, including one still in flight. closePullRequest drops its url.
 */
const STATE_SHARE_MS = 20_000;
/**
 * No account could answer: offline, or a PR nobody here can see. Asking again
 * every poll spawned the whole account fallback for every PR on the board, so
 * that answer is kept for a few minutes instead.
 */
const MISS_SHARE_MS = 3 * 60_000;
/**
 * gh processes for PR states at once. Coming back to Odin resumes every card's
 * poll together, and each lookup is one to several gh processes.
 */
const MAX_LOOKUPS = 4;
let lookups = 0;
const waiting: Array<() => void> = [];

async function limited<T>(run: () => Promise<T>): Promise<T> {
	if (lookups >= MAX_LOOKUPS)
		await new Promise<void>((resolve) => waiting.push(resolve));
	lookups += 1;
	try {
		return await run();
	} finally {
		lookups -= 1;
		waiting.shift()?.();
	}
}
const sharedStates = new Map<
	string,
	{ at: number; state: Promise<PullRequestStatus | null>; miss?: boolean }
>();

export function sharedPullRequestState(
	url: string,
): Promise<PullRequestStatus | null> {
	const hit = sharedStates.get(url);
	if (hit && Date.now() - hit.at < (hit.miss ? MISS_SHARE_MS : STATE_SHARE_MS))
		return hit.state;
	const state = limited(() => pullRequestState(url));
	const entry: { at: number; state: typeof state; miss?: boolean } = {
		at: Date.now(),
		state,
	};
	sharedStates.set(url, entry);
	void state.then(
		(status) => {
			// Timed from the answer, not the ask: a queued lookup can wait a while.
			if (status === null) Object.assign(entry, { miss: true, at: Date.now() });
		},
		() => {},
	);
	// A failed lookup is not shared: the next poll asks again.
	state.catch(() => {
		if (sharedStates.get(url)?.state === state) sharedStates.delete(url);
	});
	return state;
}

const PR_PARTS = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/;
const RECHECK_MS = 10 * 60_000;
const merges = new Map<string, { at: number; author: string | null }>();
const checkedAt = new Map<string, number>();
/** Urls a lookup is already asking about, so a second call doesn't ask again. */
const asking = new Set<string>();

/**
 * Your merged PRs among `urls`, each with when it merged. Insights asks about
 * every PR a session opened, hundreds of them, so it's one GraphQL call per
 * repo (100 PRs a call) rather than a `gh pr view` each. A merge is final: a
 * merged url is never asked about again, the rest at most every ten minutes. A
 * repo no logged-in account can read counts as unmerged - only a confirmed
 * merge ships. "Yours" = authored by a logged-in gh account; a teammate's PR a
 * session pushed to isn't. When gh can't name the accounts, nothing is dropped.
 * With `budgetMs`, it answers from what is known by then and the lookups go on
 * in the background, so a slow or rate-limited GitHub can't hold the caller.
 */
export async function mergedPullRequests(
	urls: string[],
	exec: GhExec = gh,
	budgetMs?: number,
): Promise<Map<string, number>> {
	const now = Date.now();
	const byRepo = new Map<string, Map<number, string>>();
	for (const url of new Set(urls)) {
		if (
			merges.has(url) ||
			asking.has(url) ||
			now - (checkedAt.get(url) ?? 0) < RECHECK_MS
		)
			continue;
		const [, owner, name, number] = PR_PARTS.exec(url) ?? [];
		if (!number) continue;
		const repo = `${owner}/${name}`;
		if (!byRepo.has(repo)) byRepo.set(repo, new Map());
		byRepo.get(repo)?.set(Number(number), url);
		asking.add(url);
	}
	type Found = {
		merged?: boolean;
		mergedAt?: string | null;
		author?: { login?: string } | null;
	};
	const asks: Promise<void>[] = [];
	for (const [repo, prs] of byRepo) {
		const [owner, name] = repo.split("/");
		const numbers = [...prs.keys()];
		for (let at = 0; at < numbers.length; at += 100) {
			const chunk = numbers.slice(at, at + 100);
			const fields = chunk
				.map(
					(n) =>
						`p${n}: pullRequest(number: ${n}) { merged mergedAt author { login } }`,
				)
				.join(" ");
			const query = `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${fields} } }`;
			asks.push(
				ghAsAnyAccount(
					["api", "graphql", "-f", `query=${query}`],
					(stdout) =>
						(
							JSON.parse(stdout) as {
								data: { repository: Record<string, Found> };
							}
						).data.repository,
					exec,
				)
					.then(async (graphqlFound) => {
						const found =
							graphqlFound ?? (await restMerges(owner, name, chunk, exec));
						for (const n of chunk) {
							const url = prs.get(n) as string;
							const pr = found?.[`p${n}`];
							const mergedAt = pr?.merged && Date.parse(pr.mergedAt ?? "");
							if (mergedAt)
								merges.set(url, {
									at: mergedAt,
									author: pr?.author?.login ?? null,
								});
							else checkedAt.set(url, now);
						}
					})
					.catch((error) => {
						for (const n of chunk) checkedAt.set(prs.get(n) as string, now);
						console.warn("[pr-state] merge lookup failed:", error);
					})
					.finally(() => {
						for (const n of chunk) asking.delete(prs.get(n) as string);
					}),
			);
		}
	}
	const deadline =
		budgetMs === undefined
			? null
			: new Promise<null>((done) => setTimeout(done, budgetMs, null));
	await Promise.race([Promise.all(asks), ...(deadline ? [deadline] : [])]);
	const accounts =
		(await Promise.race([
			loggedInAccounts(exec),
			...(deadline ? [deadline] : []),
		])) ?? new Set<string>();
	const mine = new Map<string, number>();
	for (const url of urls) {
		const merge = merges.get(url);
		if (
			merge &&
			(!accounts.size || (merge.author && accounts.has(merge.author)))
		)
			mine.set(url, merge.at);
	}
	return mine;
}

/**
 * The merge facts mergedPullRequests asks GraphQL for, from REST instead, when
 * GraphQL fails - most often its hourly quota, which every tool on the account
 * shares; REST has its own. One call per PR, ten at a time, only on that path.
 */
async function restMerges(
	owner: string,
	name: string,
	numbers: number[],
	exec: GhExec,
): Promise<Record<
	string,
	{
		merged?: boolean;
		mergedAt?: string | null;
		author?: { login?: string } | null;
	}
> | null> {
	const found: Record<
		string,
		{
			merged?: boolean;
			mergedAt?: string | null;
			author?: { login?: string } | null;
		}
	> = {};
	for (let at = 0; at < numbers.length; at += 10) {
		await Promise.all(
			numbers.slice(at, at + 10).map(async (n) => {
				const pull = await ghAsAnyAccount(
					["api", `repos/${owner}/${name}/pulls/${n}`],
					(stdout) => JSON.parse(stdout) as RestPull,
					exec,
				);
				if (pull)
					found[`p${n}`] = {
						merged: pull.merged ?? Boolean(pull.merged_at),
						mergedAt: pull.merged_at ?? null,
						author: pull.user ?? null,
					};
			}),
		);
	}
	return Object.keys(found).length ? found : null;
}

async function restHeadRef(url: string, exec: GhExec): Promise<string | null> {
	const [, owner, name, number] = PR_PARTS.exec(url) ?? [];
	if (!number) return null;
	return ghAsAnyAccount(
		["api", `repos/${owner}/${name}/pulls/${number}`, "--jq", ".head.ref"],
		(stdout) => stdout.trim(),
		exec,
	);
}

/** The checkout in `git worktree list --porcelain` that has `branch` checked out. */
export function worktreeHolding(
	porcelain: string,
	branch: string,
): string | null {
	for (const block of porcelain.split("\n\n")) {
		const lines = block.split("\n");
		if (lines.includes(`branch refs/heads/${branch}`)) {
			return lines[0]?.replace(/^worktree /, "") || null;
		}
	}
	return null;
}

/** One of a session's PRs, and the checkout that has its branch. */
export interface PullRequestCheckout {
	url: string;
	number: number;
	/** The GitHub repo name, from the url. */
	repo: string;
	worktree: string;
	/** The clone itself rather than one of its `git worktree add`s. */
	isMain: boolean;
}

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/pull\/(\d+)/g;

/** `git worktree list --porcelain` for the repo holding `dir`; "" outside one. */
async function worktreeList(dir: string): Promise<string> {
	try {
		return (
			await execWithShellEnv("git", [
				"-C",
				dir,
				"worktree",
				"list",
				"--porcelain",
			])
		).stdout;
	} catch {
		return "";
	}
}

/** git lists the main checkout first, always. */
const mainCheckout = (porcelain: string) =>
	/^worktree (.+)$/m.exec(porcelain)?.[1] ?? null;

/**
 * A checkout named like the PR's repo isn't necessarily its clone: a worktree
 * of another repo can share the name (k8s-app-layer/.worktrees/acme-mcp),
 * and picking it lists the wrong repo's worktrees, so the PR's branch is never
 * found. No origin to compare means no way to tell - keep it.
 */
async function originIs(dir: string, repo: string): Promise<boolean> {
	try {
		const { stdout } = await execWithShellEnv("git", [
			"-C",
			dir,
			"remote",
			"get-url",
			"origin",
		]);
		return (
			stdout
				.trim()
				.replace(/\.git$/, "")
				.split(/[/:]/)
				.pop() === repo
		);
	} catch {
		return true;
	}
}

const GIT_DIR_PROBE_TIMEOUT_MS = 1500;

/**
 * Whether `dir` holds a `.git`, without ever stalling the main process. The
 * candidates come from transcript text, so one can be a UNC path (`//host/x`
 * reads as one on Windows) or a dead network drive, and a sync `existsSync` on
 * those blocks for the ~21s connect timeout. UNC paths are skipped, and the
 * probe is async and gives up after a short timeout, treating that as absent.
 */
async function gitDirExists(dir: string): Promise<boolean> {
	if (process.platform === "win32" && /^[\\/]{2}/.test(dir)) return false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<false>((resolve) => {
		timer = setTimeout(() => resolve(false), GIT_DIR_PROBE_TIMEOUT_MS);
	});
	const probe = access(join(dir, ".git")).then(
		() => true,
		() => false,
	);
	try {
		return await Promise.race([probe, timeout]);
	} finally {
		clearTimeout(timer);
	}
}

const URL_IN_TEXT = /\b[a-z][a-z\d+.-]*:\/\/[^\s"'\\<>`)\]]*/gi;

/**
 * `text` with its URLs blanked. A URL is not a path, but `https://host/o/repo`
 * contains `//host/o/repo`, which Windows reads as a UNC path and probes over SMB.
 */
export const withoutUrls = (text: string) => text.replace(URL_IN_TEXT, " ");

/** Absolute paths in `prose` (see `withoutUrls`) that end in a directory named `repo`. */
export function dirsNamed(prose: string, repo: string): string[] {
	return [
		...prose.matchAll(
			new RegExp(
				`(/[\\w./-]*?/${repo.replace(/[.]/g, "\\.")})(?=[/"'\\s\\\\]|$)`,
				"g",
			),
		),
	].map((match) => match[1]);
}

/** `text` on its own: a regex match is a view that keeps its whole source in memory. */
const detached = (text: string) => Buffer.from(text).toString();

/** The PRs a transcript links, the one named last first. */
async function linkedPullRequests(
	transcriptPath: string,
): Promise<{ url: string; repo: string; number: number }[]> {
	const urls = new Set<string>();
	await feedFile(transcriptPath, [
		{
			line(raw) {
				for (const match of raw.matchAll(PR_URL)) {
					const url = detached(match[0]);
					urls.delete(url);
					urls.add(url);
				}
			},
		},
	]);
	return [...urls].reverse().map((url) => {
		const [, repo, number] = [...url.matchAll(PR_URL)][0];
		return { url, repo, number: Number(number) };
	});
}

/** For each of `repos`, the directories of that name a transcript mentions. */
async function mentionedDirs(
	transcriptPath: string,
	repos: Iterable<string>,
): Promise<Map<string, Set<string>>> {
	const dirs = new Map([...repos].map((repo) => [repo, new Set<string>()]));
	await feedFile(transcriptPath, [
		{
			line(raw) {
				const prose = withoutUrls(raw);
				for (const [repo, found] of dirs)
					for (const dir of dirsNamed(prose, repo)) found.add(detached(dir));
			},
		},
	]);
	return dirs;
}

/**
 * Where a session's PRs live on disk: for each PR it linked, the checkout that
 * has the PR's branch. The transcript's cwds can't say - Claude Code resets
 * its shell to the launch dir after every command and agents reach worktrees
 * with `git -C` - but a PR names its branch exactly. A PR in another repo is
 * found through that repo's clone: a sibling of `checkout`'s clone (~/dev/acme/*
 * sit together), else a path the transcript mentions. Newest first; a PR with
 * no checkout (worktree removed, repo not cloned) drops out.
 *
 * Takes the transcript's path, not its text: every board card asks at launch,
 * and holding each whole transcript while `gh` answered ran main out of heap.
 */
export async function pullRequestWorktrees(
	transcriptPath: string,
	checkout: string,
	exec: GhExec = gh,
): Promise<PullRequestCheckout[]> {
	const linked = (await linkedPullRequests(transcriptPath)).slice(0, 8);
	if (!linked.length) return [];

	const lists = new Map<string, Promise<string>>();
	const listOf = (dir: string) => {
		if (!lists.has(dir)) lists.set(dir, worktreeList(dir));
		return lists.get(dir) as Promise<string>;
	};
	const home = mainCheckout(await listOf(checkout)) ?? checkout;
	// Scanning a long transcript for paths is the slow part: only when the
	// sibling clone isn't it, and once per transcript for all its repos.
	let mentioned: ReturnType<typeof mentionedDirs> | undefined;
	const findClone = async (repo: string): Promise<string | null> => {
		if (basename(home) === repo) return home;
		const sibling = join(dirname(home), repo);
		if ((await gitDirExists(sibling)) && (await originIs(sibling, repo)))
			return sibling;
		mentioned ??= mentionedDirs(
			transcriptPath,
			linked.map((pr) => pr.repo),
		);
		for (const dir of (await mentioned).get(repo) ?? []) {
			if (dir === sibling) continue;
			if ((await gitDirExists(dir)) && (await originIs(dir, repo))) {
				return dir;
			}
		}
		return null;
	};
	const clones = new Map<string, Promise<string | null>>();
	const cloneOf = (repo: string) => {
		if (!clones.has(repo)) clones.set(repo, findClone(repo));
		return clones.get(repo) as Promise<string | null>;
	};

	const found = await Promise.all(
		linked.map(async ({ url, repo, number }) => {
			const clone = await cloneOf(repo);
			if (!clone) return null;
			const branch =
				(await ghAsAnyAccount(
					["pr", "view", url, "--json", "headRefName", "-q", ".headRefName"],
					(stdout) => stdout.trim(),
					exec,
				)) ||
				// `gh pr view` is GraphQL; REST has its own quota.
				(await restHeadRef(url, exec));
			if (!branch) return null;
			const list = await listOf(clone);
			const worktree = worktreeHolding(list, branch);
			return worktree
				? {
						url,
						number,
						repo,
						worktree,
						isMain: worktree === mainCheckout(list),
					}
				: null;
		}),
	);
	return found.filter((pr): pr is PullRequestCheckout => pr !== null);
}
