import { describe, expect, test } from "bun:test";
import {
	addressesOf,
	conversationWith,
	hostTalkCommand,
	MAX_TURNS,
	mergeHostConversations,
	mergeHostTeam,
	ownerOf,
	type Peer,
	type StoredConversation,
	parseTeamLink,
	pickPerson,
	secretIn,
	sendTurns,
	talkNote,
	teamLink,
	teammateFor,
	turnLimit,
	turnRefusal,
} from "./logic";

const KEY = "A".repeat(43);

describe("team link", () => {
	test("round-trips, also inside other pasted text", () => {
		const me = { key: KEY, relay: "wss://relay.example.com", name: "Alex" };
		expect(parseTeamLink(teamLink(me))).toEqual(me);
		expect(parseTeamLink(`here you go: ${teamLink(me)} thanks`)).toEqual(me);
	});
	test("rejects anything that isn't a whole, valid link", () => {
		const bad = (fields: object) =>
			`odin-team:${Buffer.from(JSON.stringify(fields)).toString("base64url")}`;
		expect(parseTeamLink("https://example.com")).toBeNull();
		expect(parseTeamLink("odin-team:not-json")).toBeNull();
		expect(parseTeamLink(bad({ k: "short", r: "wss://x", n: "A" }))).toBeNull();
		expect(parseTeamLink(bad({ k: KEY, r: "http://x", n: "A" }))).toBeNull();
		expect(parseTeamLink(bad({ k: KEY, r: "wss://x", n: "  " }))).toBeNull();
	});
});

describe("secretIn", () => {
	test("catches keys and tokens", () => {
		expect(secretIn("use xoxp-1234567890-abcdef")).toBe(true);
		expect(secretIn("AKIAABCDEFGHIJKLMNOP")).toBe(true);
		expect(secretIn("password: hunter2hunter")).toBe(true);
	});
	test("lets normal text through", () => {
		expect(secretIn("The migration ran on staging")).toBe(false);
	});
});

describe("turnRefusal", () => {
	const turns = (n: number) => Array.from({ length: n }, () => ({}));
	test("ok", () => {
		expect(turnRefusal({ messages: turns(2) }, "hi")).toBeNull();
	});
	test("paused, out of turns, secrets and empty text are refused", () => {
		expect(turnRefusal({ paused: true, messages: [] }, "hi")).toContain(
			"Paused",
		);
		expect(turnRefusal({ messages: turns(MAX_TURNS) }, "hi")).toContain(
			"turns",
		);
		expect(turnRefusal({ messages: [] }, "token: abcdefgh")).toContain(
			"Not sent",
		);
		expect(turnRefusal({ messages: [] }, " ")).toBe("Need text.");
	});
	test("a group gets 10 more turns for each teammate beyond the first", () => {
		const members = ["k1", "k2"];
		expect(turnLimit({ members })).toBe(MAX_TURNS + 20);
		expect(
			turnRefusal({ members, messages: turns(MAX_TURNS) }, "hi"),
		).toBeNull();
		expect(
			turnRefusal({ members, messages: turns(MAX_TURNS + 20) }, "hi"),
		).toContain(`${MAX_TURNS + 20} turns`);
	});
});

test("a turn's note says who and how to answer", () => {
	const note = talkNote("abc", "Alex", "the env was staging");
	expect(note).toContain("Alex's agent");
	expect(note).toContain("conversation=abc");
});

test("pickPerson finds one person by name, or says why not", () => {
	const people = [
		{ id: "U1", names: ["Alex Smith", "alex"] },
		{ id: "U2", names: ["Alexa Jones", "alexa"] },
		{ id: "U3", names: ["Riley Jones", "riley"] },
	];
	expect(pickPerson(people, "@alex")).toEqual({ id: "U1" });
	expect(pickPerson(people, "riley j")).toEqual({ id: "U3" });
	expect(pickPerson(people, "jones")).toHaveProperty("error");
	expect(pickPerson(people, "sam")).toHaveProperty("error");
});

describe("teammates on my remote hosts", () => {
	const mate = (n: number, name = `P${n}`) => ({
		key: String(n).repeat(43),
		relay: "wss://relay.example.com",
		name,
	});
	test("everyone a host lists is a teammate with no Accept, never me, and goes when no host or link keeps them", () => {
		const peers: Record<string, Peer> = {};
		mergeHostTeam(peers, "i-a", [mate(1), mate(2), mate(9)], mate(9).key, 1);
		expect(Object.keys(peers).sort()).toEqual([mate(1).key, mate(2).key]);
		expect(peers[mate(1).key]).toMatchObject({
			helloSent: true,
			hosts: ["i-a"],
		});
		// The same person on a second host: one teammate, kept by both.
		mergeHostTeam(peers, "i-b", [mate(1, "Alex")], mate(9).key, 2);
		expect(peers[mate(1).key]).toMatchObject({
			name: "Alex",
			hosts: ["i-a", "i-b"],
		});
		// Off on host A: 2 goes, 1 stays for host B.
		mergeHostTeam(peers, "i-a", [], mate(9).key, 3);
		expect(Object.keys(peers)).toEqual([mate(1).key]);
		expect(peers[mate(1).key].hosts).toEqual(["i-b"]);
		mergeHostTeam(peers, "i-b", [], mate(9).key, 4);
		expect(peers).toEqual({});
	});
	test("a teammate added by link stays when the host drops them, also one from before hosts listed anyone", () => {
		const peers: Record<string, Peer> = {
			[mate(1).key]: { name: "Old", relay: "wss://r", at: 0 },
			[mate(2).key]: { name: "Linked", relay: "wss://r", at: 0, linked: true },
		};
		mergeHostTeam(peers, "i-a", [mate(1), mate(2)], "me", 1);
		mergeHostTeam(peers, "i-a", [], "me", 2);
		expect(Object.keys(peers).sort()).toEqual([mate(1).key, mate(2).key]);
		expect(peers[mate(1).key]).toMatchObject({ linked: true, hosts: [] });
	});
});

describe("teammateFor", () => {
	const people = [
		{ id: "a", names: ["Alex"] },
		{ id: "r", names: ["odin-riley-jones-acme"] },
		{ id: "s", names: ["Sam Lee"] },
	];
	test("a task's contact is the teammate whose name it holds, or who holds it", () => {
		expect(teammateFor(people, "Alex Smith")).toBe("a");
		expect(teammateFor(people, "Riley Jones")).toBe("r");
		expect(teammateFor(people, "sam lee")).toBe("s");
	});
	test("nobody, or several, is no teammate", () => {
		expect(teammateFor(people, "Jordan")).toBeNull();
		expect(teammateFor(people, "Lee")).toBe("s");
		expect(
			teammateFor([...people, { id: "l", names: ["Lee"] }], "Lee"),
		).toBeNull();
		expect(teammateFor(people, "")).toBeNull();
	});
});

describe("sendTurns", () => {
	const turn = (text: string, to?: string[]) => ({
		mine: true,
		text,
		pending: true,
		to,
	});

	test("a group turn reaches everyone; one Odin that's closed keeps only its copy", async () => {
		const got: string[] = [];
		const turns = [
			turn("one", ["alex", "riley"]),
			turn("two", ["alex", "riley"]),
		];
		await sendTurns(turns, "alex", async (key, t) => {
			if (key === "riley") throw new Error("closed");
			got.push(`${key}:${t.text}`);
			return false;
		});
		expect(got).toEqual(["alex:one", "alex:two"]);
		expect(turns.map((t) => t.to)).toEqual([["riley"], ["riley"]]);
		expect(turns.every((t) => t.pending)).toBe(true);

		// Riley's Odin opens: both go, oldest first, and nothing reaches Alex twice.
		await sendTurns(turns, "alex", async (key, t) => {
			got.push(`${key}:${t.text}`);
			return false;
		});
		expect(got.slice(2)).toEqual(["riley:one", "riley:two"]);
		expect(turns.some((t) => t.pending)).toBe(false);
	});

	test("a turn with no list goes to the one peer; a pause stops the rest", async () => {
		const got: string[] = [];
		const turns = [turn("one"), turn("two")];
		const out = await sendTurns(turns, "alex", async (key, t) => {
			got.push(`${key}:${t.text}`);
			return true;
		});
		expect(out.paused).toBe(true);
		expect(got).toEqual(["alex:one"]);
		expect(turns[1]?.pending).toBe(true);
	});
});

describe("conversationWith", () => {
	test("a session's latest conversation with that teammate, groups included", () => {
		const all = {
			old: { paneId: "p1", peer: "riley", at: 1 },
			new: { paneId: "p1", peer: "riley", at: 2 },
			group: { paneId: "p2", peer: "alex", members: ["riley"], at: 3 },
			other: { paneId: "p3", peer: "riley", at: 4 },
		};
		expect(conversationWith(all, "p1", "riley")).toBe("new");
		expect(conversationWith(all, "p2", "riley")).toBe("group");
		expect(conversationWith(all, "p1", "alex")).toBeUndefined();
	});
});

describe("a teammate's remote host answering for them", () => {
	const HOST = "H".repeat(43);
	const HOST2 = "I".repeat(43);
	test("the team link carries the host keys, and drops bad ones and the person's own key", () => {
		const me = {
			key: KEY,
			relay: "wss://relay.example.com",
			name: "Alex",
			hostKeys: [HOST, HOST2],
		};
		expect(parseTeamLink(teamLink(me))).toEqual(me);
		const bad = `odin-team:${Buffer.from(
			JSON.stringify({ k: KEY, r: "wss://r", n: "A", h: ["short", KEY, HOST] }),
		).toString("base64url")}`;
		expect(parseTeamLink(bad)?.hostKeys).toEqual([HOST]);
		// A link from before hosts answered has none.
		expect(
			parseTeamLink(teamLink({ key: KEY, relay: "wss://r", name: "A" }))
				?.hostKeys,
		).toBeUndefined();
	});
	test("a host's key stands for its owner; anyone else's for nobody", () => {
		const peers = { [KEY]: { hostKeys: [HOST] } };
		expect(ownerOf(peers, KEY)).toBe(KEY);
		expect(ownerOf(peers, HOST)).toBe(KEY);
		expect(ownerOf(peers, HOST2)).toBeNull();
	});
	test("their computer is tried first, then each host", () => {
		expect(addressesOf(KEY, { hostKeys: [HOST, HOST2] })).toEqual([
			KEY,
			HOST,
			HOST2,
		]);
		expect(addressesOf(KEY)).toEqual([KEY]);
	});
	test("a host that lists a teammate passes on their host keys", () => {
		const peers: Record<string, Peer> = {};
		const mate = { key: KEY, relay: "wss://r", name: "Alex", hostKeys: [HOST] };
		mergeHostTeam(peers, "i-a", [mate], "me", 1);
		expect(peers[KEY].hostKeys).toEqual([HOST]);
	});
	test("the session on a host replies through the host's server", () => {
		expect(hostTalkCommand("abc")).toContain('phone-host.js" talk abc');
		expect(talkNote("abc", "Alex", "hi", hostTalkCommand("abc"))).toContain(
			hostTalkCommand("abc"),
		);
	});
});

describe("mergeHostConversations", () => {
	const turn = (mine: boolean, at: number, text: string, more = {}) => ({
		mine,
		at,
		text,
		...more,
	});
	test("turns the host kept come in once each, in order, as the host left them; mine keep my state", () => {
		const mine: Record<string, StoredConversation> = {
			a: {
				peer: KEY,
				at: 2,
				messages: [
					turn(true, 1, "hi", { pending: true, to: [KEY] }),
					turn(false, 2, "hello"),
				],
			},
		};
		const host: Record<string, StoredConversation> = {
			a: {
				peer: KEY,
				at: 5,
				hostSession: "s1",
				messages: [
					// The copy I sent it: nothing left to send there.
					turn(true, 1, "hi", { pending: false, to: [] }),
					turn(false, 2, "hello"),
					turn(false, 3, "anyone?", { unseen: false }),
					turn(true, 4, "yes", { pending: true, to: [KEY] }),
				],
			},
			b: {
				peer: KEY,
				at: 6,
				messages: [turn(false, 6, "new one", { unseen: true })],
			},
		};
		mergeHostConversations(mine, host);
		expect(mine.a.messages.map((t) => t.text)).toEqual([
			"hi",
			"hello",
			"anyone?",
			"yes",
		]);
		// Still mine to send: the host's copy doesn't clear it.
		expect(mine.a.messages[0]).toMatchObject({ pending: true });
		expect(mine.a.messages[3]).toMatchObject({ pending: true });
		expect(mine.a).toMatchObject({ hostSession: "s1", at: 5 });
		expect(mine.b?.messages[0]).toMatchObject({ unseen: true });
	});
	test("a pause on either side holds", () => {
		const mine: Record<string, StoredConversation> = {
			a: { peer: KEY, at: 1, messages: [] },
		};
		mergeHostConversations(mine, {
			a: { peer: KEY, at: 1, paused: true, messages: [] },
		});
		expect(mine.a).toMatchObject({ paused: true });
	});
});
