import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	approvedBy,
	closePullRequest,
	dirsNamed,
	firstParagraph,
	type GhExec,
	ghAsAnyAccount,
	mergedPullRequests,
	pullRequestState,
	pullRequestWorktrees,
	withoutUrls,
	worktreeHolding,
} from "./pr-state";

const URL = "https://github.com/acme/web-server/pull/6409";

const STATUS = `github.com
  ✓ Logged in to github.com account danlinenberg (keyring)
  - Active account: true
  ✓ Logged in to github.com account dan-acme (keyring)
  - Active account: false
`;

describe("pullRequestState", () => {
	test("reads the state the active account can see", async () => {
		const exec: GhExec = async () => ({
			stdout:
				'{"state":"MERGED","reviewDecision":"APPROVED","statusCheckRollup":[]}',
		});
		expect(await pullRequestState(URL, exec)).toEqual({
			state: "MERGED",
			isDraft: false,
			approved: true,
			pending: [],
			awaiting: [],
			failed: [],
			passed: 0,
			conflicting: false,
			base: null,
			author: null,
			mine: null,
			title: null,
			summary: null,
			headSha: null,
			failedAt: null,
			baseSha: null,
			headRef: null,
			createdAt: null,
			mergedAt: null,
		});
	});

	test("approved by a bot or app review when the repo requires no review", async () => {
		// No review rule on the branch: GitHub gives no reviewDecision at all.
		const exec: GhExec = async () => ({
			stdout: JSON.stringify({
				state: "OPEN",
				reviewDecision: "",
				latestReviews: [
					{ author: { login: "cursor" }, state: "APPROVED" },
					{ author: { login: "a" }, state: "COMMENTED" },
				],
			}),
		});
		expect((await pullRequestState(URL, exec))?.approved).toBe(true);
	});

	test("carries the title and the description's opening paragraph", async () => {
		const exec: GhExec = async () => ({
			stdout: JSON.stringify({
				state: "OPEN",
				title: "Brief: list only your PRs",
				body: "## Summary\n\nThe brief listed **every** PR as `its own`.\n\n- detail",
			}),
		});
		const status = await pullRequestState(URL, exec);
		expect(status?.title).toBe("Brief: list only your PRs");
		expect(status?.summary).toBe("The brief listed every PR as its own.");
	});

	test("clips a long opening paragraph, and an empty body has none", () => {
		expect(firstParagraph("x".repeat(400))).toBe(`${"x".repeat(280)}…`);
		expect(firstParagraph("")).toBeNull();
		expect(firstParagraph("## Only a heading")).toBeNull();
	});

	test("mine when a logged-in account opened it, not when a teammate did", async () => {
		const by =
			(login: string): GhExec =>
			async (args) => ({
				stdout:
					args[1] === "status"
						? STATUS
						: JSON.stringify({ state: "OPEN", author: { login } }),
			});
		expect((await pullRequestState(URL, by("danlinenberg")))?.mine).toBe(true);
		expect((await pullRequestState(URL, by("assafd-svg")))?.mine).toBe(false);
	});

	test("mine is unknown, not false, when gh can't list the accounts", async () => {
		const exec: GhExec = async (args) => {
			if (args[1] === "status") throw new Error("gh auth status failed");
			return {
				stdout: JSON.stringify({ state: "OPEN", author: { login: "x" } }),
			};
		};
		const status = await pullRequestState(URL, exec);
		expect(status?.author).toBe("x");
		expect(status?.mine).toBeNull();
	});

	test("splits the rollup into running, failed and green", async () => {
		const exec: GhExec = async () => ({
			stdout: JSON.stringify({
				state: "OPEN",
				isDraft: true,
				statusCheckRollup: [
					{ name: "pre-commit", status: "COMPLETED", conclusion: "SUCCESS" },
					{ name: "Cursor Bugbot", status: "IN_PROGRESS" },
					{ name: "pytest", status: "COMPLETED", conclusion: "FAILURE" },
					{ name: "[code]smith", status: "COMPLETED", conclusion: "SKIPPED" },
					// The older commit-status shape: no `status`, only `state`.
					{ context: "ci/circleci", state: "PENDING" },
				],
			}),
		});
		expect(await pullRequestState(URL, exec)).toEqual({
			state: "OPEN",
			isDraft: true,
			approved: false,
			pending: ["Cursor Bugbot", "ci/circleci"],
			awaiting: [],
			failed: ["pytest"],
			passed: 1,
			conflicting: false,
			base: null,
			author: null,
			mine: null,
			title: null,
			summary: null,
			headSha: null,
			failedAt: null,
			baseSha: null,
			headRef: null,
			createdAt: null,
			mergedAt: null,
		});
	});

	test("conflicting when GitHub says so, not while it is still computing", async () => {
		const read = async (pr: object) =>
			pullRequestState(URL, async () => ({
				stdout: JSON.stringify({ state: "OPEN", ...pr }),
			}));
		const dirty = await read({ mergeable: "CONFLICTING", baseRefName: "main" });
		expect([dirty?.conflicting, dirty?.base]).toEqual([true, "main"]);
		expect((await read({ mergeStateStatus: "DIRTY" }))?.conflicting).toBe(true);
		expect((await read({ mergeable: "UNKNOWN" }))?.conflicting).toBe(false);
	});

	test("a Terrateam apply waiting for its comment is awaiting, not running", async () => {
		const exec: GhExec = async () => ({
			stdout: JSON.stringify({
				state: "OPEN",
				statusCheckRollup: [
					{
						context: "terrateam plan: workspaces/prod/s3 default",
						state: "SUCCESS",
					},
					{ context: "terrateam apply", state: "PENDING" },
					{
						context: "terrateam apply: workspaces/prod/s3 default",
						state: "PENDING",
					},
				],
			}),
		});
		const status = await pullRequestState(URL, exec);
		expect(status?.pending).toEqual([]);
		expect(status?.awaiting).toEqual([
			"terrateam apply",
			"terrateam apply: workspaces/prod/s3 default",
		]);
		expect(status?.passed).toBe(1);
	});

	test("a re-run that went green replaces its failed runs", async () => {
		const run = (conclusion: string, startedAt: string) => ({
			name: "changelog",
			workflowName: "Changelog Enforcer",
			status: "COMPLETED",
			conclusion,
			startedAt,
		});
		const exec: GhExec = async () => ({
			stdout: JSON.stringify({
				state: "OPEN",
				statusCheckRollup: [
					run("FAILURE", "2026-10-11T12:45:06Z"),
					run("SUCCESS", "2026-10-11T12:45:34Z"),
					run("FAILURE", "2026-10-11T12:45:19Z"),
				],
			}),
		});
		const status = await pullRequestState(URL, exec);
		expect(status?.failed).toEqual([]);
		expect(status?.passed).toBe(1);
	});

	test("falls through the logged-in accounts until one can see the repo", async () => {
		const calls: Array<{ args: string[]; env?: Record<string, string> }> = [];
		const exec: GhExec = async (args, env) => {
			calls.push({ args, env });
			if (args[1] === "status") return { stdout: STATUS };
			if (args[1] === "token") return { stdout: `tok-${args[3]}\n` };
			// Only the work account can resolve this org's repo.
			if (env?.GH_TOKEN !== "tok-dan-acme") {
				throw new Error("Could not resolve to a Repository");
			}
			return { stdout: '{"state":"CLOSED","statusCheckRollup":null}' };
		};
		expect((await pullRequestState(URL, exec))?.state).toBe("CLOSED");
		expect(calls.map((call) => call.args.slice(0, 4).join(" "))).toEqual([
			`pr view ${URL} --json`,
			"auth status",
			"auth token --user danlinenberg",
			"auth token --user dan-acme",
			`pr view ${URL} --json`,
			`pr view ${URL} --json`,
		]);
	});

	test("offline: one gh call, no account fallback and no REST retry storm", async () => {
		const calls: string[][] = [];
		const exec: GhExec = async (args) => {
			calls.push(args);
			throw Object.assign(new Error("Command failed: gh"), {
				stderr: "error connecting to api.github.com\n",
			});
		};
		expect(await pullRequestState(URL, exec)).toBeNull();
		// GraphQL once, then REST once: no auth status, no per-account tokens.
		expect(calls.map((args) => args[0])).toEqual(["pr", "api"]);
	});

	test("falls back to REST when GraphQL is rate limited", async () => {
		const exec: GhExec = async (args) => {
			if (args[0] === "pr" || args[0] === "auth")
				throw new Error(
					"GraphQL: API rate limit already exceeded for user ID 1.",
				);
			if (args[1] === "repos/acme/web-server/pulls/6409")
				return {
					stdout: JSON.stringify({
						state: "open",
						merged_at: null,
						draft: false,
						title: "Fix the thing",
						body: "Does the fix.",
						user: { login: "someone" },
						head: { sha: "abc" },
					}),
				};
			return {
				stdout: JSON.stringify({
					check_runs: [
						{ name: "test", status: "completed", conclusion: "success" },
						{ name: "lint", status: "in_progress", conclusion: null },
					],
				}),
			};
		};
		const status = await pullRequestState(URL, exec);
		expect(status).toMatchObject({
			state: "OPEN",
			title: "Fix the thing",
			author: "someone",
			passed: 1,
			pending: ["lint"],
		});
	});

	test("a merged PR reads MERGED over REST", async () => {
		const exec: GhExec = async (args) => {
			if (args[0] !== "api") throw new Error("rate limited");
			return {
				stdout: JSON.stringify(
					args[1].includes("/pulls/")
						? {
								state: "closed",
								created_at: "2026-10-15T09:00:00Z",
								merged_at: "2026-10-16T10:00:00Z",
								head: {},
							}
						: { check_runs: [] },
				),
			};
		};
		expect(await pullRequestState(URL, exec)).toMatchObject({
			state: "MERGED",
			createdAt: "2026-10-15T09:00:00Z",
			mergedAt: "2026-10-16T10:00:00Z",
		});
	});

	test("no state rather than a throw when gh can't answer", async () => {
		const exec: GhExec = async () => {
			throw new Error("gh: command not found");
		};
		expect(await pullRequestState(URL, exec)).toBeNull();
	});
});

describe("worktreeHolding", () => {
	const porcelain = [
		"worktree /r\nHEAD aaa\nbranch refs/heads/main",
		"worktree /r/.worktrees/fix\nHEAD bbb\nbranch refs/heads/fix/thing",
		"worktree /r/.worktrees/det\nHEAD ccc\ndetached",
		"",
	].join("\n\n");

	test("finds the checkout with the branch, clone or worktree", () => {
		expect(worktreeHolding(porcelain, "fix/thing")).toBe("/r/.worktrees/fix");
		expect(worktreeHolding(porcelain, "main")).toBe("/r");
	});

	test("does not match a branch that merely shares a prefix", () => {
		expect(worktreeHolding(porcelain, "fix")).toBeNull();
	});
});

describe("pullRequestWorktrees", () => {
	test("finds every PR's checkout, across sibling repos, newest first", async () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "odin-prwt-")));
		const repo = (name: string) => {
			const dir = join(root, name);
			const git = (...args: string[]) =>
				execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
			execFileSync("git", ["init", "-q", "-b", "main", dir]);
			git(
				"-c",
				"user.email=a@b",
				"-c",
				"user.name=a",
				"commit",
				"-q",
				"--allow-empty",
				"-m",
				"x",
			);
			return git;
		};
		repo("app")(
			"worktree",
			"add",
			"-q",
			"-b",
			"fix/one",
			join(root, "app/.worktrees/one"),
		);
		repo("other")("checkout", "-q", "-b", "feat/two");
		const pr = (name: string, n: number) =>
			`https://github.com/o/${name}/pull/${n}`;
		const branches: Record<string, string> = {
			[pr("app", 1)]: "fix/one",
			[pr("app", 2)]: "main",
			[pr("app", 3)]: "gone", // its worktree was removed
			[pr("other", 9)]: "feat/two", // a sibling repo, checked out in its clone
			[pr("nowhere", 4)]: "x", // a repo not cloned here
		};
		const exec: GhExec = async (args) => ({ stdout: `${branches[args[2]]}\n` });
		const transcript = join(root, "session.jsonl");
		const links = [
			pr("app", 1),
			pr("app", 3),
			pr("nowhere", 4),
			pr("other", 9),
			pr("app", 2),
			pr("app", 1),
		];
		// Two links on the first line, the rest on lines of their own.
		writeFileSync(transcript, links.join("\n").replace("\n", " "));

		// Called from inside a worktree: the clone and its siblings still resolve.
		expect(
			await pullRequestWorktrees(
				transcript,
				join(root, "app/.worktrees/one"),
				exec,
			),
		).toEqual([
			{
				url: pr("app", 1),
				number: 1,
				repo: "app",
				worktree: join(root, "app/.worktrees/one"),
				isMain: false,
			},
			{
				url: pr("app", 2),
				number: 2,
				repo: "app",
				worktree: join(root, "app"),
				isMain: true,
			},
			{
				url: pr("other", 9),
				number: 9,
				repo: "other",
				worktree: join(root, "other"),
				isMain: true,
			},
		]);
	});
});

describe("mergedPullRequests", () => {
	const merged = (login: string) => ({
		merged: true,
		mergedAt: "2026-10-04T10:00:00Z",
		author: { login },
	});

	test("one call per repo; only your merged PRs, with when they merged", async () => {
		const calls: string[] = [];
		const exec: GhExec = async (args) => {
			if (args[0] === "auth") return { stdout: STATUS };
			const query = args.at(-1) as string;
			calls.push(query);
			return {
				stdout: JSON.stringify({
					data: {
						repository: query.includes('"odin"')
							? {
									p1: merged("danlinenberg"),
									p2: { merged: false, mergedAt: null },
									p3: merged("teammate"),
								}
							: { p7: merged("dan-acme") },
					},
				}),
			};
		};
		const urls = [
			"https://github.com/me/odin/pull/1",
			"https://github.com/me/odin/pull/2",
			"https://github.com/me/odin/pull/3",
			"https://github.com/me/web/pull/7",
		];
		const at = Date.parse("2026-10-04T10:00:00Z");
		const expected = new Map([
			[urls[0], at],
			[urls[3], at],
		]);
		expect(await mergedPullRequests(urls, exec)).toEqual(expected);
		expect(calls).toHaveLength(2);
		// Merged is final and the unmerged one was just asked: no new calls.
		expect(await mergedPullRequests(urls, exec)).toEqual(expected);
		expect(calls).toHaveLength(2);
	});

	test("GraphQL used up: the merge facts come from REST", async () => {
		const exec: GhExec = async (args) => {
			if (args[0] === "auth") return { stdout: STATUS };
			if (args[1] === "graphql")
				throw new Error("API rate limit already exceeded");
			const pulls: Record<string, object> = {
				"repos/me/rest/pulls/5": {
					merged: true,
					merged_at: "2026-10-04T10:00:00Z",
					user: { login: "danlinenberg" },
				},
				"repos/me/rest/pulls/6": { merged: false, merged_at: null },
			};
			return { stdout: JSON.stringify(pulls[args[1] as string]) };
		};
		const urls = [
			"https://github.com/me/rest/pull/5",
			"https://github.com/me/rest/pull/6",
		];
		expect(await mergedPullRequests(urls, exec)).toEqual(
			new Map([[urls[0], Date.parse("2026-10-04T10:00:00Z")]]),
		);
	});

	test("a slow GitHub can't hold a caller with a budget; the answer lands next call", async () => {
		let release = () => {};
		const slow = new Promise<void>((done) => {
			release = done;
		});
		let graphqlCalls = 0;
		const exec: GhExec = async (args) => {
			if (args[0] === "auth") return { stdout: STATUS };
			graphqlCalls++;
			await slow;
			return {
				stdout: JSON.stringify({
					data: { repository: { p9: merged("danlinenberg") } },
				}),
			};
		};
		const url = "https://github.com/me/slow/pull/9";
		expect(await mergedPullRequests([url], exec, 20)).toEqual(new Map());
		// Still being asked: a second call doesn't ask again.
		expect(await mergedPullRequests([url], exec, 20)).toEqual(new Map());
		expect(graphqlCalls).toBe(1);
		release();
		await Bun.sleep(0);
		expect(await mergedPullRequests([url], exec, 20)).toEqual(
			new Map([[url, Date.parse("2026-10-04T10:00:00Z")]]),
		);
	});

	test("a repo no account can read counts as unmerged", async () => {
		const exec: GhExec = async () => {
			throw new Error("Could not resolve to a Repository");
		};
		expect(
			await mergedPullRequests(["https://github.com/me/secret/pull/3"], exec),
		).toEqual(new Map());
	});
});

describe("pullRequestWorktrees picks the PR repo's own clone", () => {
	test("skips another repo's worktree that only shares the name", async () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "odin-prclone-")));
		const repo = (dir: string, remote: string) => {
			const git = (...args: string[]) =>
				execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
			execFileSync("git", ["init", "-q", "-b", "main", dir]);
			git(
				"-c",
				"user.email=a@b",
				"-c",
				"user.name=a",
				"commit",
				"-q",
				"--allow-empty",
				"-m",
				"x",
			);
			git("remote", "add", "origin", remote);
			return git;
		};
		// infra has a worktree called "web"; the real web clone lives elsewhere.
		const infraWeb = join(root, "infra/.worktrees/web");
		repo(join(root, "infra"), "git@github.com:o/infra.git")(
			"worktree",
			"add",
			"-q",
			"-b",
			"web",
			infraWeb,
		);
		const realWeb = join(root, "code/web");
		repo(realWeb, "https://github.com/o/web.git")(
			"worktree",
			"add",
			"-q",
			"-b",
			"feat/x",
			join(realWeb, ".worktrees/x"),
		);

		const url = "https://github.com/o/web/pull/5";
		const exec: GhExec = async () => ({ stdout: "feat/x\n" });
		const transcript = join(root, "session.jsonl");
		writeFileSync(
			transcript,
			`cd ${infraWeb} && ls\ncd ${realWeb}/.worktrees/x\n${url}`,
		);

		expect(
			await pullRequestWorktrees(transcript, join(root, "infra"), exec),
		).toEqual([
			{
				url,
				number: 5,
				repo: "web",
				worktree: join(realWeb, ".worktrees/x"),
				isMain: false,
			},
		]);
	});
});

describe("dirsNamed", () => {
	test("finds paths but never a URL's host/owner/repo, a UNC path on Windows", () => {
		const text = [
			"opened https://github.com/acme/web/pull/5 and https://acme.example.com/pr/acme/web.",
			'{"url":"https://api.github.com/repos/acme/web\\n/Users/me/dev/web"}',
			"cd C:/work/web && ls /home/me/web",
		].join("\n");
		expect(dirsNamed(withoutUrls(text), "web")).toEqual([
			"/Users/me/dev/web",
			"/work/web",
			"/home/me/web",
		]);
	});
});

describe("ghAsAnyAccount", () => {
	test("tries each of Odin's GitHub connections before gh's accounts", async () => {
		const tokens: (string | undefined)[] = [];
		const exec: GhExec = async (_args, env) => {
			tokens.push(env?.GH_TOKEN);
			if (env?.GH_TOKEN === "work") return { stdout: "ok" };
			throw new Error("Could not resolve to a Repository");
		};
		const out = await ghAsAnyAccount(
			["pr", "view", URL],
			(s) => s,
			exec,
			async () => ["personal", "work"],
		);
		expect(out).toBe("ok");
		expect(tokens).toEqual([undefined, "personal", "work"]);
	});

	test("goes straight to the token that read the owner's repos last time", async () => {
		let revoked = false;
		const tokens: (string | undefined)[] = [];
		const exec: GhExec = async (_args, env) => {
			tokens.push(env?.GH_TOKEN);
			if (env?.GH_TOKEN === "work" && !revoked) return { stdout: "ok" };
			if (env?.GH_TOKEN === "personal" && revoked) return { stdout: "ok" };
			throw new Error("Could not resolve to a Repository");
		};
		const connections = async () => ["personal", "work"];
		const run = () =>
			ghAsAnyAccount(["pr", "view", URL], (s) => s, exec, connections);
		await run();
		tokens.length = 0;
		expect(await run()).toBe("ok");
		expect(tokens).toEqual(["work"]);
		// A token that stops working is forgotten and the search starts over.
		revoked = true;
		tokens.length = 0;
		expect(await run()).toBe("ok");
		expect(tokens).toEqual(["work", undefined, "personal"]);
	});
});

/** A failed `gh` call as execFile rejects it: the message, and gh's stderr. */
function ghFailure(stderr: string): Error & { stderr: string } {
	return Object.assign(new Error(`Command failed: gh\n${stderr}`), { stderr });
}

describe("closePullRequest", () => {
	const NOT_FOUND =
		"GraphQL: Could not resolve to a PullRequest with the number of 6409. (repository.pullRequest)\n";
	const MERGED =
		"X Pull request acme/web-server#6409 (Brief: close) can't be closed because it was already merged\n";
	/** gh with two accounts; `close` answers per GH_TOKEN. */
	const ghWith =
		(close: (token: string | undefined) => { stdout: string }): GhExec =>
		async (args, env) => {
			if (args[0] === "pr") return close(env?.GH_TOKEN);
			if (args[1] === "status") return { stdout: STATUS };
			if (args[1] === "token") return { stdout: `${args[3]}-token\n` };
			throw new Error(`unexpected gh ${args.join(" ")}`);
		};

	test("closes as the account that can see the PR", async () => {
		const calls: string[][] = [];
		const exec: GhExec = async (args, env) => {
			if (args[0] === "pr") calls.push(args);
			return ghWith((token) => {
				if (token === "dan-acme-token") return { stdout: "" };
				throw ghFailure(NOT_FOUND);
			})(args, env);
		};
		expect(await closePullRequest(URL, exec)).toEqual({ closed: true });
		expect(calls[0]).toEqual(["pr", "close", URL]);
	});

	test("says why in gh's words when no account can", async () => {
		const exec = ghWith(() => {
			throw ghFailure(MERGED);
		});
		expect(await closePullRequest(URL, exec)).toEqual({
			closed: false,
			error:
				"Pull request acme/web-server#6409 (Brief: close) can't be closed because it was already merged",
		});
	});

	test("the refusal from the account that sees the PR, not another's not-found", async () => {
		// The active account can't see the repo; the work account can and refuses.
		const exec = ghWith((token) => {
			throw ghFailure(token === "dan-acme-token" ? MERGED : NOT_FOUND);
		});
		expect((await closePullRequest(URL, exec)).closed).toBe(false);
		expect(await closePullRequest(URL, exec)).toMatchObject({
			error: expect.stringContaining("already merged"),
		});
	});

	test("no gh at all is still an answer", async () => {
		const exec: GhExec = async () => {
			throw Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" });
		};
		expect(await closePullRequest(URL, exec)).toEqual({
			closed: false,
			error: "spawn gh ENOENT",
		});
	});
});

describe("approvedBy", () => {
	const approve = { login: "bot", state: "APPROVED" };
	test("GitHub's decision wins when the repo requires a review", () => {
		expect(approvedBy("APPROVED", [])).toBe(true);
		expect(approvedBy("REVIEW_REQUIRED", [approve])).toBe(false);
	});
	test("no decision: a reviewer's latest approval counts", () => {
		expect(approvedBy(null, [approve])).toBe(true);
		expect(approvedBy(undefined, [])).toBe(false);
		expect(
			approvedBy(null, [approve, { login: "b", state: "CHANGES_REQUESTED" }]),
		).toBe(false);
	});
});
