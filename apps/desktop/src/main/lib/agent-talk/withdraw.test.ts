import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "odin-withdraw-"));
const realEnv = { ...(await import("main/lib/app-environment")) };
const realPeers = { ...(await import("./peers")) };
const realDeliver = { ...(await import("./deliver")) };
const realState = { ...(await import("main/lib/app-state")) };
const realOverlap = { ...(await import("./overlap")) };

const [gone, kept, offline] = ["c", "d", "e"].map((x) => x.repeat(24));
writeFileSync(
	join(home, "agent-talk.json"),
	JSON.stringify({
		conversations: Object.fromEntries(
			[gone, kept, offline].map((id) => [
				id,
				{
					peer: "alex",
					at: Date.now(),
					messages: [{ mine: true, at: Date.now(), text: "It will?" }],
				},
			]),
		),
	}),
);

type Handler = (key: string, body: Record<string, unknown>) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const asked: string[] = [];
const sent: Record<string, unknown>[] = [];
const typed: [string, string][] = [];
let matched: string | undefined;
let related: string[] = [];
const panes: Record<string, { name: string }> = {
	"pane-2": { name: "Key rotation" },
};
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
	keepLine: async () => {},
	syncSlackNames: async () => {},
	teamPeople: () => [],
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
	overlapTick: async () => {},
	askSonnet: async () => {
		asked.push("claude");
		return "";
	},
}));
mock.module("main/lib/app-state", () => ({
	...realState,
	appState: { data: { tabsState: { panes } } },
}));
mock.module("./deliver", () => ({
	deliver: async (pane: string, text: string) => {
		typed.push([pane, text]);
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
	mock.module("main/lib/app-state", () => realState);
	mock.module("./peers", () => realPeers);
	mock.module("./overlap", () => realOverlap);
	mock.module("./deliver", () => realDeliver);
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

test("a question whose session closed goes to my open sessions by itself, once", async () => {
	const ask = async (id: string, text: string) => {
		matched = "pane-closed";
		await call("/talk", "alex", { conversation: id, text });
		matched = undefined;
	};
	const [open, paused, over] = ["1", "2", "3"].map((x) => x.repeat(24));
	await ask(open, "Is this script yours?");
	await ask(paused, "And this one?");
	await ask(over, "Thanks.\nDONE");
	await talk.setPaused(paused, true);
	await settle();
	typed.length = 0;
	related = ["pane-2"];
	talk.startAgentTalk();
	await settle();
	expect(typed.map(([pane]) => pane)).toEqual(["pane-2"]);
	expect(typed[0]?.[1]).toContain("Is this script yours?");
	const all = await talk.allConversations();
	const of = (id: string) => all.find((c) => c.id === id);
	expect(of(open)).toMatchObject({
		asked: ["Key rotation"],
		sessionGone: false,
	});
	expect(of(paused)?.sessionGone).toBe(true);
	expect(of(over)?.sessionGone).toBe(true);
});
