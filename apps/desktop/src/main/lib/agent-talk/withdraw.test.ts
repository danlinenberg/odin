import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "odin-withdraw-"));
const realEnv = { ...(await import("main/lib/app-environment")) };
const realPeers = { ...(await import("./peers")) };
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
	ask: async (_key: string, path: string) => {
		asked.push(path);
		return answer();
	},
}));
mock.module("./overlap", () => ({
	...realOverlap,
	matchedPane: () => undefined,
	askSonnet: async () => {
		asked.push("claude");
		return "";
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
	rmSync(home, { recursive: true, force: true });
});
beforeEach(() => {
	asked.length = 0;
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
	await talk.tellMine(id, "And prod?");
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
