import { describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	claudePrint,
	digest,
	parseBrief,
	warmBriefs,
	writeBrief,
} from "./summarize";

/**
 * A fresh session id per fixture. The queue, the in-flight map and the loaded
 * cache are module state, so two tests sharing an id share each other's state.
 */
let seq = 0;
const nextSession = () =>
	`aaaa1111-2222-3333-4444-${String(++seq).padStart(12, "0")}`;

/**
 * A store holding one session, plus a stand-in for the `claude` binary that
 * counts its runs - so the caching can be checked without a 15s model call.
 */
function fixture(session: string = nextSession()) {
	const root = mkdtempSync(join(tmpdir(), "summarize-"));
	const project = join(root, "-Users-dan-dev-private-odin");
	mkdirSync(project, { recursive: true });
	const transcript = join(project, `${session}.jsonl`);
	writeFileSync(
		transcript,
		[
			JSON.stringify({
				type: "user",
				promptSource: "typed",
				cwd: "/x",
				message: { role: "user", content: "make the coupons" },
			}),
			JSON.stringify({
				type: "assistant",
				timestamp: "2026-10-14T10:00:00.000Z",
				message: {
					role: "assistant",
					content: [{ type: "text", text: "did" }],
				},
			}),
		].join("\n"),
	);
	const runs = join(root, "runs");
	writeFileSync(runs, "");
	const bin = join(root, "fake-claude.sh");
	// Like the real thing, it files a transcript of its own run under
	// --session-id - the litter writeBrief has to clear up after itself.
	writeFileSync(
		bin,
		[
			"#!/bin/sh",
			`echo x >> ${runs}`,
			"while [ $# -gt 0 ]; do",
			`  [ "$1" = "--session-id" ] && echo '{}' > ${project}/"$2".jsonl`,
			"  shift",
			"done",
			'echo "TITLE: t"',
			'echo "GOAL: g"',
			'echo "STATUS: s"',
			'echo "NEXT: n"',
			'echo "LAST: l"',
			'echo "URGENCY: needs-you"',
			"",
		].join("\n"),
	);
	chmodSync(bin, 0o755);
	return {
		session,
		root,
		bin,
		project,
		transcript,
		cachePath: join(root, "briefs.json"),
		runCount: () =>
			readFileSync(runs, "utf-8").trim().split("\n").filter(Boolean).length,
	};
}

describe("writeBrief", () => {
	test("runs claude without the shell's ANTHROPIC_API_KEY", async () => {
		const { session, root, cachePath } = fixture();
		const bin = join(root, "key-claude.sh");
		writeFileSync(
			bin,
			[
				"#!/bin/sh",
				'[ -n "$ANTHROPIC_API_KEY" ] && echo "TITLE: key=$ANTHROPIC_API_KEY" || echo "TITLE: key=none"',
				'echo "GOAL: g"',
				"",
			].join("\n"),
		);
		chmodSync(bin, 0o755);
		const saved = process.env.ANTHROPIC_API_KEY;
		process.env.ANTHROPIC_API_KEY = "stale";
		try {
			const brief = await writeBrief({
				sessionId: session,
				claudeBin: bin,
				root,
				cachePath,
			});
			expect(brief.title).toBe("key=none");
		} finally {
			if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
			else process.env.ANTHROPIC_API_KEY = saved;
		}
	});

	test("runs the model once, then serves the cached brief", async () => {
		const { session, root, bin, cachePath, runCount } = fixture();
		const first = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(first).toMatchObject({ goal: "g", status: "s", next: "n" });
		expect(first.cached).toBe(false);

		const second = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(second.cached).toBe(true);
		expect(second.goal).toBe("g");
		expect(runCount()).toBe(1);
	});

	test("stamps the brief with the reply its LAST describes", async () => {
		const { session, root, bin, cachePath } = fixture();
		const brief = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(brief).toMatchObject({
			last: "l",
			urgency: "needs-you",
			replyAt: "2026-10-14T10:00:00.000Z",
		});
		const { urgencies } = await warmBriefs([session], {
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(urgencies[session]).toEqual({
			urgency: "needs-you",
			replyAt: "2026-10-14T10:00:00.000Z",
		});
	});

	test("the brief survives a restart - it is read back off disk", async () => {
		const { session, root, bin, cachePath, runCount } = fixture();
		await writeBrief({ sessionId: session, claudeBin: bin, root, cachePath });
		expect(JSON.parse(readFileSync(cachePath, "utf-8"))[session].brief).toEqual(
			{
				title: "t",
				goal: "g",
				done: null,
				status: "s",
				next: "n",
				tags: [],
				last: "l",
				urgency: "needs-you",
				replyAt: "2026-10-14T10:00:00.000Z",
				explain: null,
				raw: null,
			},
		);

		// A restart loses the in-memory map. Point the module at another cache and
		// back, which forces the reload from disk that a cold start does.
		const other = fixture();
		await writeBrief({
			sessionId: other.session,
			claudeBin: other.bin,
			root: other.root,
			cachePath: other.cachePath,
		});

		const afterRestart = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(afterRestart.cached).toBe(true);
		expect(afterRestart.goal).toBe("g");
		expect(runCount()).toBe(1);
	});

	test("rewrites the brief once the session says something new", async () => {
		const { session, root, bin, transcript, cachePath, runCount } = fixture();
		const t0 = Date.now();
		await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
			now: t0,
		});
		// The agent took another turn, and the brief has gone cold.
		const later = new Date(t0 + 60_000);
		utimesSync(transcript, later, later);
		const after = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
			now: t0 + 6 * 60_000,
		});
		expect(after.cached).toBe(false);
		expect(runCount()).toBe(2);
	});

	test("only one model run is in flight per session", async () => {
		const { session, root, bin, cachePath, runCount } = fixture();
		const [a, b] = await Promise.all([
			writeBrief({ sessionId: session, claudeBin: bin, root, cachePath }),
			writeBrief({ sessionId: session, claudeBin: bin, root, cachePath }),
		]);
		expect(a.goal).toBe("g");
		expect(b.goal).toBe("g");
		expect(runCount()).toBe(1);
	});

	test("a cold brief is rewritten once the session moves on", async () => {
		const { session, root, bin, transcript, cachePath, runCount } = fixture();
		const t0 = Date.now();
		await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
			now: t0,
		});
		const later = new Date(t0 + 60_000);
		utimesSync(transcript, later, later);
		// Same transcript change, but the last brief is minutes old now.
		const after = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
			now: t0 + 6 * 60_000,
		});
		expect(after.cached).toBe(false);
		expect(runCount()).toBe(2);
	});

	test("a busy session is not re-summarised on every write", async () => {
		const { session, root, bin, transcript, cachePath, runCount } = fixture();
		const t0 = Date.now();
		await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
			now: t0,
		});
		// The agent wrote another turn seconds later - too soon to pay for a rewrite.
		const later = new Date(t0 + 30_000);
		utimesSync(transcript, later, later);
		const again = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
			now: t0 + 60_000,
		});
		expect(again.cached).toBe(true);
		expect(runCount()).toBe(1);
	});

	test("leaves no transcript of its own behind", async () => {
		const { session, root, bin, project, cachePath } = fixture();
		await writeBrief({ sessionId: session, claudeBin: bin, root, cachePath });
		// Only the session being summarised - the summarising run's own transcript
		// is gone, or Task History fills with sessions nobody started.
		expect(readdirSync(project)).toEqual([`${session}.jsonl`]);
	});

	test("says so when the session has no transcript here", async () => {
		const { root, bin, cachePath } = fixture();
		await expect(
			writeBrief({
				sessionId: "bbbb2222-0000-0000-0000-000000000000",
				claudeBin: bin,
				root,
				cachePath,
			}),
		).rejects.toThrow("No transcript on this machine");
	});

	test("a failed run reports claude's reason, not the prompt it was given", async () => {
		const { session, root, cachePath } = fixture();
		const bin = join(root, "broken-claude.sh");
		writeFileSync(
			bin,
			"#!/bin/sh\necho 'API Error: 529 overloaded' >&2\nexit 1\n",
		);
		chmodSync(bin, 0o755);
		const error = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
		}).catch((e: Error) => e);
		expect((error as Error).message).toBe(
			"claude -p failed (exit 1): API Error: 529 overloaded",
		);
	});
});

describe("warmBriefs", () => {
	/** The queue drains in the background; wait for the file it writes. */
	async function settle(cachePath: string, tries = 60) {
		for (let i = 0; i < tries; i++) {
			if (existsSync(cachePath)) return;
			await new Promise((r) => setTimeout(r, 50));
		}
	}

	test("writes a brief before anyone opens the session", async () => {
		const { session, root, bin, cachePath, runCount } = fixture();
		const { queued } = await warmBriefs([session], {
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(queued).toBe(1);
		await settle(cachePath);
		expect(runCount()).toBe(1);

		// Opening the drawer now costs a stat, not a model call.
		const opened = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(opened.cached).toBe(true);
		expect(runCount()).toBe(1);
	});

	test("rewrites a brief cached before the title was asked for", async () => {
		const { session, root, bin, cachePath, runCount } = fixture();
		// A cache file from the last version: same shape, no version stamp.
		writeFileSync(
			cachePath,
			JSON.stringify({
				[session]: {
					mtimeMs: statSync(
						join(root, "-Users-dan-dev-private-odin", `${session}.jsonl`),
					).mtimeMs,
					writtenAt: Date.now(),
					brief: { goal: "g", status: "s", next: "n", tags: [], raw: null },
				},
			}),
		);
		const brief = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(runCount()).toBe(1);
		expect(brief.title).toBe("t");
	});

	test("rewrites an untitled brief once the transcript moves, without waiting", async () => {
		const { session, root, bin, cachePath, runCount } = fixture();
		// Written 36s into a launch that was only an image: nothing to title yet.
		writeFileSync(
			cachePath,
			JSON.stringify({
				[session]: {
					mtimeMs: 0,
					writtenAt: Date.now(),
					brief: {
						title: null,
						goal: null,
						status: null,
						next: null,
						tags: [],
						raw: "?",
					},
					version: 4,
				},
			}),
		);
		const brief = await writeBrief({
			sessionId: session,
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(runCount()).toBe(1);
		expect(brief.title).toBe("t");
	});

	test("hands back the written titles for the board to rename cards with", async () => {
		const { session, root, bin, cachePath } = fixture();
		await warmBriefs([session], { claudeBin: bin, root, cachePath });
		await settle(cachePath);
		const { titles } = await warmBriefs([session], {
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(titles[session]).toBe("t");
	});

	test("hands back each brief's status line for the session list", async () => {
		const { session, root, bin, cachePath } = fixture();
		await warmBriefs([session], { claudeBin: bin, root, cachePath });
		await settle(cachePath);
		const { statuses } = await warmBriefs([session], {
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(statuses[session]).toBe("s");
	});

	test("a brief cached with #automation doesn't pass it on to a card", async () => {
		const { session, root, cachePath } = fixture();
		writeFileSync(
			cachePath,
			JSON.stringify({
				[session]: {
					brief: { tags: ["automation", "chore"] },
				},
			}),
		);
		const { tags } = await warmBriefs([session], {
			claudeBin: "/nonexistent",
			root,
			cachePath,
		});
		expect(tags[session]).toEqual(["chore"]);
	});

	test("queues a session once, however often the board re-fires", async () => {
		const { session, root, bin, cachePath, runCount } = fixture();
		await warmBriefs([session], { claudeBin: bin, root, cachePath });
		const second = await warmBriefs([session], {
			claudeBin: bin,
			root,
			cachePath,
		});
		expect(second.queued).toBe(0);
		await settle(cachePath);
		expect(runCount()).toBe(1);
	});

	test("a session that just stopped gets its final brief now, not in five minutes", async () => {
		const { session, root, bin, transcript, cachePath, runCount } = fixture();
		await writeBrief({ sessionId: session, claudeBin: bin, root, cachePath });
		// Its last turn landed seconds after the brief - a busy session's
		// throttle would serve the mid-work brief for five more minutes.
		const later = new Date(Date.now() + 1_000);
		utimesSync(transcript, later, later);
		await warmBriefs([session], { claudeBin: bin, root, cachePath }, [session]);
		for (let i = 0; i < 60 && runCount() < 2; i++)
			await new Promise((r) => setTimeout(r, 50));
		expect(runCount()).toBe(2);
	});

	test("a session with no transcript doesn't stall the queue", async () => {
		const { session, root, bin, cachePath, runCount } = fixture();
		warmBriefs(["cccc3333-0000-0000-0000-000000000000", session], {
			claudeBin: bin,
			root,
			cachePath,
		});
		await settle(cachePath);
		expect(runCount()).toBe(1);
	});
});

describe("parseBrief", () => {
	test("reads the labelled lines", () => {
		const brief = parseBrief(
			[
				"GOAL: Create three $1-first-month coupon codes for the October EU conferences.",
				"DONE: Traced the coupon path; confirmed the flat-fee branch handles it.",
				"STATUS: Confirmed it is data-only - 34 tests pass over the flat-fee path, no code change needed.",
				"NEXT: Waiting on marketing for the codes, end dates and per-currency amounts.",
			].join("\n"),
		);
		expect(brief.goal).toStartWith("Create three $1-first-month coupon");
		expect(brief.done).toContain("flat-fee branch");
		expect(brief.status).toContain("34 tests pass");
		expect(brief.next).toContain("Waiting on marketing");
		expect(brief.raw).toBeNull();
	});

	test("tolerates a chatty model: preamble, bold labels, blank lines", () => {
		const brief = parseBrief(
			[
				"Here is the brief:",
				"",
				"**GOAL**: Ship the session side panel.",
				"",
				"**STATUS**: Panel renders, 35 tests green.",
				"**NEXT**: Nothing - it's done.",
			].join("\n"),
		);
		expect(brief.goal).toBe("Ship the session side panel.");
		expect(brief.status).toBe("Panel renders, 35 tests green.");
		expect(brief.next).toBe("Nothing - it's done.");
	});

	test("reads a title a card can show, unquoted and cut to fit", () => {
		expect(parseBrief('TITLE: "Rename the board cards."\nGOAL: x').title).toBe(
			"Rename the board cards",
		);
		expect(parseBrief(`TITLE: ${"x".repeat(80)}`).title).toHaveLength(60);
		expect(parseBrief("GOAL: x").title).toBeNull();
		// A session opened with no prompt: the model leaves TITLE empty.
		const empty = parseBrief("TITLE:\nGOAL: No conversation yet\nDONE: ");
		expect(empty.title).toBeNull();
		expect(empty.done).toBeNull();
	});

	test("keeps an off-shape answer rather than showing an empty panel", () => {
		const brief = parseBrief("I could not determine what this session is for.");
		expect(brief.goal).toBeNull();
		expect(brief.raw).toBe("I could not determine what this session is for.");
	});

	test("keeps the tags on the list and drops the invented ones", () => {
		const brief = parseBrief(
			[
				"GOAL: Stop the feed nagging about sources you never signed in to.",
				"STATUS: Tab now says so instead.",
				"NEXT: Nothing - it's done.",
				"TAGS: bug, #DOCS, frontend, bug",
			].join("\n"),
		);
		// Cased, hashed and duplicated all resolve; "frontend" isn't a tag we have
		// - nor is "ui" any more, the vocabulary is five words now.
		expect(brief.tags).toEqual(["bug", "docs"]);
	});

	test("caps the tags so a card stays readable", () => {
		const brief = parseBrief(
			"GOAL: x\nSTATUS: y\nNEXT: z\nTAGS: bug, chore, docs, infra",
		);
		expect(brief.tags).toEqual(["bug", "chore"]);
	});

	test("never hands out #automation, which only the scheduler may stamp", () => {
		const brief = parseBrief(
			"GOAL: x\nSTATUS: y\nNEXT: z\nTAGS: automation, chore",
		);
		expect(brief.tags).toEqual(["chore"]);
	});

	test("a session the model can't place gets no tags, not a wrong one", () => {
		expect(parseBrief("GOAL: x\nSTATUS: y\nNEXT: z\nTAGS:").tags).toEqual([]);
		expect(parseBrief("GOAL: x\nSTATUS: y\nNEXT: z").tags).toEqual([]);
	});

	test("an empty answer is empty, not a blank summary", () => {
		expect(parseBrief("   ")).toEqual({
			title: null,
			goal: null,
			done: null,
			status: null,
			next: null,
			tags: [],
			last: null,
			urgency: null,
			explain: null,
			raw: null,
		});
	});

	test("reads the explanation whole, and none of its lines as a field", () => {
		const brief = parseBrief(
			[
				"GOAL: Answer Alex.",
				"STATUS:",
				"URGENCY: needs-you",
				"EXPLAIN:",
				"Alex needs two things from you.",
				"",
				"**1. The client ID**",
				"- It isn't a password.",
				"",
				"Status: not a field",
			].join("\n"),
		);
		expect(brief.goal).toBe("Answer Alex.");
		expect(brief.status).toBeNull();
		expect(brief.urgency).toBe("needs-you");
		expect(brief.explain).toBe(
			"Alex needs two things from you.\n\n**1. The client ID**\n- It isn't a password.\n\nStatus: not a field",
		);
	});

	test("reads the latest reply's TL;DR and how urgent it is", () => {
		const brief = parseBrief(
			[
				"GOAL: Ship the TL;DR card.",
				"STATUS: PR #991 open, CI green.",
				"NEXT: Review PR #991.",
				"TAGS: feature",
				"LAST: Opened PR #991 (ChatView.tsx); wants you to pick FYI or Needs you for the default.",
				"**URGENCY**: Needs you",
			].join("\n"),
		);
		expect(brief.last).toBe(
			"Opened PR #991 (ChatView.tsx); wants you to pick FYI or Needs you for the default.",
		);
		expect(brief.urgency).toBe("needs-you");
		expect(
			parseBrief("LAST: Reported the numbers.\nURGENCY: fyi").urgency,
		).toBe("fyi");
		// Anything else is no answer, not a guess.
		expect(parseBrief("LAST: x\nURGENCY: maybe").urgency).toBeNull();
	});

	test("a brief written before LAST and URGENCY still parses", () => {
		const brief = parseBrief(
			"TITLE: Old card\nGOAL: x\nSTATUS: y\nNEXT: z\nTAGS: bug",
		);
		expect(brief.title).toBe("Old card");
		expect(brief.tags).toEqual(["bug"]);
		expect(brief.last).toBeNull();
		expect(brief.urgency).toBeNull();
		expect(brief.raw).toBeNull();
	});
});

describe("digest", () => {
	const turn = (role: "user" | "assistant", text: string) => ({
		role,
		text,
		at: null,
	});

	test("a long latest reply goes in whole, so LAST can read its middle", () => {
		const long = `start ${"x".repeat(2000)} MIDDLE ${"y".repeat(2000)} end`;
		const text = digest({
			title: null,
			prompt: "p",
			messages: [turn("user", "go"), turn("assistant", long)],
		});
		expect(text).toContain(`LATEST AGENT REPLY (in full):\n${long}`);
		const short = digest({
			title: null,
			prompt: "p",
			messages: [turn("user", "go"), turn("assistant", "done")],
		});
		expect(short).not.toContain("LATEST AGENT REPLY");
	});

	test("labels the speakers and keeps the recent tail", () => {
		const messages = Array.from({ length: 30 }, (_, i) =>
			turn(i % 2 ? "assistant" : "user", `turn ${i}`),
		);
		const text = digest({ title: "T", prompt: "the ask", messages });
		expect(text).toContain("TITLE: T");
		expect(text).toContain("OPENING REQUEST:\nthe ask");
		expect(text).toContain("[HUMAN]");
		expect(text).toContain("[AGENT]");
		expect(text).toContain("turn 29");
		// The oldest turns are dropped, not the newest.
		expect(text).not.toContain("turn 5 ");
	});

	test("a long session keeps the human's first follow-ups, where the objective is set", () => {
		const messages = [
			turn("user", "ping me when it's on the server"),
			turn("assistant", "which host?"),
			turn("user", "AWS, no vercel. run it on claude and chatgpt"),
			...Array.from({ length: 30 }, (_, i) => turn("assistant", `step ${i}`)),
		];
		const text = digest({ title: null, prompt: "ping me", messages });
		expect(text).toContain(
			"HUMAN'S FIRST FOLLOW-UPS:\n- AWS, no vercel. run it on claude and chatgpt",
		);
		// The opening request is already its own section.
		expect(text).not.toContain("- ping me");
	});

	test("a long turn loses its middle, never its conclusion", () => {
		const text = digest({
			title: null,
			prompt: null,
			// Not the latest reply - that one goes in whole.
			messages: [
				turn("assistant", `START${"x".repeat(4000)}CONCLUSION`),
				turn("assistant", "ok"),
			],
		});
		expect(text).toContain("START");
		expect(text).toContain("CONCLUSION");
		expect(text).toContain("…");
		expect(text.length).toBeLessThan(2000);
	});

	test("omits sections the transcript doesn't have", () => {
		const text = digest({ title: null, prompt: null, messages: [] });
		expect(text).not.toContain("TITLE");
		expect(text).not.toContain("OPENING REQUEST");
	});
});

describe("claudePrint", () => {
	test("turns hooks off together with tools", async () => {
		const dir = mkdtempSync(join(tmpdir(), "claude-print-"));
		const bin = join(dir, "args.sh");
		writeFileSync(bin, '#!/bin/sh\nfor a in "$@"; do echo "[$a]"; done\n');
		chmodSync(bin, 0o755);
		const { stdout } = await claudePrint(bin, ["-p", "hi"], {});
		expect(stdout.trim().split("\n")).toEqual([
			"[-p]",
			"[hi]",
			"[--settings]",
			'[{"disableAllHooks":true}]',
			"[--tools]",
			"[]",
		]);
	});
});
