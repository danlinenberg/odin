import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "odin-withdraw-"));
const realEnv = { ...(await import("main/lib/app-environment")) };
const realPeers = { ...(await import("./peers")) };
const realDeliver = { ...(await import("./deliver")) };
const realOverlap = { ...(await import("./overlap")) };
const realAppState = { ...(await import("main/lib/app-state")) };

const [gone, kept, offline, finished, left] = ["c", "d", "e", "1", "2"].map(
	(x) => x.repeat(24),
);
/** Answered, with a summary: `forMe` is what it left for me. */
const answered = (forMe?: string) => ({
	peer: "alex",
	paneId: "pane-settle",
	at: Date.now(),
	messages: [
		{ mine: true, at: Date.now() - 2, text: "Which env?" },
		{ mine: false, at: Date.now() - 1, text: "Staging." },
	],
	digest: { turns: 2, topic: "Env", gist: "Staging.", forMe, over: !forMe },
});
writeFileSync(
	join(home, "agent-talk.json"),
	JSON.stringify({
		conversations: {
			[finished]: answered(),
			[left]: answered("Grant the role"),
			...Object.fromEntries(
				[gone, kept, offline].map((id) => [
					id,
					{
						peer: "alex",
						at: Date.now(),
						messages: [{ mine: true, at: Date.now(), text: "It will?" }],
					},
				]),
			),
		},
	}),
);

type Handler = (key: string, body: Record<string, unknown>) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const asked: string[] = [];
const prompts: string[] = [];
const sent: Record<string, unknown>[] = [];
const typed: [string, string][] = [];
let matched: string | undefined;
let related: string[] = [];
let claude = "";
const panes: Record<string, { name: string; completed?: boolean }> = {};
let answer: () => Promise<Record<string, unknown>> = async () => ({});

mock.module("main/lib/app-environment", () => ({
	...realEnv,
	ODIN_HOME_DIR: home,
}));
mock.module("./peers", () => ({
	...realPeers,
	handle: (path: string, handler: Handler) => handlers.set(path, handler),
	peerName: () => "Alex",
	talkOn: () => true,
	team: () => ({ peers: { alex: { name: "Alex" } }, requests: {} }),
	ask: async (
		_key: string,
		path: string,
		body: Record<string, unknown> = {},
	) => {
		asked.push(path);
		sent.push(body);
		return answer();
	},
}));
mock.module("./overlap", () => ({
	...realOverlap,
	matchedPane: () => matched,
	relatedPanes: async () => related,
	askSonnet: async (prompt: string) => {
		asked.push("claude");
		prompts.push(prompt);
		return claude;
	},
}));
mock.module("main/lib/app-state", () => ({
	...realAppState,
	appState: { data: { tabsState: { panes } } },
}));
mock.module("./deliver", () => ({
	deliver: async (pane: string, text: string) => {
		typed.push([pane, text]);
	},
}));
const searched: string[] = [];
mock.module("./past-sessions", () => ({
	pastSessions: async (question: string) => {
		searched.push(question);
		return [{ title: "Env move", at: 0, text: "[assistant] It runs on api" }];
	},
}));
// A copy of its own: another test file may have loaded it before these mocks.
const talk = (await import(
	`./index?${"withdraw"}`
)) as typeof import("./index");
const call = (path: string, key: string, body: Record<string, unknown>) =>
	handlers.get(path)?.(key, body);
const settle = () => new Promise((r) => setTimeout(r, 20));

afterAll(() => {
	mock.module("main/lib/app-environment", () => realEnv);
	mock.module("./peers", () => realPeers);
	mock.module("./overlap", () => realOverlap);
	mock.module("./deliver", () => realDeliver);
	mock.module("main/lib/app-state", () => realAppState);
	rmSync(home, { recursive: true, force: true });
});
beforeEach(() => {
	asked.length = 0;
	sent.length = 0;
	typed.length = 0;
	answer = async () => ({});
});

const ids = async () => (await talk.allConversations()).map((c) => c.id);

test("Done on my unanswered ask takes it back from their Odin", async () => {
	talk.markDone(gone, true);
	await settle();
	expect(asked).toEqual(["/withdraw"]);
	expect(await ids()).not.toContain(gone);

	answer = async () => ({ kept: true });
	talk.markDone(kept, true);
	expect(await ids()).not.toContain(kept);
	await settle();
	expect(await ids()).toContain(kept);

	answer = async () => {
		throw new Error("closed");
	};
	talk.markDone(offline, true);
	await settle();
	expect(await ids()).not.toContain(offline);
	// They answered before hearing of it: the conversation is back.
	await call("/talk", "alex", { conversation: offline, text: "Yes" });
	expect(await ids()).toContain(offline);
});

const theirs = "a".repeat(24);
const waiting = () => talk.waitingQuestions().map((q) => q.id);

test("a question taken back before I let it in is gone", async () => {
	await call("/talk", "alex", { conversation: theirs, text: "It will?" });
	expect(waiting()).toEqual([theirs]);
	await expect(
		call("/withdraw", "riley", { conversation: theirs }),
	).rejects.toThrow("not theirs");
	expect(waiting()).toEqual([theirs]);
	expect(await call("/withdraw", "alex", { conversation: theirs })).toEqual({});
	expect(waiting()).toEqual([]);
	expect(await ids()).not.toContain(theirs);
	// One that never got here is as good as gone.
	expect(await call("/withdraw", "alex", { conversation: theirs })).toEqual({});
});

test("a question I ask myself needs no session: its answer stays on the page, and I write back", async () => {
	const id = talk.askMyself("alex", "Which env?");
	await settle();
	const landed = await call("/talk", "alex", {
		conversation: id,
		text: "Staging",
	});
	talk.tellBoth(id, "And prod?");
	await settle();
	expect(landed).toEqual({ inSession: true });
	const c = (await talk.allConversations()).find((x) => x.id === id);
	expect(c?.myself).toBe(true);
	expect(c?.tasked).toBeUndefined();
	expect(c?.messages.map((m) => [m.mine, m.text])).toEqual([
		[true, "Which env?"],
		[false, "Staging"],
		[true, "And prod?"],
	]);
	expect(c?.messages.some((m) => m.pending || m.unseen)).toBe(false);
	// Both turns went out, and Claude answered nothing for me.
	expect(asked).toEqual(["/talk", "/talk"]);
});

test("a question I said no to stays", async () => {
	const id = "b".repeat(24);
	await call("/talk", "alex", { conversation: id, text: "And this?" });
	await talk.answerQuestion(id, false);
	expect(await call("/withdraw", "alex", { conversation: id })).toEqual({
		kept: true,
	});
	expect(await ids()).toContain(id);
});

test("what I write goes to both agents, as my own words", async () => {
	const id = "f".repeat(24);
	matched = "pane-1";
	panes["pane-1"] = { name: "One" };
	await call("/talk", "alex", { conversation: id, text: "Which env?" });
	matched = undefined;
	await settle();
	typed.length = 0;
	talk.tellBoth(id, "It is staging");
	await settle();
	expect(sent).toMatchObject([
		{ conversation: id, text: "It is staging", user: true },
	]);
	expect(typed.map(([pane]) => pane)).toEqual(["pane-1"]);
	expect(typed[0]?.[1]).toContain("It is staging");

	// Theirs reach my session as the person's words, not their agent's.
	await call("/talk", "alex", { conversation: id, text: "Thanks", user: true });
	await settle();
	expect(typed[1]?.[1]).toContain("They wrote this themselves");

	await talk.setPaused(id, true);
	expect(() => talk.tellBoth(id, "More")).toThrow("Paused");
});

test("what I write never goes into a question I have not let in", async () => {
	const id = "9".repeat(24);
	await call("/talk", "alex", { conversation: id, text: "Which env?" });
	expect(() => talk.tellBoth(id, "Staging")).toThrow("not open");
	expect(asked).toEqual([]);
});

test("their question goes to my open sessions by itself once the one that had it is closed", async () => {
	const id = "8".repeat(24);
	matched = "pane-old";
	panes["pane-old"] = { name: "Old" };
	await call("/talk", "alex", { conversation: id, text: "Is it yours?" });
	matched = undefined;
	await settle();
	typed.length = 0;
	sent.length = 0;
	related = ["pane-new"];
	panes["pane-new"] = { name: "New" };

	// Still open: it answers itself.
	await talk.askAgainWhenGone(id);
	expect(typed).toEqual([]);

	delete panes["pane-old"];
	await talk.setPaused(id, true);
	await talk.askAgainWhenGone(id);
	expect(typed).toEqual([]);
	await talk.setPaused(id, false);
	sent.length = 0;

	// Two at once ask once.
	await Promise.allSettled([
		talk.askAgainWhenGone(id),
		talk.askAgainWhenGone(id),
	]);
	expect(typed.map(([pane]) => pane)).toEqual(["pane-new"]);
	expect(typed[0]?.[1]).toContain("Is it yours?");
	expect(sent).toHaveLength(1);
	expect(sent[0]?.text).toContain("is closed. Asking their session");

	// The one asked closes too: the next one gets it.
	delete panes["pane-new"];
	// A turn that comes in meanwhile is kept for it, not lost on the closed one.
	await call("/talk", "alex", { conversation: id, text: "Still waiting" });
	await settle();
	expect(typed).toHaveLength(1);
	related = ["pane-3"];
	panes["pane-3"] = { name: "Third" };
	await talk.askAgainWhenGone(id);
	expect(typed.map(([pane]) => pane)).toEqual(["pane-new", "pane-3", "pane-3"]);
	expect(typed[2]?.[1]).toContain("Still waiting");

	// My session's turn: the answer promises replies only while it isn't DONE.
	const say = (text: string) =>
		talk.talk({ paneId: "pane-3", conversation: id, text });
	expect(await say("Which one?")).toContain("Odin types their replies");
	const done = await say("Thanks. DONE");
	expect(done).toStartWith("Sent to Alex");
	expect(done).not.toContain("replies");
	answer = async () => {
		throw new Error("closed");
	};
	expect(await say("Which one?")).toContain("Odin types their replies");
	const waits = await say("Thanks. DONE");
	expect(waits).toContain("the turn waits");
	expect(waits).not.toContain("replies");
	answer = async () => ({});

	// Settled by their DONE: a closed session changes nothing.
	await call("/talk", "alex", { conversation: id, text: "Found it. DONE" });
	await settle();
	delete panes["pane-3"];
	typed.length = 0;
	await talk.askAgainWhenGone(id);
	expect(typed).toEqual([]);
});

test("Odin settles what is over, and what was left for me once it is done", async () => {
	panes["pane-settle"] = { name: "Env" };
	const of = async (id: string) =>
		(await talk.allConversations()).find((c) => c.id === id);
	await talk.settleTick();
	expect((await of(finished))?.doneWhy).toBeTruthy();
	// Nothing happened since: Claude isn't even asked.
	expect((await of(left))?.doneAt).toBeUndefined();
	expect(asked).toEqual([]);

	talk.markDone(finished, false);
	await talk.settleTick();
	expect((await of(finished))?.doneAt).toBeUndefined();

	panes["pane-settle"].completed = true;
	claude = '{"handled":true,"why":"The session was marked finished."}';
	const realNow = Date.now;
	Date.now = () => realNow() + 11 * 60_000;
	try {
		await talk.settleTick();
	} finally {
		Date.now = realNow;
		claude = "";
	}
	expect(asked).toEqual(["claude"]);
	expect((await of(left))?.doneWhy).toBe("The session was marked finished.");
});

test("my past sessions are searched only once I let the question in, and the answer reads them", async () => {
	const id = "7".repeat(24);
	related = [];
	await call("/talk", "alex", { conversation: id, text: "Which env has it?" });
	await settle();
	expect(searched).toEqual([]);
	await talk.answerQuestion(id, true);
	expect(searched).toEqual(["Which env has it?"]);
	expect(prompts.at(-1)).toContain("[assistant] It runs on api");
});
