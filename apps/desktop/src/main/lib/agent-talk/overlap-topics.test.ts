import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanTopics, topicSummaries } from "./overlap-logic";

const home = mkdtempSync(join(tmpdir(), "odin-topics-"));
const paths = {
	env: "main/lib/app-environment",
	state: "main/lib/app-state",
	config: "lib/trpc/routers/odin-config",
	claude: "main/lib/claude-sessions/summarize",
	peers: "./peers",
	index: "./index",
};
const real = {
	env: { ...(await import("main/lib/app-environment")) },
	state: { ...(await import("main/lib/app-state")) },
	config: { ...(await import("lib/trpc/routers/odin-config")) },
	claude: { ...(await import("main/lib/claude-sessions/summarize")) },
	peers: { ...(await import("./peers")) },
	index: { ...(await import("./index")) },
};

type Body = Record<string, unknown>;
const handlers = new Map<string, (key: string, body: Body) => Promise<Body>>();
const topic = topicSummaries(["Everything about onboarding"])[0];
let topics: string[] = [];
let panes: Record<string, unknown> = {};
/** What Claude answers to the topic prompt and to the same-work prompt. */
let onTopic: { a: string; b: string }[] = [];
let same: { a: string; b: string }[] = [];
let answer: (path: string, body: Body) => Body = () => ({});
let sent: { path: string; body: Body }[] = [];
let notes: string[] = [];
let questions: string[] = [];

mock.module(paths.env, () => ({ ...real.env, ODIN_HOME_DIR: home }));
mock.module(paths.state, () => ({
	...real.state,
	appState: {
		get data() {
			return { tabsState: { panes } };
		},
	},
}));
mock.module(paths.config, () => ({
	...real.config,
	readOdinConfig: () => ({ agentTalk: { topics } }),
}));
mock.module(paths.claude, () => ({
	...real.claude,
	claudePrint: async (_bin: string, [, prompt]: string[]) => ({
		stdout: JSON.stringify({
			matches: prompt.startsWith("A person follows") ? onTopic : same,
		}),
	}),
}));
mock.module(paths.peers, () => ({
	...real.peers,
	handle: (path: string, handler: never) => handlers.set(path, handler),
	peerName: () => "Alex",
	talkSession: () => true,
	team: () => ({ peers: { alex: { name: "Alex" } }, requests: {} }),
	ask: async (_key: string, path: string, body: Body) => {
		sent.push({ path, body });
		return answer(path, body);
	},
}));
mock.module(paths.index, () => ({
	...real.index,
	deliver: async (_pane: string, text: string) => void notes.push(text),
	hostedConversation: () => undefined,
	talksWith: () => false,
	askMyself: (_key: string, about: string) => questions.push(about),
}));
// A copy of its own: another test file may have loaded it before these mocks.
const overlap = (await import(
	`./overlap?${"topics"}`
)) as typeof import("./overlap");
const call = (path: string, body: Body) => {
	const handler = handlers.get(path);
	if (!handler) throw new Error(`no ${path}`);
	return handler("alex", body);
};

afterAll(() => {
	for (const name of Object.keys(paths) as (keyof typeof paths)[])
		mock.module(paths[name], () => real[name]);
	rmSync(home, { recursive: true, force: true });
});
beforeEach(() => {
	topics = [topic.summary];
	panes = {};
	onTopic = [];
	same = [];
	answer = () => ({});
	sent = [];
	notes = [];
	questions = [];
});

const session = (id: string) => ({ id, summary: `Shorter sign-up ${id}` });
const asking = () => overlap.pendingMatches().map((m) => m.topic ?? m.paneId);

test("a teammate's session on my topic asks me with no session of mine, then asks their agent", async () => {
	onTopic = [{ a: "s1", b: topic.id }];
	const reply = await call("/sessions", { sessions: [session("s1")] });
	expect(reply.matches).toMatchObject([
		{ session: "s1", mine: topic.id, topic: topic.summary },
	]);
	expect(asking()).toEqual([topic.summary]);
	expect(notes).toEqual([]);

	answer = (path) => (path === "/yes" ? { summary: "Shorter sign-up" } : {});
	await overlap.answerMatch(overlap.pendingMatches()[0].id, true);
	// I always start it: their Odin must not wait for its own session to.
	expect(sent.at(-1)?.body).toMatchObject({
		session: topic.id,
		summary: topic.summary,
		hosts: true,
	});
	expect(questions).toEqual([]);
	await overlap.overlapTick();
	await overlap.overlapTick();
	expect(questions).toHaveLength(1);
	expect(questions[0]).toContain(topic.summary);
	expect(overlap.matchedPane("alex")).toBeUndefined();
	expect(
		(await call("/sessions", { sessions: [session("s1")] })).matches,
	).toEqual([]);
});

test("their yes after mine asks their agent too, and every session on the topic asks", async () => {
	onTopic = [
		{ a: "s2", b: topic.id },
		{ a: "s3", b: topic.id },
	];
	await call("/sessions", { sessions: [session("s2"), session("s3")] });
	expect(asking()).toHaveLength(2);
	const { id } = overlap.pendingMatches()[0];
	await overlap.answerMatch(id, true);
	const reply = await call("/yes", {
		id,
		session: "s2",
		summary: "Shorter sign-up",
		hosts: false,
	});
	expect(reply).toEqual({ summary: topic.summary, hosts: true });
	await overlap.overlapTick();
	expect(questions).toHaveLength(1);

	// s3 closes: its question goes with it.
	onTopic = [];
	await call("/sessions", { sessions: [] });
	expect(asking()).toEqual([]);
});

test("my own session on the same thing asks instead, and a removed topic asks nothing", async () => {
	panes = { "pane-1": { id: "pane-1", odinTaskTitle: "Sign-up form" } };
	same = [{ a: "s4", b: "pane-1" }];
	onTopic = [
		{ a: "s4", b: topic.id },
		{ a: "s5", b: topic.id },
	];
	await call("/sessions", { sessions: [session("s4"), session("s5")] });
	expect(asking().sort()).toEqual([topic.summary, "pane-1"].sort());
	topics = [];
	expect(asking()).toEqual(["pane-1"]);
});

test("the matched session learns which topic it touches, not who follows it", async () => {
	topics = [];
	panes = { "pane-2": { id: "pane-2", odinTaskTitle: "Shorter sign-up" } };
	answer = (path) =>
		path === "/sessions"
			? {
					matches: [
						{
							id: "a".repeat(24),
							session: "pane-2",
							mine: topic.id,
							topic: topic.summary,
						},
					],
				}
			: {};
	await overlap.overlapTick();
	expect(overlap.pendingMatches()).toMatchObject([
		{ paneId: "pane-2", follows: topic.summary, waiting: false },
	]);
	expect(notes).toHaveLength(1);
	expect(notes[0]).toContain(`follows "${topic.summary}"`);
	expect(notes[0]).not.toContain("Alex");
});

test("topics are trimmed, without blanks or repeats", () => {
	expect(cleanTopics([" a  b ", "", "a b", "c"])).toEqual(["a b", "c"]);
});
