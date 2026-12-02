import { describe, expect, test } from "bun:test";
import {
	MAX_TURNS,
	parseTeamLink,
	pickPerson,
	secretIn,
	talkNote,
	teamLink,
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
