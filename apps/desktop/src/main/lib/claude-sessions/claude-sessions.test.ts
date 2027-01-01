import { describe, expect, test } from "bun:test";
import {
	appendFileSync,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { PR_RULES_HEADER } from "shared/odin-rules";
import {
	activeLoop,
	clip,
	firstPrompt,
	forgetCopies,
	opensPr,
	parseTranscript,
	pendingPrompt,
	pushedBranches,
	queryTerms,
	ranHere,
	readTranscript,
	repoNameOf,
	ruleFirings,
	searchSessions,
	sessionLoop,
	slackDraftCalls,
	slackDrafts,
	spokenText,
	summarizeTranscript,
	transcriptDirs,
	transcriptLinks,
	transcriptOf,
	transcriptTail,
	turnSteps,
	workingRepoOf,
	workingWorktreeOf,
} from "./claude-sessions";

const CWD = "/Users/dan/dev/private/odin";

/** A prompt you actually typed. */
function user(text: string) {
	return JSON.stringify({
		type: "user",
		cwd: CWD,
		timestamp: "2026-08-10T11:51:56.283Z",
		promptSource: "typed",
		message: { role: "user", content: text },
	});
}

/** An opening prompt as Odin's launcher writes it - the only kind listed. */
function task(text: string) {
	return user(`Task: ${text}\n\n${text}\n\nWork in the current workspace.`);
}

/**
 * Context Claude Code files as a "user" turn but you never typed: a skill body,
 * CLAUDE.md, hook output, an image placeholder. Byte-identical across sessions.
 */
function injected(text: string, extra: Record<string, unknown> = {}) {
	return JSON.stringify({
		type: "user",
		cwd: CWD,
		isMeta: true,
		sourceToolUseID: "toolu_x",
		message: { role: "user", content: [{ type: "text", text }] },
		...extra,
	});
}

function assistant(text: string) {
	return JSON.stringify({
		type: "assistant",
		cwd: CWD,
		message: { role: "assistant", content: [{ type: "text", text }] },
	});
}

/** The boilerplate that made every session look like a Datadog session. */
const SKILL_BODY =
	"# Datadog Investigation Agent\n- API projects may have different logging patterns or no Datadog logs at all";

/** A store with two sessions: one about hotkeys, one about Datadog spend. */
function fixtureRoot(): string {
	const root = mkdtempSync(join(tmpdir(), "claude-sessions-"));
	const project = join(root, "-Users-dan-dev-private-odin");
	mkdirSync(
		join(project, "aaaa1111-2222-3333-4444-555566667777", "subagents"),
		{ recursive: true },
	);
	writeFileSync(
		join(project, "aaaa1111-2222-3333-4444-555566667777.jsonl"),
		[
			JSON.stringify({ type: "mode", mode: "normal" }),
			task("rebind the board hotkey"),
			injected(SKILL_BODY),
			assistant("Rebound it to the letter h in the registry."),
			JSON.stringify({ type: "ai-title", aiTitle: "Rebind the board hotkey" }),
			"{ not json at all",
		].join("\n"),
	);
	// Subagent transcripts are side-conversations, not resumable sessions.
	writeFileSync(
		join(
			project,
			"aaaa1111-2222-3333-4444-555566667777",
			"subagents",
			"agent-x.jsonl",
		),
		user("hotkey hotkey hotkey"),
	);
	writeFileSync(
		join(project, "bbbb1111-2222-3333-4444-555566667777.jsonl"),
		[
			task("investigate datadog and see which logs repeat the most"),
			injected(SKILL_BODY),
			assistant("Datadog logs are ~$4.3k/mo; here is how we reduce that cost."),
			JSON.stringify({
				type: "ai-title",
				aiTitle: "Investigate and reduce repeating Datadog logs",
			}),
		].join("\n"),
	);
	return root;
}

describe("queryTerms", () => {
	test("splits into keywords, drops noise, dedupes, caps", () => {
		expect(queryTerms("Optimizing Datadog COSTS")).toEqual([
			"optimizing",
			"datadog",
			"costs",
		]);
		expect(queryTerms("a datadog, datadog!")).toEqual(["datadog"]);
		expect(queryTerms("")).toEqual([]);
	});
});

describe("summarizeTranscript", () => {
	test("prefers Claude's own title, keeps the prompt, strips task scaffolding", () => {
		const summary = summarizeTranscript(
			[
				user(
					"Task: rebind the board hotkey\n\nWork in the current workspace. Go.",
				),
				assistant("done"),
				JSON.stringify({
					type: "ai-title",
					aiTitle: "Rebind the board hotkey",
				}),
			].join("\n"),
		);
		expect(summary.aiTitle).toBe("Rebind the board hotkey");
		expect(summary.prompt).toBe("rebind the board hotkey");
		// The card's own title, as launched, is what History shows.
		expect(summary.cardTitle).toBe("rebind the board hotkey");
		expect(summary.cwd).toBe(CWD);
		expect(summary.messages).toBe(2);
	});

	test("a session moved here from the host resumes in its first folder here", () => {
		const at = (cwd: string) =>
			user("go").replace(JSON.stringify(CWD), JSON.stringify(cwd));
		const here = `${homedir()}/dev`;
		expect(
			summarizeTranscript(
				[at("/home/ubuntu/repos"), at("/home/ubuntu/repos/app"), at(here)].join(
					"\n",
				),
			).cwd,
		).toBe(here);
		// Only the host's folders: still the host's session.
		expect(summarizeTranscript(at("/home/ubuntu/repos")).cwd).toBe(
			"/home/ubuntu/repos",
		);
	});

	test("drops the launcher's attachment list from the prompt", () => {
		const summary = summarizeTranscript(
			user(
				[
					"Task: use icons for the task category",
					"",
					"Attached files - read them before starting:",
					"/Users/dan/dev/private/odin/.odin/attachments/shot.png",
					"",
					"Work in the current workspace. Investigate.",
				].join("\n"),
			),
		);
		expect(summary.prompt).toBe("use icons for the task category");
	});

	test("de-stutters the Task-header form Odin's own launcher writes", () => {
		const summary = summarizeTranscript(
			user(
				[
					"Task: very hard to find an old session",
					"",
					"very hard to find an old session",
					"I want to search for keywords.",
					"",
					"Work in the current workspace. Investigate.",
				].join("\n"),
			),
		);
		expect(summary.prompt).toBe(
			"very hard to find an old session\nI want to search for keywords.",
		);
	});

	test("de-stutters even when the launcher elided the Task line", () => {
		const summary = summarizeTranscript(
			user(
				[
					"Task: I want a side panel that explains thi…",
					"",
					"I want a side panel that explains this session.",
					"",
					"Work in the current workspace. Investigate.",
				].join("\n"),
			),
		);
		expect(summary.prompt).toBe(
			"I want a side panel that explains this session.",
		);
	});

	test("a Slack session's prompt is the ask, not Odin's ingest recipe", () => {
		const summary = summarizeTranscript(
			user(
				[
					"Task: Hi good morning :sunny:",
					"",
					"This task comes from a Slack thread: https://acme.slack.com/archives/C0B/p1789357218234749",
					"",
					"What was posted there:",
					"Hi good morning :sunny:",
					"Can we stop charging RE users twice for an export?",
					"",
					"PHASE 1 - INGEST (do this first, before anything else):",
					"- Read the ENTIRE thread with your Slack tools.",
					"",
					"PHASE 2 - EXECUTE:",
					"- Work from .odin/brief-hi-good-m.md as your instructions.",
					"",
					"Work in the current workspace. Investigate.",
				].join("\n"),
			),
		);
		expect(summary.prompt).toBe(
			[
				"Hi good morning :sunny:",
				"",
				"This task comes from a Slack thread: https://acme.slack.com/archives/C0B/p1789357218234749",
				"",
				"What was posted there:",
				"Hi good morning :sunny:",
				"Can we stop charging RE users twice for an export?",
			].join("\n"),
		);
	});

	test("injected context is neither prose, prompt, nor searchable", () => {
		const jsonl = [injected(SKILL_BODY), user("the real question")].join("\n");
		const summary = summarizeTranscript(jsonl, ["datadog"]);
		expect(summary.prompt).toBe("the real question");
		expect(summary.messages).toBe(1);
		// The skill body says "Datadog" - but you never said it, so it's not a hit.
		expect(summary.bodyTerms.size).toBe(0);
		expect(summary.matches).toBe(0);
	});

	test("entries with no promptSource fall back to shape heuristics", () => {
		const bare = (text: string) =>
			JSON.stringify({
				type: "user",
				message: { role: "user", content: text },
			});
		const summary = summarizeTranscript(
			[
				bare("<command-name>/clear</command-name>"),
				bare("[Request interrupted by user]"),
				bare("a genuine follow-up"),
			].join("\n"),
		);
		expect(summary.prompt).toBe("a genuine follow-up");
		expect(summary.messages).toBe(1);
	});

	test("counts occurrences per term and reports which terms landed", () => {
		const summary = summarizeTranscript(
			[user("hotkey please"), assistant("hotkey done, hotkey twice")].join(
				"\n",
			),
			["hotkey", "missing"],
		);
		expect(summary.matches).toBe(3);
		expect([...summary.bodyTerms]).toEqual(["hotkey"]);
	});

	test("snippets prefer passages covering the most terms, yours first", () => {
		const summary = summarizeTranscript(
			[
				user("just datadog here"),
				assistant("datadog and cost together"),
				user("datadog and cost together"),
			].join("\n"),
			["datadog", "cost"],
		);
		expect(summary.snippets[0]).toEqual({
			role: "user",
			text: "datadog and cost together",
		});
		expect(summary.snippets[2]?.text).toBe("just datadog here");
	});

	test("the voice samples Odin adds to a launch prompt are not searched", () => {
		const opening = [
			"Task: check the deploy",
			"Work in the current workspace. Investigate, make the changes.",
			"My real messages:\n- [dm] the secret plan for payroll",
		].join("\n\n");
		const summary = summarizeTranscript(user(opening), ["payroll"]);
		expect(summary.matches).toBe(0);
		expect(summary.snippets).toEqual([]);
		expect(
			summarizeTranscript(user(opening), ["deploy"]).snippets[0]?.text,
		).toBe("Task: check the deploy");
	});
});

describe("searchSessions", () => {
	test("a session started with a skill lists, found by its prompt", async () => {
		const root = fixtureRoot();
		const id = "cccc1111-2222-3333-4444-555566667777";
		writeFileSync(
			join(root, "-Users-dan-dev-private-odin", `${id}.jsonl`),
			[
				// Claude Code files `/skill <task>` as its command wrapper, with no
				// promptSource, then the skill body as meta.
				JSON.stringify({
					type: "user",
					cwd: "/home/me/repos",
					message: {
						role: "user",
						content:
							"<command-message>ship-release</command-message>\n<command-name>/ship-release</command-name>\n<command-args>cut the release\n\nWork in the current workspace.</command-args>",
					},
				}),
				injected("Base directory for this skill: /home/me/.claude/skills/x"),
				assistant("Bumped to 1.1.6 on release/1.1.6."),
				JSON.stringify({ type: "ai-title", aiTitle: "Ship the release" }),
			].join("\n"),
		);
		for (const query of ["", "1.1.6", "cut the release"]) {
			const { sessions } = await searchSessions({ root, query });
			expect(sessions.map((s) => s.sessionId)).toContain(id);
		}
		expect(
			firstPrompt(
				readFileSync(
					join(root, "-Users-dan-dev-private-odin", `${id}.jsonl`),
					"utf-8",
				),
			),
		).toBeTruthy();
	});

	test("a transcript that changed is read again, not answered from the last search", async () => {
		const root = fixtureRoot();
		const file = join(
			root,
			"-Users-dan-dev-private-odin",
			"aaaa1111-2222-3333-4444-555566667777.jsonl",
		);
		expect(
			(await searchSessions({ root, query: "kangaroo" })).sessions,
		).toEqual([]);
		writeFileSync(
			file,
			[
				task("rebind the board hotkey"),
				assistant("A kangaroo ate the registry."),
			].join("\n"),
		);
		utimesSync(file, new Date(), new Date(Date.now() + 5_000));
		const { sessions } = await searchSessions({ root, query: "kangaroo" });
		expect(sessions.map((s) => s.sessionId)).toEqual([
			"aaaa1111-2222-3333-4444-555566667777",
		]);
	});

	test("a session on disk twice (a move between machines) lists once", async () => {
		const root = fixtureRoot();
		const id = "aaaa1111-2222-3333-4444-555566667777";
		const moved = join(root, "-Users-dan-dev-odin");
		mkdirSync(moved);
		copyFileSync(
			join(root, "-Users-dan-dev-private-odin", `${id}.jsonl`),
			join(moved, `${id}.jsonl`),
		);
		const { sessions } = await searchSessions({ root, query: "hotkey" });
		expect(sessions.filter((s) => s.sessionId === id)).toHaveLength(1);
	});

	test("a session another profile owns is left out", async () => {
		const root = fixtureRoot();
		const all = (await searchSessions({ root })).sessions;
		const [kept] = all;
		const { sessions } = await searchSessions({
			root,
			includes: (id) => id === kept?.sessionId,
		});
		expect(all.length).toBeGreaterThan(1);
		expect(sessions.map((s) => s.sessionId)).toEqual([kept?.sessionId]);
	});

	test("browsing lists every top-level session, newest first, never subagents", async () => {
		const root = fixtureRoot();
		const { sessions, total, terms } = await searchSessions({ root });
		expect(total).toBe(2);
		expect(terms).toEqual([]);
		expect(sessions.map((s) => s.title).sort()).toEqual([
			"investigate datadog and see which logs repeat the most",
			"rebind the board hotkey",
		]);
	});

	test("the board's name for a session beats the launch line", async () => {
		const root = fixtureRoot();
		const { sessions: before } = await searchSessions({ root });
		const id = before[0]?.sessionId ?? "";
		const { sessions } = await searchSessions({
			root,
			titles: { [id]: "Renamed on the board" },
		});
		expect(sessions.find((s) => s.sessionId === id)?.title).toBe(
			"Renamed on the board",
		);
	});

	test("browsing pages through the store by cursor, searching never does", async () => {
		const root = fixtureRoot();
		const first = await searchSessions({ root, limit: 1 });
		expect(first.sessions).toHaveLength(1);
		expect(first.nextCursor).not.toBeNull();
		const second = await searchSessions({
			root,
			limit: 1,
			cursor: first.nextCursor ?? 0,
		});
		expect(second.sessions).toHaveLength(1);
		expect(second.sessions[0]?.sessionId).not.toBe(
			first.sessions[0]?.sessionId,
		);
		expect(second.nextCursor).toBeNull();
		expect(
			(await searchSessions({ root, query: "datadog" })).nextCursor,
		).toBeNull();
	});

	test("shared boilerplate no longer makes every session a hit", async () => {
		const root = fixtureRoot();
		const { sessions } = await searchSessions({ root, query: "datadog" });
		// Both files contain the skill body; only one is really about Datadog.
		expect(sessions).toHaveLength(1);
		expect(sessions[0]?.title).toBe(
			"investigate datadog and see which logs repeat the most",
		);
	});

	test("finds a session by remembered gist, not its exact wording", async () => {
		const root = fixtureRoot();
		// Nobody wrote the phrase "optimizing datadog costs" in that session.
		const { sessions } = await searchSessions({
			root,
			query: "optimizing datadog costs",
		});
		expect(sessions[0]?.title).toBe(
			"investigate datadog and see which logs repeat the most",
		);
	});

	test("ranks a session titled for the query above a passing mention", async () => {
		const root = fixtureRoot();
		const project = join(root, "-Users-dan-dev-private-odin");
		writeFileSync(
			join(project, "cccc1111-2222-3333-4444-555566667777.jsonl"),
			[
				task("unrelated work"),
				// Newest file, and says "datadog" more often - but only in passing.
				assistant(`datadog datadog datadog ${"datadog ".repeat(20)}`),
				JSON.stringify({ type: "ai-title", aiTitle: "Something else" }),
			].join("\n"),
		);
		const { sessions } = await searchSessions({ root, query: "datadog logs" });
		expect(sessions[0]?.title).toBe(
			"investigate datadog and see which logs repeat the most",
		);
	});

	test("skips programmatic sessions you never typed in", async () => {
		const root = fixtureRoot();
		const project = join(root, "-Users-dan-dev-private-odin");
		// An SDK run (vibe-kanban and friends): its "user" turn was sent by a
		// program, and it never got a title - it lists as "session dddd1111".
		writeFileSync(
			join(project, "dddd1111-2222-3333-4444-555566667777.jsonl"),
			[
				JSON.stringify({
					type: "user",
					cwd: "/Users/dan/.cache/pip-tmp",
					promptSource: "sdk",
					message: { role: "user", content: "run the thing" },
				}),
				assistant("Ran the thing."),
				injected(SKILL_BODY),
			].join("\n"),
		);
		const { sessions } = await searchSessions({ root });
		expect(sessions.map((s) => s.title).sort()).toEqual([
			"investigate datadog and see which logs repeat the most",
			"rebind the board hotkey",
		]);
	});

	test("hides sessions that were not launched from Odin", async () => {
		const root = fixtureRoot();
		const project = join(root, "-Users-dan-dev-private-odin");
		// Typed straight into a terminal, no task prompt behind it.
		writeFileSync(
			join(project, "eeee1111-2222-3333-4444-555566667777.jsonl"),
			[
				user("NERDtree invalid path/"),
				assistant("Looks like a stray paste from vim."),
				JSON.stringify({
					type: "ai-title",
					aiTitle: "Fix NERDtree invalid path error",
				}),
			].join("\n"),
		);
		const { sessions } = await searchSessions({ root });
		expect(sessions.map((s) => s.title)).not.toContain(
			"Fix NERDtree invalid path error",
		);
		expect(sessions).toHaveLength(2);
	});

	test("finds a session by who asked, though the name is nowhere in it", async () => {
		const root = fixtureRoot();
		// Olivia's Slack message became the hotkey session. His name is in no
		// transcript, only in what Odin recorded when it launched the session.
		const people = new Map([
			[
				"aaaa1111-2222-3333-4444-555566667777",
				{ person: "Olivia Park", source: "reactions" },
			],
		]);
		const { sessions, askers } = await searchSessions({
			root,
			query: "olivia",
			people,
		});
		expect(sessions).toHaveLength(1);
		expect(sessions[0]?.title).toBe("rebind the board hotkey");
		expect(sessions[0]?.person).toBe("Olivia Park");
		expect(askers).toEqual(["Olivia Park"]);
	});

	test("the feed a session came from is searchable by the word you'd type", async () => {
		const root = fixtureRoot();
		// The queue is called "reactions" internally; you'd search for "slack".
		const { sessions } = await searchSessions({
			root,
			query: "slack",
			people: new Map([
				[
					"aaaa1111-2222-3333-4444-555566667777",
					{ person: "Olivia Park", source: "reactions" },
				],
			]),
		});
		expect(sessions.map((session) => session.title)).toEqual([
			"rebind the board hotkey",
		]);
	});

	test("clicking a person beats a session that merely talks about them", async () => {
		const root = fixtureRoot();
		const project = join(root, "-Users-dan-dev-private-odin");
		writeFileSync(
			join(project, "ffff1111-2222-3333-4444-555566667777.jsonl"),
			[
				task("olivia olivia olivia olivia olivia"),
				JSON.stringify({ type: "ai-title", aiTitle: "Talking about Olivia" }),
			].join("\n"),
		);
		// What the chip puts in the box: the whole name.
		const { sessions } = await searchSessions({
			root,
			query: "Olivia Park",
			people: new Map([
				[
					"aaaa1111-2222-3333-4444-555566667777",
					{ person: "Olivia Park", source: "reactions" },
				],
			]),
		});
		expect(sessions[0]?.title).toBe("rebind the board hotkey");
	});

	test("askers drops anyone whose session is no longer on disk", async () => {
		const root = fixtureRoot();
		const { askers } = await searchSessions({
			root,
			people: new Map([
				[
					"gone-0000-0000-0000-000000000000",
					{ person: "Nobody", source: "jira" },
				],
			]),
		});
		expect(askers).toEqual([]);
	});

	test("respects limit", async () => {
		const root = fixtureRoot();
		const { sessions } = await searchSessions({ root, limit: 1 });
		expect(sessions).toHaveLength(1);
	});
});

describe("parseTranscript / readTranscript", () => {
	test("returns prose turns only, skipping injected context and sidechains", () => {
		const messages = parseTranscript(
			[
				user("hello"),
				injected(SKILL_BODY),
				JSON.stringify({
					type: "assistant",
					message: { content: [{ type: "tool_use", name: "Read", input: {} }] },
				}),
				JSON.stringify({
					type: "assistant",
					isSidechain: true,
					message: { content: [{ type: "text", text: "subagent chatter" }] },
				}),
				assistant("hi back"),
			].join("\n"),
		);
		expect(messages).toEqual([
			{ role: "user", text: "hello", at: "2026-08-10T11:51:56.283Z" },
			{ role: "assistant", text: "hi back", at: null },
		]);
	});

	test("an artifact Claude published counts as Claude's, with its title and description", () => {
		const call = (id: string, input: Record<string, unknown>) =>
			JSON.stringify({
				type: "assistant",
				message: {
					content: [{ type: "tool_use", id, name: "Artifact", input }],
				},
			});
		const result = (id: string, text: string) =>
			JSON.stringify({
				type: "user",
				timestamp: "2026-10-11T07:00:00.000Z",
				message: {
					content: [{ type: "tool_result", tool_use_id: id, content: text }],
				},
			});
		const messages = parseTranscript(
			[
				call("a1", {
					file_path: "/tmp/x/roles.html",
					description: "Open FP&A roles, ranked by fit.",
				}),
				result(
					"a1",
					"Published /tmp/x/roles.html at https://claude.ai/artifact/NXJv3fNfT81pogLUJHr6kD (Version 1)",
				),
				// Reading someone's artifact isn't publishing one.
				call("a2", { action: "read", url: "https://claude.ai/artifact/abc" }),
				result("a2", "https://claude.ai/artifact/abc"),
			].join("\n"),
		);
		expect(messages).toEqual([
			{
				role: "assistant",
				text: "| [roles](https://claude.ai/artifact/NXJv3fNfT81pogLUJHr6kD) | Open FP&A roles, ranked by fit. |",
				at: "2026-10-11T07:00:00.000Z",
			},
		]);
	});

	test("a PR `gh pr create` printed counts as Claude's, even when the reply says only #232", () => {
		const bash = (id: string, command: string) =>
			JSON.stringify({
				type: "assistant",
				message: {
					content: [{ type: "tool_use", id, name: "Bash", input: { command } }],
				},
			});
		const result = (id: string, text: string) =>
			JSON.stringify({
				type: "user",
				timestamp: "2026-09-27T07:32:00.000Z",
				message: {
					content: [{ type: "tool_result", tool_use_id: id, content: text }],
				},
			});
		const messages = parseTranscript(
			[
				bash("t1", 'gh pr create --title "x" --body "y"'),
				result("t1", "https://github.com/danlinenberg/odin/pull/232"),
				// Reading someone else's PR isn't opening one.
				bash("t2", "gh pr view 5760"),
				result("t2", "https://github.com/acme/app/pull/5760"),
				// The REST fallback opens one too; a GET of the same endpoint doesn't.
				bash("t3", "gh api repos/a/b/pulls -X POST -f base=main"),
				result("t3", "https://github.com/a/b/pull/7"),
				bash("t4", "gh api repos/a/b/pulls/8"),
				result("t4", "https://github.com/a/b/pull/8"),
				bash("t5", "gh api repos/a/b/pulls/9/comments -X POST -f body=x"),
				result("t5", "https://github.com/a/b/pull/9#discussion_r1"),
				// Searching for the words prints urls that aren't this session's.
				bash("t6", 'grep -n "gh pr create" src/a.test.ts'),
				result("t6", "https://github.com/acme/app/pull/10"),
				bash("t7", "TOKEN=$(gh auth token) gh api repos/a/b/pulls -X POST"),
				result("t7", "https://github.com/a/b/pull/11"),
				assistant("Merged as #232."),
			].join("\n"),
		);
		expect(messages).toEqual([
			{
				role: "assistant",
				text: "https://github.com/danlinenberg/odin/pull/232",
				at: "2026-09-27T07:32:00.000Z",
				opened: true,
			},
			{
				role: "assistant",
				text: "https://github.com/a/b/pull/7",
				at: "2026-09-27T07:32:00.000Z",
				opened: true,
			},
			{
				role: "assistant",
				text: "https://github.com/a/b/pull/11",
				at: "2026-09-27T07:32:00.000Z",
				opened: true,
			},
			{ role: "assistant", text: "Merged as #232.", at: null },
		]);
	});

	test("the thread and ticket a long session opened with stay findable after the tail drops them", () => {
		const opening =
			"Task: fix it\nThis task comes from a Slack thread: https://acme.slack.com/archives/D1/p123?thread_ts=1.2&cid=D1\nTicket: [SHIP-1](https://acme.atlassian.net/browse/SHIP-1)";
		const filler = Array.from({ length: 600 }, (_, i) =>
			i % 2 ? assistant(`working ${i}`) : user(`next ${i}`),
		);
		const late = assistant(
			`${"x".repeat(7000)} https://github.com/acme/app/pull/9`,
		);
		const jsonl = [user(opening), ...filler, late].join("\n");

		expect(parseTranscript(jsonl).some((m) => m.text.includes("SHIP-1"))).toBe(
			false,
		);
		expect(transcriptLinks(jsonl)).toEqual([
			{
				role: "user",
				text: "This task comes from a Slack thread: https://acme.slack.com/archives/D1/p123?thread_ts=1.2&cid=D1\nTicket: [SHIP-1](https://acme.atlassian.net/browse/SHIP-1)",
				at: "2026-08-10T11:51:56.283Z",
			},
			{
				role: "assistant",
				text: "https://github.com/acme/app/pull/9",
				at: null,
			},
		]);
	});

	test("links in the rules and voice samples Odin adds to a launch prompt are not the task's", () => {
		const opening = [
			"Task: find the thread",
			"Standing rules - follow each one whenever its situation comes up during this session, without being asked:\n- rule",
			"My real messages:\n- see (https://acme.atlassian.net/browse/SHIP-9)\n- https://acme.slack.com/archives/C0123/p1",
		].join("\n\n");
		const jsonl = [
			user(opening),
			assistant("Found https://acme.slack.com/archives/C0456/p2"),
		].join("\n");

		expect(transcriptLinks(jsonl)).toEqual([
			{
				role: "assistant",
				text: "Found https://acme.slack.com/archives/C0456/p2",
				at: null,
			},
		]);
	});

	test("a push reaches the links, though its turn quoted no link and arrived in a later read", async () => {
		const root = mkdtempSync(join(tmpdir(), "claude-sessions-"));
		const project = join(root, "-Users-me-dev-app");
		mkdirSync(project, { recursive: true });
		const file = join(project, "ffff1111-2222-3333-4444-555566667777.jsonl");
		const push = JSON.stringify({
			type: "assistant",
			message: {
				content: [
					{
						type: "tool_use",
						id: "t1",
						name: "Bash",
						input: {
							command: "git push origin HEAD:fix/teammate 2>&1 | tail -1",
						},
					},
				],
			},
		});
		writeFileSync(
			file,
			`${task("fix the PR")}\n${assistant("Fixing the tests now.")}\n`,
		);
		const sessionId = "ffff1111-2222-3333-4444-555566667777";
		await readTranscript({ sessionId, root });
		appendFileSync(file, `${push}\n`);
		const { links } = await readTranscript({ sessionId, root });
		expect(links.flatMap((m) => m.pushed ?? [])).toEqual(["fix/teammate"]);
		expect(transcriptLinks(readFileSync(file, "utf8"))).toEqual([
			expect.objectContaining({ text: "", pushed: ["fix/teammate"] }),
		]);
	});

	test("finds a session by id alone - a pane knows the id, not the directory", async () => {
		const transcript = await readTranscript({
			sessionId: "aaaa1111-2222-3333-4444-555566667777",
			root: fixtureRoot(),
		});
		expect(transcript.title).toBe("Rebind the board hotkey");
		expect(transcript.prompt).toBe("rebind the board hotkey");
		expect(transcript.cwd).toBe(CWD);
	});

	test("says so when no project holds that session", async () => {
		await expect(
			readTranscript({ sessionId: "nope", root: fixtureRoot() }),
		).rejects.toThrow("No transcript on this machine");
	});

	test("refuses a traversal-shaped reference", async () => {
		await expect(
			readTranscript({
				project: "../../etc",
				sessionId: "passwd",
				root: fixtureRoot(),
			}),
		).rejects.toThrow("Invalid transcript reference");
	});
});

describe("repoNameOf", () => {
	function tree() {
		return mkdtempSync(join(tmpdir(), "odin-repo-name-"));
	}

	test("names a clone after its own directory", () => {
		const root = tree();
		mkdirSync(join(root, "web-server", ".git"), { recursive: true });
		expect(repoNameOf(join(root, "web-server"))).toBe("web-server");
	});

	test("names a worktree after the repo that owns it, not its branch", () => {
		const root = tree();
		const worktree = join(root, ".worktrees", "review-6460");
		mkdirSync(worktree, { recursive: true });
		writeFileSync(
			join(worktree, ".git"),
			`gitdir: ${root}/web-server/.git/worktrees/review-6460\n`,
		);
		expect(repoNameOf(worktree)).toBe("web-server");
	});

	test("falls back to the directory name for a submodule", () => {
		const root = tree();
		const submodule = join(root, "vendored");
		mkdirSync(submodule, { recursive: true });
		writeFileSync(
			join(submodule, ".git"),
			`gitdir: ${root}/.git/modules/vendored\n`,
		);
		expect(repoNameOf(submodule)).toBe("vendored");
	});

	test("falls back to the directory name when there is no .git at all", () => {
		const root = tree();
		mkdirSync(join(root, "loose"), { recursive: true });
		expect(repoNameOf(join(root, "loose"))).toBe("loose");
	});
});

describe("workingRepoOf", () => {
	const SESSION = "bbbb1111-2222-3333-4444-555566667777";

	/** Lay out real checkouts - the resolver walks the filesystem for `.git`. */
	function repos(root: string, layout: Record<string, "clone" | "worktree">) {
		for (const [rel, kind] of Object.entries(layout)) {
			const dir = join(root, rel);
			mkdirSync(dir, { recursive: true });
			// A worktree's `.git` is a file pointing at the real gitdir.
			if (kind === "clone") mkdirSync(join(dir, ".git"), { recursive: true });
			else writeFileSync(join(dir, ".git"), "gitdir: /elsewhere\n");
		}
	}

	function transcript(root: string, cwds: string[]) {
		const project = join(root, "-Users-dan-dev");
		mkdirSync(project, { recursive: true });
		writeFileSync(
			join(project, `${SESSION}.jsonl`),
			[
				...cwds.map((cwd) => JSON.stringify({ type: "assistant", cwd })),
				"{ truncated mid-write",
			].join("\n"),
		);
	}

	function dirs() {
		return {
			root: mkdtempSync(join(tmpdir(), "claude-repo-")),
			tree: mkdtempSync(join(tmpdir(), "checkouts-")),
		};
	}

	/**
	 * The bug this replaced: every transcript entry carries the cwd of that one
	 * tool call, so "the last cwd" is wherever the agent last ran a command. A
	 * session whose work was in one repo reported another entirely after a single
	 * unrelated lookup, and the diff panel silently rendered that other repo.
	 */
	test("is the repo the session worked in, not the one it last looked at", async () => {
		const { root, tree } = dirs();
		repos(tree, { work: "clone", detour: "clone" });
		transcript(root, [
			join(tree, "work"),
			join(tree, "work/src"),
			join(tree, "work/src/deep"),
			join(tree, "detour"),
		]);

		expect(await workingRepoOf(SESSION, root)).toBe(join(tree, "work"));
	});

	/** A worktree is its own checkout: the main clone holds unrelated work. */
	test("treats a worktree as its own repo", async () => {
		const { root, tree } = dirs();
		repos(tree, { main: "clone", "main/.worktrees/feature": "worktree" });
		transcript(root, [
			join(tree, "main"),
			join(tree, "main/.worktrees/feature"),
			join(tree, "main/.worktrees/feature/src"),
		]);

		expect(await workingRepoOf(SESSION, root)).toBe(
			join(tree, "main/.worktrees/feature"),
		);
	});

	test("breaks a tie on the most recent, so the answer is stable", async () => {
		const { root, tree } = dirs();
		repos(tree, { first: "clone", second: "clone" });
		transcript(root, [join(tree, "first"), join(tree, "second")]);

		expect(await workingRepoOf(SESSION, root)).toBe(join(tree, "second"));
	});

	test("ignores directories outside any repo, however often they appear", async () => {
		const { root, tree } = dirs();
		repos(tree, { work: "clone" });
		mkdirSync(join(tree, "loose"), { recursive: true });
		transcript(root, [
			join(tree, "loose"),
			join(tree, "loose"),
			join(tree, "loose"),
			join(tree, "work"),
		]);

		expect(await workingRepoOf(SESSION, root)).toBe(join(tree, "work"));
	});

	test("is null for an unknown session, and for a repo-less transcript", async () => {
		const { root, tree } = dirs();
		mkdirSync(join(tree, "loose"), { recursive: true });
		transcript(root, [join(tree, "loose")]);

		expect(await workingRepoOf("no-such-session", root)).toBeNull();
		expect(await workingRepoOf(SESSION, root)).toBeNull();
	});

	test("prefers a nested repo over the container that holds it", () => {
		const tree = mkdtempSync(join(tmpdir(), "odin-container-"));
		const root = mkdtempSync(join(tmpdir(), "odin-projects-"));
		// `~/dev` is a repo of its own AND the directory every clone sits in, so
		// tool calls that never cd anywhere pile votes onto it. The work is in
		// the checkout it contains.
		repos(tree, { dev: "clone", "dev/acme/app": "clone" });
		transcript(root, [
			...Array(9).fill(join(tree, "dev/acme")),
			...Array(4).fill(join(tree, "dev/acme/app")),
		]);
		return expect(workingRepoOf(SESSION, root)).resolves.toBe(
			join(tree, "dev/acme/app"),
		);
	});

	test("counts a worktree as its repo, not as a rival to it", () => {
		const tree = mkdtempSync(join(tmpdir(), "odin-worktree-vote-"));
		const root = mkdtempSync(join(tmpdir(), "odin-projects-"));
		// A catch-all directory the agent keeps returning to, and a repo whose
		// work is split between its clone and a worktree of it. Neither half of
		// the split outvotes the catch-all; together they do.
		repos(tree, { dev: "clone", "dev/app": "clone" });
		const worktree = join(tree, "dev/trees/fix");
		mkdirSync(worktree, { recursive: true });
		writeFileSync(
			join(worktree, ".git"),
			`gitdir: ${join(tree, "dev/app")}/.git/worktrees/fix\n`,
		);
		transcript(root, [
			...Array(5).fill(join(tree, "dev")),
			...Array(3).fill(join(tree, "dev/app")),
			...Array(4).fill(worktree),
		]);
		return expect(workingRepoOf(SESSION, root)).resolves.toBe(worktree);
	});

	/** The shell's "cd worktree" button: the clone is busiest, the worktree is where the work is. */
	test("workingWorktreeOf finds the worktree even when the clone is busier", async () => {
		const { root, tree } = dirs();
		repos(tree, { app: "clone" });
		const worktree = join(tree, "app/.worktrees/fix");
		mkdirSync(worktree, { recursive: true });
		writeFileSync(
			join(worktree, ".git"),
			`gitdir: ${join(tree, "app")}/.git/worktrees/fix\n`,
		);
		transcript(root, [
			...Array(9).fill(join(tree, "app")),
			...Array(3).fill(worktree),
		]);
		expect(await workingRepoOf(SESSION, root)).toBe(join(tree, "app"));
		expect(await workingWorktreeOf(SESSION, root)).toBe(worktree);
	});

	/** The tally is kept while the transcript is unchanged - but not past a pruned worktree. */
	test("a worktree pruned since the last ask resolves to its clone", async () => {
		const { root, tree } = dirs();
		repos(tree, { app: "clone" });
		const worktree = join(tree, "app/.worktrees/fix");
		mkdirSync(worktree, { recursive: true });
		writeFileSync(
			join(worktree, ".git"),
			`gitdir: ${join(tree, "app")}/.git/worktrees/fix\n`,
		);
		transcript(root, Array(3).fill(worktree));
		expect(await workingRepoOf(SESSION, root)).toBe(worktree);
		rmSync(worktree, { recursive: true });
		expect(await workingRepoOf(SESSION, root)).toBe(join(tree, "app"));
	});

	/**
	 * A `cd` outside the session's working directories snaps back to the start
	 * folder, so a worktree cut beside the clone is never a cwd. Its edits are
	 * the only trace of it, and the Diff tab showed the clean clone instead.
	 */
	test("workingWorktreeOf finds a sibling worktree known only by its edits", async () => {
		const { root, tree } = dirs();
		repos(tree, { dbt: "clone" });
		const worktree = join(tree, "dbt-fix");
		mkdirSync(join(worktree, "models"), { recursive: true });
		writeFileSync(
			join(worktree, ".git"),
			`gitdir: ${join(tree, "dbt")}/.git/worktrees/dbt-fix\n`,
		);
		const project = join(root, "-Users-dan-dev");
		mkdirSync(project, { recursive: true });
		const clone = join(tree, "dbt");
		const edit = (name: string, input: Record<string, string>) =>
			JSON.stringify({
				type: "assistant",
				cwd: clone,
				message: { content: [{ type: "tool_use", name, input }] },
			});
		writeFileSync(
			join(project, `${SESSION}.jsonl`),
			[
				...Array(9).fill(JSON.stringify({ type: "assistant", cwd: clone })),
				edit("Edit", { file_path: join(worktree, "models/model.sql") }),
				edit("Read", { file_path: join(tree, "elsewhere/x.sql") }),
				JSON.stringify({ type: "assistant", cwd: clone }),
			].join("\n"),
		);

		expect(await workingRepoOf(SESSION, root)).toBe(clone);
		expect(await workingWorktreeOf(SESSION, root)).toBe(worktree);
	});

	/**
	 * A host session's transcript is mirrored here, but its folders are the
	 * host's: none exists on this computer. The host's resolver answers.
	 */
	test("workingWorktreeOf takes a resolver for folders on a remote host", async () => {
		const { root } = dirs();
		const clone = "/home/odin-alex/repos/app";
		const worktree = `${clone}/.worktrees/odin-1234abcd`;
		transcript(root, [...Array(9).fill(clone), ...Array(3).fill(worktree)]);
		const checkouts = {
			rootOf: (dir: string) => dir,
			ownerOf: (checkout: string) =>
				checkout.startsWith(`${clone}/`) ? clone : checkout,
		};
		expect(await workingWorktreeOf(SESSION, root)).toBeNull();
		expect(await workingWorktreeOf(SESSION, root, checkouts)).toBe(worktree);
		expect(await workingRepoOf(SESSION, root, checkouts)).toBe(clone);
	});

	test("transcriptDirs lists each cwd and edited file's folder once", () => {
		const text = [
			JSON.stringify({ type: "assistant", cwd: "/a" }),
			JSON.stringify({
				type: "assistant",
				cwd: "/a",
				message: {
					content: [
						{
							type: "tool_use",
							name: "Edit",
							input: { file_path: "/b/c/x.ts" },
						},
					],
				},
			}),
			"not json",
		].join("\n");
		expect(transcriptDirs(text)).toEqual(["/a", "/b/c"]);
	});

	test("workingWorktreeOf is null when the session never left the clone", async () => {
		const { root, tree } = dirs();
		repos(tree, { app: "clone" });
		transcript(root, [join(tree, "app")]);
		expect(await workingWorktreeOf(SESSION, root)).toBeNull();
	});
});

/**
 * The check behind Resume. A pane pins its conversation id at launch
 * (`--session-id`), but that is not proof Claude ever wrote the transcript -
 * one board session ran a full turn and left none, so Resume ran
 * `claude --resume <id>`, got "No conversation found with session ID" and
 * exited into a dead pane. Resume reads the transcript by id first and starts
 * a fresh session when there is none, so the message it rejects with is load
 * bearing, not cosmetic.
 */
describe("reading a session by id alone", () => {
	test("rejects an id Claude never wrote, by the message Resume matches", () => {
		const root = fixtureRoot();
		return expect(
			readTranscript({
				sessionId: "29c5f5da-1c1e-40b8-8914-4a9b89830be2",
				root,
			}),
		).rejects.toThrow("No transcript on this machine");
	});

	test("reads a session Claude did write", async () => {
		const root = fixtureRoot();
		const read = await readTranscript({
			sessionId: "bbbb1111-2222-3333-4444-555566667777",
			root,
		});
		expect(read.title).toBe("Investigate and reduce repeating Datadog logs");
	});
});

describe("transcriptOf", () => {
	test("finds a session by id alone, across projects", async () => {
		const root = fixtureRoot();
		const found = await transcriptOf(
			"bbbb1111-2222-3333-4444-555566667777",
			root,
		);
		expect(found?.path).toContain("bbbb1111-2222-3333-4444-555566667777.jsonl");
	});

	test("an id Claude never wrote is null, not a guess", async () => {
		const root = fixtureRoot();
		expect(
			await transcriptOf("29c5f5da-1c1e-40b8-8914-4a9b89830be2", root),
		).toBeNull();
	});

	test("a subagent side-conversation is not a resumable session", async () => {
		const root = fixtureRoot();
		expect(await transcriptOf("agent-x", root)).toBeNull();
	});

	test("a path pretending to be an id gets no filesystem walk", async () => {
		const root = fixtureRoot();
		expect(await transcriptOf("../../../etc/passwd", root)).toBeNull();
	});

	test("with a copy in more than one folder, the one written last wins, whichever is listed first", async () => {
		const root = mkdtempSync(join(tmpdir(), "claude-copies-"));
		const id = "cccc1111-2222-3333-4444-555566667777";
		const row = JSON.stringify({
			type: "user",
			cwd: "/home/ubuntu",
			message: { role: "user", content: "Task: x" },
		});
		for (const project of ["-Users-dan-dev-app", "-home-ubuntu"]) {
			mkdirSync(join(root, project));
			writeFileSync(join(root, project, `${id}.jsonl`), `${row}\n`);
		}
		const wrote = (project: string, at: string) =>
			utimesSync(
				join(root, project, `${id}.jsonl`),
				new Date(at),
				new Date(at),
			);
		// Run on this computer left a copy under the local checkout; the session
		// then went back to the host, whose mirror is the one still growing.
		wrote("-Users-dan-dev-app", "2026-10-21T14:33:00Z");
		wrote("-home-ubuntu", "2026-10-21T17:06:00Z");
		expect((await transcriptOf(id, root))?.path).toContain("/-home-ubuntu/");
		// Moved here again and went on here.
		wrote("-Users-dan-dev-app", "2026-10-21T18:00:00Z");
		expect((await transcriptOf(id, root))?.path).toContain(
			"/-Users-dan-dev-app/",
		);
	});
});

describe("forgetCopies", () => {
	test("a copy written to a new folder after a lookup wins at once, once forgotten", async () => {
		const root = mkdtempSync(join(tmpdir(), "claude-forget-"));
		const id = "eeee1111-2222-3333-4444-555566667777";
		const row = `${JSON.stringify({ type: "user", cwd: "/home/ubuntu/app", message: { role: "user", content: "x" } })}\n`;
		mkdirSync(join(root, "-home-ubuntu-app"));
		writeFileSync(join(root, "-home-ubuntu-app", `${id}.jsonl`), row);
		// The host's mirror, looked up (and remembered) by a polling chat view.
		expect((await transcriptOf(id, root))?.path).toContain(
			"/-home-ubuntu-app/",
		);
		// Run on this computer writes the conversation under its new folder.
		mkdirSync(join(root, "-Users-me-app"));
		writeFileSync(join(root, "-Users-me-app", `${id}.jsonl`), row);
		utimesSync(
			join(root, "-home-ubuntu-app", `${id}.jsonl`),
			new Date("2026-10-21T14:00:00Z"),
			new Date("2026-10-21T14:00:00Z"),
		);
		// Remembered folders only: the new copy is not seen yet.
		expect((await transcriptOf(id, root))?.path).toContain(
			"/-home-ubuntu-app/",
		);
		forgetCopies(id);
		expect((await transcriptOf(id, root))?.path).toContain("/-Users-me-app/");
	});
});

describe("readTranscript's local", () => {
	const row = (cwd: string, text: string) =>
		JSON.stringify({
			type: "user",
			cwd,
			timestamp: "2026-10-21T16:00:00.000Z",
			message: { role: "user", content: text },
		});
	const id = "dddd1111-2222-3333-4444-555566667777";

	test("a session moved here from the host that went on here is local", async () => {
		const root = mkdtempSync(join(tmpdir(), "claude-moved-"));
		mkdirSync(join(root, "-Users-dan-dev-app"));
		writeFileSync(
			join(root, "-Users-dan-dev-app", `${id}.jsonl`),
			`${row("/home/odin-host", "Task: x")}\n${row(`${homedir()}/dev/app`, "go on")}\n`,
		);
		expect((await readTranscript({ sessionId: id, root })).local).toBe(true);
	});

	test("names the folder it is filed under, whichever turn ran there", async () => {
		const root = mkdtempSync(join(tmpdir(), "claude-filed-"));
		mkdirSync(join(root, "-Users-me-dev-app--worktrees-fix"));
		writeFileSync(
			join(root, "-Users-me-dev-app--worktrees-fix", `${id}.jsonl`),
			`${row("/home/odin-host", "Task: x")}\n${row("/Users/me", "moved")}\n${row("/Users/me/dev/app/.worktrees/fix", "go on")}\n${row("/Users/me", "back")}\n`,
		);
		expect((await readTranscript({ sessionId: id, root })).filedCwd).toBe(
			"/Users/me/dev/app/.worktrees/fix",
		);
	});

	test("a session whose every turn ran on the host is not", async () => {
		const root = mkdtempSync(join(tmpdir(), "claude-hosted-"));
		mkdirSync(join(root, "-home-odin-host"));
		writeFileSync(
			join(root, "-home-odin-host", `${id}.jsonl`),
			`${row("/home/odin-host", "Task: x")}\n${row("/home/odin-host/repos/app", "go on")}\n`,
		);
		expect((await readTranscript({ sessionId: id, root })).local).toBe(false);
	});

	test("a host's mirror with a short run here in its middle is not", async () => {
		const root = mkdtempSync(join(tmpdir(), "claude-mirror-"));
		mkdirSync(join(root, "-home-odin-host"));
		writeFileSync(
			join(root, "-home-odin-host", `${id}.jsonl`),
			`${row("/home/odin-host", "Task: x")}\n${row(homedir(), "run here")}\n${row("/home/odin-host/repos/app", "back on the host")}\n`,
		);
		expect((await readTranscript({ sessionId: id, root })).local).toBe(false);
	});

	test("a session that started here and ended in a folder since deleted is still local", async () => {
		const root = mkdtempSync(join(tmpdir(), "claude-tmp-"));
		mkdirSync(join(root, "-Users-dan-dev-app"));
		writeFileSync(
			join(root, "-Users-dan-dev-app", `${id}.jsonl`),
			`${row(`${homedir()}/dev/app`, "Task: x")}\n${row("/private/var/gone/x", "done")}\n`,
		);
		expect((await readTranscript({ sessionId: id, root })).local).toBe(true);
	});
});

describe("readTranscript's cache", () => {
	const row = (text: string) =>
		JSON.stringify({
			type: "user",
			cwd: `${homedir()}/dev/app`,
			timestamp: "2026-10-26T09:00:00.000Z",
			message: { role: "user", content: text },
		});
	const id = "eeee1111-2222-3333-4444-555566667777";

	test("an unchanged file answers from the last parse; a grown one is read again", async () => {
		const root = mkdtempSync(join(tmpdir(), "claude-cache-"));
		mkdirSync(join(root, "-Users-dan-dev-app"));
		const file = join(root, "-Users-dan-dev-app", `${id}.jsonl`);
		writeFileSync(file, `${row("Task: first")}\n`);
		const first = await readTranscript({ sessionId: id, root });
		const again = await readTranscript({ sessionId: id, root });
		expect(again.messages).toBe(first.messages);

		writeFileSync(file, `${row("Task: first")}\n${row("and a second ask")}\n`);
		const grown = await readTranscript({ sessionId: id, root });
		expect(grown.messages).not.toBe(first.messages);
		expect(grown.messages.map((m) => m.text)).toContain("and a second ask");
	});
});

describe("activeLoop", () => {
	const call = (name: string, input: object, at = "2026-09-23T10:00:00.000Z") =>
		JSON.stringify({
			type: "assistant",
			timestamp: at,
			message: { content: [{ type: "tool_use", id: "t", name, input }] },
		});
	const now = Date.parse("2026-09-23T10:05:00.000Z");

	test("a recurring cron is a loop until it's deleted", () => {
		const created = call("CronCreate", {
			cron: "*/5 * * * *",
			prompt: "check CI",
		});
		expect(activeLoop(created, now)).toEqual({
			kind: "cron",
			schedule: "*/5 * * * *",
			prompt: "check CI",
		});
		expect(
			activeLoop(`${created}\n${call("CronDelete", { id: "x" })}`, now),
		).toBeNull();
		expect(
			activeLoop(
				call("CronCreate", {
					cron: "1 9 * * *",
					prompt: "p",
					recurring: false,
				}),
				now,
			),
		).toBeNull();
	});

	test("a cron with no run left before it expires is no loop", () => {
		// "Tonight only": recurring, but its date comes round again in a year.
		const at = (day: number) => new Date(2026, 8, day, 12);
		const tonight = call(
			"CronCreate",
			{ cron: "13,43 0-7 24 9 *", prompt: "p" },
			at(23).toISOString(),
		);
		expect(activeLoop(tonight, at(23).getTime())?.kind).toBe("cron");
		expect(activeLoop(tonight, at(24).getTime())).toBeNull();
	});

	test("a self-paced wakeup holds until it's overdue or stopped", () => {
		const wake = call("ScheduleWakeup", { delaySeconds: 600, prompt: "go" });
		expect(activeLoop(wake, now)?.kind).toBe("wakeup");
		expect(activeLoop(wake, now + 60 * 60_000)).toBeNull();
		expect(
			activeLoop(`${wake}\n${call("ScheduleWakeup", { stop: true })}`, now),
		).toBeNull();
	});

	test("no schedule, no loop", () => {
		expect(activeLoop(user("/loop 5m check CI"), now)).toBeNull();
	});
});

describe("sessionLoop", () => {
	test("reads the loop by session id and sees it deleted", async () => {
		const root = mkdtempSync(join(tmpdir(), "odin-loop-"));
		mkdirSync(join(root, "-proj"));
		const id = "5e1a4ef8-2bac-4d85-8185-cb095809e14d";
		const file = join(root, "-proj", `${id}.jsonl`);
		const call = (name: string, input: object) =>
			JSON.stringify({
				type: "assistant",
				timestamp: "2026-10-12T12:00:00.000Z",
				message: { content: [{ type: "tool_use", id: "t", name, input }] },
			});
		const created = call("CronCreate", { cron: "7 */12 * * *", prompt: "p" });
		writeFileSync(file, created);
		const now = Date.parse("2026-10-14T12:00:00.000Z");
		expect((await sessionLoop(id, root, now))?.schedule).toBe("7 */12 * * *");
		writeFileSync(file, `${created}\n${call("CronDelete", { id: "x" })}`);
		expect(await sessionLoop(id, root, now + 2 * 60 * 60_000)).toBeNull();
		expect(await sessionLoop("nope", root, now)).toBeNull();
	});
});

describe("ruleFirings", () => {
	const RULES = `${PR_RULES_HEADER}\n- When you open a PR: run /custom-review`;
	const bash = (id: string, command: string, output: string, rules = RULES) => [
		{
			type: "assistant",
			message: {
				content: [{ type: "tool_use", id, name: "Bash", input: { command } }],
			},
		},
		{
			type: "user",
			message: {
				content: [{ type: "tool_result", tool_use_id: id, content: output }],
			},
		},
		{
			type: "attachment",
			attachment: {
				type: "hook_additional_context",
				content: [rules],
				toolUseID: id,
			},
		},
	];
	const jsonl = (...entries: unknown[][]) =>
		entries
			.flat()
			.map((e) => JSON.stringify(e))
			.join("\n");

	test("pins each firing to the PR it opened, then to that PR on later pushes", () => {
		const firings = ruleFirings(
			jsonl(
				bash(
					"a",
					"git push -u origin x && gh pr create --fill",
					"https://github.com/o/r/pull/7\n",
				),
				bash(
					"b",
					`cd x && T=1 git -c "credential.helper=!f(){ echo a; };f" push -q; GH_TOKEN=$T gh pr edit 7`,
					"",
				),
			),
		);
		expect(firings).toEqual([
			{
				rule: "When you open a PR: run /custom-review",
				on: ["https://github.com/o/r/pull/7"],
			},
		]);
	});

	test("skips the hook firing on a command that only mentions git push", () => {
		expect(
			ruleFirings(
				jsonl(
					bash(
						"a",
						"cat odin-rules.ts",
						'const X = "git push"; https://github.com/o/r/pull/7',
					),
				),
			),
		).toEqual([]);
	});

	test("drops a repo-pinned rule on a PR in another repo", () => {
		const pinned = [
			PR_RULES_HEADER,
			"- When you open a PR (except in the repo at /src/odin): review",
			"- When you open a PR (only in the repo at /src/odin): auto merge",
		].join("\n");
		const open = (id: string, pr: string) =>
			bash(id, "gh pr create --fill", pr, pinned);
		expect(
			ruleFirings(
				jsonl(
					open("a", "https://github.com/o/other/pull/1"),
					open("b", "https://github.com/o/odin/pull/2"),
				),
			),
		).toEqual([
			{
				rule: "When you open a PR (except in the repo at /src/odin): review",
				on: ["https://github.com/o/other/pull/1"],
			},
			{
				rule: "When you open a PR (only in the repo at /src/odin): auto merge",
				on: ["https://github.com/o/odin/pull/2"],
			},
		]);
	});
});

// Ping me watches where the session left a draft: you wait for the answer there.
test("slackDrafts: a thread draft keeps its thread, a DM draft its moment", () => {
	const draft = (input: Record<string, string>, timestamp: string) =>
		JSON.stringify({
			timestamp,
			message: {
				content: [
					{
						type: "tool_use",
						name: "mcp__plugin_slack_slack__slack_send_message_draft",
						input,
					},
				],
			},
		});
	const jsonl = [
		draft(
			{ channel_id: "C1", thread_ts: "1792056367.166909", message: "a" },
			"2026-10-19T12:00:00.000Z",
		),
		draft({ channel_id: "C2", message: "b" }, "2026-10-19T12:00:05.000Z"),
		draft(
			{ channel_id: "C1", thread_ts: "1792056367.166909", message: "c" },
			"2026-10-19T13:00:00.000Z",
		),
	].join("\n");
	expect(slackDrafts(jsonl)).toEqual([
		"C1:1792056367.166909",
		"C2:1792411205.000000",
	]);
	expect(slackDraftCalls(jsonl).map((call) => call.text)).toEqual([
		"a",
		"b",
		"c",
	]);
});

describe("ranHere", () => {
	test("a host's cwd is not this computer's, even with its transcript mirrored here", () => {
		expect(ranHere("/home/ubuntu/repos/odin/.worktrees/odin-8c62a2d3")).toBe(
			false,
		);
	});
	test("a pruned worktree under home still ran here", () => {
		expect(ranHere(`${homedir()}/dev/odin/.worktrees/gone-${Date.now()}`)).toBe(
			true,
		);
	});
	test("an existing folder, or none recorded, counts as here", () => {
		expect(ranHere(tmpdir())).toBe(true);
		expect(ranHere(null)).toBe(true);
	});
});

test("transcriptTail reads only the log's end, from a whole line", async () => {
	const root = mkdtempSync(join(tmpdir(), "claude-tail-"));
	mkdirSync(join(root, "proj"));
	const line = (role: "user" | "assistant", text: string) =>
		JSON.stringify({ type: role, message: { role, content: text } });
	const lines = [
		line("assistant", "x".repeat(500)),
		line("assistant", "second"),
		line("assistant", "third"),
	];
	writeFileSync(join(root, "proj", "tail-1.jsonl"), `${lines.join("\n")}\n`);
	// Starts inside the first line: it's dropped, the rest parse.
	const bytes = lines[1].length + lines[2].length + 20;
	const messages = await transcriptTail({ sessionId: "tail-1", bytes, root });
	expect(messages.map((m) => m.text)).toEqual(["second", "third"]);
});

test("parseTranscript keeps a message sent while Claude was working", () => {
	const jsonl = [
		JSON.stringify({
			type: "attachment",
			attachment: { type: "queued_command", prompt: "also scroll down" },
			timestamp: "2026-10-21T10:00:00Z",
		}),
	].join("\n");
	expect(parseTranscript(jsonl)).toEqual([
		{
			role: "user",
			text: "also scroll down",
			at: "2026-10-21T10:00:00Z",
			queued: true,
		},
	]);
});

test("a gh pr create behind `command` or a token still opens the PR", () => {
	expect(opensPr('GH_TOKEN=$KEY command gh pr create -R a/b --title "x"')).toBe(
		true,
	);
	expect(opensPr("env GH_TOKEN=x gh pr create --fill")).toBe(true);
	expect(opensPr('grep -n "command gh pr create" a.ts')).toBe(false);
});

test("a curl POST to the REST pulls endpoint opens the PR, other curls don't", () => {
	expect(
		opensPr(
			"jq -n '{draft:true}' | curl -s -X POST -H \"Authorization: Bearer $KEY\" https://api.github.com/repos/a/b/pulls -d @- | jq -r .html_url",
		),
	).toBe(true);
	expect(
		opensPr(
			"curl -s --request POST https://api.github.com/repos/a/b/pulls -d @pr.json",
		),
	).toBe(true);
	expect(
		opensPr(
			'curl -s "https://api.github.com/repos/a/b/pulls?head=a:x&state=all"',
		),
	).toBe(false);
	expect(
		opensPr(
			"curl -s -X POST https://api.github.com/repos/a/b/pulls/9/comments -d @c.json",
		),
	).toBe(false);
	expect(opensPr('grep -n "curl -X POST" api.github.com/repos/a/b/pulls')).toBe(
		false,
	);
});

describe("clip - a long message keeps its ACTION ITEMS", () => {
	test("short text is untouched", () => {
		expect(clip("hello", 100)).toBe("hello");
	});
	test("the middle goes, the items stay", () => {
		const text = `${"x".repeat(200)}\n\nACTION ITEMS:\n1. Merge it`;
		const out = clip(text, 100);
		expect(out.length).toBeLessThanOrEqual(130);
		expect(out.endsWith("ACTION ITEMS:\n1. Merge it")).toBe(true);
		expect(out).toContain("…[truncated]");
	});
	test("no items: cut at the end as before", () => {
		expect(clip("y".repeat(200), 100)).toBe(`${"y".repeat(100)}\n…[truncated]`);
	});
});

describe("parseTranscript - only what you said is yours", () => {
	const line = (entry: object) => JSON.stringify(entry);
	test("a Ping me when... check that found nothing is left out", () => {
		const check = line({
			type: "user",
			isMeta: true,
			promptSource: "system",
			turnOrigin: "scheduled",
			message: { content: "Did Alex reply? Then say ODIN PING 7: NEW" },
		});
		const said = (text: string) =>
			line({
				type: "assistant",
				message: { content: [{ type: "text", text }] },
			});
		const jsonl = [
			said("Watching."),
			check,
			said("No reply yet; still watching."),
			check,
			said("ODIN PING 7: NEW - Alex replied"),
		].join("\n");
		expect(parseTranscript(jsonl).map((m) => m.text)).toEqual([
			"Watching.",
			"ODIN PING 7: NEW - Alex replied",
		]);
	});
	const queued = (prompt: unknown, origin?: object) =>
		line({
			type: "attachment",
			timestamp: "2026-10-23T10:00:00Z",
			attachment: { type: "queued_command", prompt, ...(origin && { origin }) },
		});
	test("a background agent's notice is not your message", () => {
		const jsonl = [
			queued(
				"<task-notification>\n<task-id>a1</task-id>\n</task-notification>",
			),
			queued("note from agent", { kind: "task" }),
			queued("Feature parity please", { kind: "human" }),
		].join("\n");
		expect(parseTranscript(jsonl).map((m) => m.text)).toEqual([
			"Feature parity please",
		]);
	});
	test("a message queued mid-turn keeps its pasted image", () => {
		const jsonl = queued(
			[
				{ type: "text", text: "Also this[Image #2]" },
				{
					type: "image",
					source: { type: "base64", media_type: "image/jpeg", data: "AAA" },
				},
			],
			{ kind: "human" },
		);
		const [message] = parseTranscript(jsonl, 500, 6000, true);
		expect(message.images).toEqual(["data:image/jpeg;base64,AAA"]);
	});
	test("an image you sent keeps its file, sent idle or mid-turn", () => {
		const jsonl = [
			line({
				type: "user",
				promptSource: "typed",
				message: { content: [{ type: "text", text: "[Image #1] wide" }] },
			}),
			line({
				type: "user",
				isMeta: true,
				message: {
					content: [{ type: "text", text: "[Image: source: /tmp/a b.png]" }],
				},
			}),
			line({
				type: "attachment",
				attachment: {
					type: "queued_command",
					prompt: "[Image #2]",
					inlinedImagePaths: ["/tmp/c.png"],
				},
			}),
		].join("\n");
		expect(parseTranscript(jsonl).map((m) => m.imagePaths)).toEqual([
			["/tmp/a b.png"],
			["/tmp/c.png"],
		]);
	});
	test("reminders go, a slash command is itself", () => {
		expect(spokenText("hi<system-reminder>x</system-reminder>")).toBe("hi");
		expect(spokenText("<command-name>/triage</command-name>")).toBe("/triage");
		expect(
			spokenText("<local-command-stdout>x</local-command-stdout>"),
		).toBeNull();
	});
});

test("clip keeps the `!` blocks above the items too", () => {
	const text = `${"x".repeat(300)}\n\nPreview:\n\`\`\`\n! git log -1\n\`\`\`\n\nACTION ITEMS:\n1. Run it`;
	const out = clip(text, 150);
	expect(out).toContain("! git log -1");
	expect(out.endsWith("1. Run it")).toBe(true);
});

test("parseTranscript - a `!` run is one shell message, output folded in", () => {
	const user = (content: string) =>
		JSON.stringify({
			type: "user",
			timestamp: "2026-10-23T10:00:00Z",
			message: { role: "user", content },
		});
	const jsonl = [
		user("<bash-input>git log -1</bash-input>"),
		user("<bash-stdout>abc123 Fix</bash-stdout><bash-stderr></bash-stderr>"),
	].join("\n");
	expect(parseTranscript(jsonl)).toEqual([]);
	const [run] = parseTranscript(jsonl, 60, 6000, false, true);
	expect(run.shell).toEqual({
		command: "git log -1",
		stdout: "abc123 Fix",
		stderr: "",
	});
	expect(run.text).toBe("git log -1");
});

describe("pendingPrompt - the question or plan Claude waits on", () => {
	const call = (id: string, name: string, input: object = {}) =>
		JSON.stringify({
			type: "assistant",
			message: { content: [{ type: "tool_use", id, name, input }] },
		});
	const result = (id: string) =>
		JSON.stringify({
			type: "user",
			message: { content: [{ type: "tool_result", tool_use_id: id }] },
		});
	const ask = {
		questions: [{ question: "Which?", options: [{ label: "A" }] }],
	};
	test("an unanswered question is the prompt", () => {
		expect(
			pendingPrompt(
				[call("t1", "Bash"), call("t2", "AskUserQuestion", ask)].join("\n"),
			),
		).toEqual({
			id: "t2",
			name: "AskUserQuestion",
			input: ask,
		});
	});
	test("answered, or followed by another tool call: none", () => {
		expect(
			pendingPrompt(
				[call("t2", "ExitPlanMode", { plan: "x" }), result("t2")].join("\n"),
			),
		).toBeNull();
		expect(
			pendingPrompt(
				[call("t2", "AskUserQuestion", ask), call("t3", "Bash")].join("\n"),
			),
		).toBeNull();
	});
	test("a subagent's call doesn't count", () => {
		const side = JSON.stringify({
			type: "assistant",
			isSidechain: true,
			message: {
				content: [
					{ type: "tool_use", id: "s1", name: "AskUserQuestion", input: ask },
				],
			},
		});
		expect(pendingPrompt(side)).toBeNull();
	});
});

describe("turnSteps - what Claude ran since your last message", () => {
	const typed = (text: string, at: string) =>
		JSON.stringify({
			type: "user",
			promptSource: "typed",
			timestamp: at,
			message: { content: text },
		});
	const call = (id: string, name: string, input: object, msg = "m1", out = 0) =>
		JSON.stringify({
			type: "assistant",
			message: {
				id: msg,
				usage: { output_tokens: out },
				content: [{ type: "tool_use", id, name, input }],
			},
		});
	const result = (id: string, error = false) =>
		JSON.stringify({
			type: "user",
			message: {
				content: [{ type: "tool_result", tool_use_id: id, is_error: error }],
			},
		});
	test("only the turn under way, named the board's way, with done and failed", () => {
		const turn = turnSteps(
			[
				typed("first", "2026-10-23T10:00:00Z"),
				call("a", "Read", { file_path: "/x/old.ts" }),
				result("a"),
				typed("second", "2026-10-23T11:00:00Z"),
				call(
					"b",
					"Bash",
					{ command: "bun test", description: "Run the tests" },
					"m2",
					300,
				),
				result("b", true),
				call("c", "Edit", { file_path: "/repo/src/app.ts" }, "m3", 120),
			].join("\n"),
		);
		expect(turn).toEqual({
			start: "2026-10-23T11:00:00Z",
			tokens: 420,
			total: 2,
			steps: [
				{ id: "b", text: "Run the tests", done: true, error: true },
				{ id: "c", text: "Edited app.ts", done: false, error: false },
			],
		});
	});
	test("no message of yours in the log: no turn", () => {
		expect(turnSteps(call("a", "Read", { file_path: "/x" }))).toBeNull();
	});
	const said = (text: string, stop: string, at: string) =>
		JSON.stringify({
			type: "assistant",
			timestamp: at,
			message: {
				id: "end",
				stop_reason: stop,
				content: [{ type: "text", text }],
			},
		});
	const finished = [
		typed("first", "2026-10-23T01:00:00Z"),
		call("a", "Read", { file_path: "/x/old.ts" }),
		result("a"),
		said("Done.", "end_turn", "2026-10-23T01:05:00Z"),
	];
	test("a finished turn is not the one under way: your next message isn't in the log yet", () => {
		expect(turnSteps(finished.join("\n"))).toBeNull();
	});
	test("words before a tool call don't end the turn", () => {
		const turn = turnSteps(
			[...finished.slice(0, 3), said("Next.", "tool_use", "x")].join("\n"),
		);
		expect(turn?.start).toBe("2026-10-23T01:00:00Z");
	});
	test("an interrupted turn is over too", () => {
		const stopped = JSON.stringify({
			type: "user",
			message: { content: "[Request interrupted by user]" },
		});
		expect(turnSteps([...finished.slice(0, 3), stopped].join("\n"))).toBeNull();
	});
	test("Claude woken by a background task hours later counts from there", () => {
		const woken = JSON.stringify({
			...JSON.parse(call("b", "Bash", { command: "ls" }, "m9", 50)),
			timestamp: "2026-10-23T11:00:00Z",
		});
		const turn = turnSteps([...finished, woken].join("\n"));
		expect(turn?.start).toBe("2026-10-23T11:00:00Z");
		expect(turn?.total).toBe(1);
		expect(turn?.tokens).toBe(50);
	});
});

test("pushedBranches reads the branch each git push sends to", () => {
	expect(
		pushedBranches("git push -q origin HEAD:fix/retry 2>&1 | tail -2"),
	).toEqual(["fix/retry"]);
	expect(
		pushedBranches("git add a && git commit -m x && git push -u origin feat/x"),
	).toEqual(["feat/x"]);
	expect(
		pushedBranches(
			"git -c credential.helper= push https://github.com/a/b.git feat/y:feat/y",
		),
	).toEqual(["feat/y"]);
	expect(
		pushedBranches("git push --force-with-lease origin +refs/heads/z"),
	).toEqual(["z"]);
	expect(pushedBranches("git push")).toEqual([]);
	expect(pushedBranches("git log --grep push")).toEqual([]);
});

test("a push is kept on the transcript's latest message", () => {
	const jsonl = [
		JSON.stringify({
			type: "assistant",
			message: { content: [{ type: "text", text: "Merging the base in." }] },
			timestamp: "2026-10-21T10:00:00Z",
		}),
		JSON.stringify({
			type: "assistant",
			message: {
				content: [
					{
						type: "tool_use",
						id: "t1",
						name: "Bash",
						input: {
							command:
								"git merge origin/main && git push -q origin HEAD:fix/retry",
						},
					},
				],
			},
			timestamp: "2026-10-21T10:01:00Z",
		}),
	].join("\n");
	expect(parseTranscript(jsonl)).toEqual([
		{
			role: "assistant",
			text: "Merging the base in.",
			at: "2026-10-21T10:00:00Z",
			pushed: ["fix/retry"],
		},
	]);
});
