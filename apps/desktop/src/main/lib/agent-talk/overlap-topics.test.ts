import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanTopics, parseAutoTopics, topicSummaries } from "./overlap-logic";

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
let topicsOn: boolean | undefined;
let ignored: string[] = [];
/** What Claude answers to the ignored prompt; null: it fails. */
let like: ((prompt: string) => { a: string; b: string }[]) | null = () => [];
/** What Claude picks as my topics, and how often it was asked. */
let picks: string[] = [];
let picked = 0;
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
	readOdinConfig: () => ({ agentTalk: { topics, topicsOn, ignored } }),
	updateOdinConfig: (next: { agentTalk: { ignored: string[] } }) => {
		ignored = next.agentTalk.ignored;
	},
}));
mock.module(paths.claude, () => ({
	...real.claude,
	claudePrint: async (_bin: string, [, prompt]: string[]) => {
		if (prompt.startsWith("Below are one person's")) {
			picked++;
			return { stdout: JSON.stringify({ topics: picks }) };
		}
		if (prompt.startsWith("List A is tasks a person")) {
			if (!like) throw new Error("no Claude");
			return { stdout: JSON.stringify({ matches: like(prompt) }) };
		}
		return {
			stdout: JSON.stringify({
				matches: prompt.startsWith("A person follows") ? onTopic : same,
			}),
		};
	},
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
	askMyself: (_key: string, about: string) => {
		questions.push(about);
		return "c".repeat(24);
	},
	conversationOf: (paneId: string, peer: string) => `${paneId} ${peer}`,
}));
// A copy of its own: another test file may have loaded it before these mocks.
const overlap = (await import(
	`./overlap?${"topics"}`
)) as typeof import("./overlap");
const call = (path: string, body: Body, from = "alex") => {
	const handler = handlers.get(path);
	if (!handler) throw new Error(`no ${path}`);
	return handler(from, body);
};

afterAll(() => {
	for (const name of Object.keys(paths) as (keyof typeof paths)[])
		mock.module(paths[name], () => real[name]);
	rmSync(home, { recursive: true, force: true });
});
beforeEach(() => {
	topics = [topic.summary];
	topicsOn = undefined;
	ignored = [];
	like = () => [];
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
	const { id } = overlap.pendingMatches()[0];
	expect(await overlap.matchConversation(id)).toBeNull();
	await overlap.answerMatch(id, true);
	expect(await overlap.matchConversation(id)).toEqual({ id: undefined });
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
	expect(await overlap.matchConversation(id)).toEqual({ id: "c".repeat(24) });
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

test("the question says which topic a session touches, and types nothing into it", async () => {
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
	expect(notes).toEqual([]);
});

test("a yes leads to the session's conversation with them, only once both said yes", async () => {
	topics = [];
	panes = { "pane-3": { id: "pane-3", odinTaskTitle: "Sign-up form" } };
	same = [{ a: "s6", b: "pane-3" }];
	await call("/sessions", { sessions: [session("s6")] });
	const { id } = overlap.pendingMatches()[0];
	await overlap.answerMatch(id, true);
	expect(await overlap.matchConversation(id)).toEqual({});
	await overlap.answerMatch(id, false);
	expect(await overlap.matchConversation(id)).toBeNull();
	await overlap.answerMatch(id, true);
	await call("/no", { id, session: "s6", reason: "busy" });
	// My yes, taking it back and their no show in Odin: a note would restart the session.
	expect(notes).toEqual([]);
	await call("/yes", { id, session: "s6", summary: "Shorter sign-up" });
	expect(notes).toHaveLength(1);
	expect(notes[0]).toContain("both said yes");
	expect(await overlap.matchConversation(id)).toEqual({ id: "pane-3 alex" });
});

test("a second teammate on the same session waits until the first question is settled", async () => {
	topics = [];
	panes = { "pane-4": { id: "pane-4", odinTaskTitle: "Sign-up form" } };
	same = [{ a: "s7", b: "pane-4" }];
	await call("/sessions", { sessions: [session("s7")] });
	const { id } = overlap.pendingMatches()[0];
	same = [{ a: "s8", b: "pane-4" }];
	await call("/sessions", { sessions: [session("s8")] }, "riley");
	expect(overlap.pendingMatches().map((m) => m.id)).toEqual([id]);

	// My yes waits for theirs: still the only one.
	await overlap.answerMatch(id, true);
	await overlap.overlapTick();
	expect(overlap.pendingMatches().map((m) => m.id)).toEqual([id]);

	await call("/yes", { id, session: "s7", summary: "Shorter sign-up" });
	expect(overlap.pendingMatches()).toMatchObject([
		{ about: session("s8").summary, waiting: false },
	]);
});

test("topics are trimmed, without blanks or repeats", () => {
	expect(cleanTopics([" a  b ", "", "a b", "c"])).toEqual(["a b", "c"]);
});

test("with no topics of mine Odin picks them from my work once; mine win, and off follows none", async () => {
	topics = [];
	picks = ["Onboarding emails", "Billing API", "Search", "One too many"];
	const work = (n: number) =>
		Object.fromEntries(
			[...Array(n).keys()].map((i) => [
				`pane-9${i}`,
				{ id: `pane-9${i}`, odinTaskTitle: `Welcome email ${i}` },
			]),
		);
	const tick = async () => {
		await overlap.overlapTick();
		await new Promise((r) => setTimeout(r, 20));
	};
	panes = work(2);
	await tick();
	expect(picked).toBe(0);
	panes = work(3);
	await tick();
	await tick();
	expect(picked).toBe(1);
	expect(overlap.followedTopics()).toEqual({
		on: true,
		auto: true,
		topics: picks.slice(0, 3),
	});

	const mine = topicSummaries(["Onboarding emails"])[0];
	onTopic = [{ a: "s9", b: mine.id }];
	await call("/sessions", { sessions: [session("s9")] });
	expect(asking()).toContain("Onboarding emails");

	topicsOn = false;
	expect(asking()).not.toContain("Onboarding emails");
	topicsOn = undefined;
	topics = ["Mine"];
	expect(overlap.followedTopics()).toEqual({
		on: true,
		auto: false,
		topics: ["Mine"],
	});
});

test("an answer that can't be read picks nothing, and an empty one is an answer", () => {
	expect(parseAutoTopics("sorry")).toBeNull();
	expect(parseAutoTopics('{"topics":[]}')).toEqual([]);
});

test("Ignore things like this says no to the ones waiting too, and to later ones", async () => {
	for (const m of overlap.pendingMatches())
		await overlap.answerMatch(m.id, false);
	const open = () =>
		overlap.pendingMatches().filter((m) => !m.declined && !m.waiting);
	const sessions = ["i1", "i2", "i3"].map(session);
	onTopic = sessions.map((s) => ({ a: s.id, b: topic.id }));
	await call("/sessions", { sessions });
	expect(open()).toHaveLength(3);
	/** Claude finds these sessions like the one line on the list. */
	const find =
		(...names: string[]) =>
		(prompt: string) => {
			const [a, b] = prompt.split("List B:\n");
			const id = b.match(/\[(.+?)\]/)?.[1] ?? "";
			return [...a.matchAll(/^\[(.+?)\] (.+)$/gm)]
				.filter(([, , text]) => names.some((n) => text.endsWith(n)))
				.map(([, a]) => ({ a, b: id }));
		};
	like = find("i2");
	const first = open().find((m) => m.about?.endsWith("i1"));
	await overlap.ignoreMatch(first?.id ?? "");
	expect(ignored).toEqual(["Shorter sign-up i1"]);
	expect(open().map((m) => m.about)).toEqual(["Shorter sign-up i3"]);
	// Nobody is told.
	expect(sent.filter((s) => s.path === "/no")).toEqual([]);

	like = find("i4");
	onTopic = [{ a: "i4", b: topic.id }];
	const later = { sessions: [...sessions, session("i4")] };
	expect((await call("/sessions", later)).matches).toEqual([]);
	// Off the list again: it asks.
	ignored = [];
	expect((await call("/sessions", later)).matches).toHaveLength(1);
});

test("a match their Odin found is a quiet no when ignored, and asks when Claude fails", async () => {
	const pane = (id: string) => ({
		id,
		odinTaskTitle: `Sign-up ${id}`,
		odinStatusAt: 1,
	});
	const found = (id: string, paneId: string) => {
		panes = { [paneId]: pane(paneId) };
		answer = (path) =>
			path === "/sessions"
				? { matches: [{ id, session: paneId, mine: `t-${paneId}` }] }
				: {};
	};
	const state = (id: string) =>
		overlap.pendingMatches().find((m) => m.id === id);
	ignored = ["Sign-up"];
	const line = topicSummaries(ignored)[0].id;
	const quiet = "d".repeat(24);
	found(quiet, "p1");
	like = () => [{ a: quiet, b: line }];
	await overlap.overlapTick();
	expect(state(quiet)).toMatchObject({ declined: true, ignored: true });
	expect(notes).toEqual([]);
	await overlap.answerMatch(quiet, true);
	expect(state(quiet)).toMatchObject({ waiting: true, ignored: false });

	const loud = "e".repeat(24);
	found(loud, "p2");
	like = null;
	notes = [];
	await overlap.overlapTick();
	expect(state(loud)).toMatchObject({ declined: false, ignored: false });
});
