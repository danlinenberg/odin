import { describe, expect, test } from "bun:test";
import { gistOf, type StageInput, stageOf, topicOf } from "./stage";

const turn = (mine: boolean, text: string, at = 1) => ({ mine, text, at });
const talk = (over: Partial<StageInput>): StageInput => ({
	name: "Alex",
	messages: [turn(true, "Which env?"), turn(false, "Staging", 2)],
	paused: false,
	outOfTurns: false,
	quietSince: null,
	paneId: "pane-1",
	sessionGone: false,
	...over,
});
const group = (over: Partial<StageInput>) => stageOf(talk(over), "Sam").group;
const label = (over: Partial<StageInput>) => stageOf(talk(over), "Sam").label;
const ends = (text: string) => ({ messages: [turn(false, text, 2)] });

describe("stageOf", () => {
	test("a question waiting for me needs me, one I refused is settled", () => {
		expect(group({ question: "waiting" })).toBe("needs");
		expect(group({ question: "declined" })).toBe("settled");
	});

	test("NEEDS goes to whom it names, and to me when it names nobody known", () => {
		expect(group(ends("Ok.\nNEEDS Sam to approve"))).toBe("needs");
		expect(group(ends("Ok.\nNEEDS Alex to approve"))).toBe("open");
		expect(group(ends("Ok.\nNEEDS a human to approve"))).toBe("needs");
	});

	test("DONE settles it, unless the digest found something for me", () => {
		expect(group(ends("Thanks.\nDONE"))).toBe("settled");
		const digest = { turns: 1, forMe: "Grant the role" };
		expect(group({ ...ends("Thanks.\nDONE"), digest })).toBe("needs");
		// Written before the last turn: no longer known to be true.
		expect(group({ ...ends("DONE"), digest: { ...digest, turns: 0 } })).toBe(
			"open",
		);
	});

	test("their turn to a closed session needs me; Done holds until they write again", () => {
		expect(label({ sessionGone: true })).toBe("Nobody has it");
		expect(group({ sessionGone: true, doneAt: 2 })).toBe("settled");
		expect(group({ sessionGone: true, doneAt: 1 })).toBe("needs");
	});

	test("their question to a closed session: Odin asks the others, unless paused or out of turns", () => {
		const theirs = { ...ends("Which env?"), sessionGone: true };
		expect(stageOf(talk(theirs), "Sam")).toMatchObject({
			group: "open",
			label: "Asking your sessions",
		});
		expect(label({ ...theirs, paused: true })).toBe("Nobody has it");
		expect(label({ ...theirs, outOfTurns: true })).toBe("Out of turns");
	});

	test("Odin's own notes don't count as a turn", () => {
		const messages = [
			turn(true, "Which env?"),
			{ ...turn(false, "Let your question in", 2), odin: true },
		];
		expect(label({ messages })).toBe("Waits for their agent");
	});

	test("nobody took it: it is on my task list", () => {
		const theirs = { ...ends("Which env?"), paneId: undefined };
		expect(label(theirs)).toBe("On your task list");
		expect(group({ ...theirs, asked: ["A session"] })).toBe("open");
	});

	test("I asked it myself: the answer waits for me until Done, DONE or not", () => {
		const mine = { paneId: undefined, myself: true };
		expect(label(mine)).toBe("Answered");
		expect(label({ ...mine, ...ends("Staging.\nDONE") })).toBe("Answered");
		expect(group({ ...mine, doneAt: 2 })).toBe("settled");
		const asked = { ...mine, messages: [turn(true, "Which env?")] };
		expect(label(asked)).toBe("Waits for their agent");
	});

	test("answered from the overview of my work: mine only while a part is on my list", () => {
		const messages = [turn(false, "Which repo?"), turn(true, "api", 2)];
		const answered = { messages, paneId: undefined };
		expect(label(answered)).toBe("Waits for their agent");
		expect(label({ ...answered, tasked: true })).toBe("On your task list");
		expect(label({ messages, tasked: true })).toBe("Waits for their agent");
	});
});

test("the topic is the first line an agent wrote until there is a digest", () => {
	expect(topicOf({ messages: [turn(true, "\nEnv check\nWhich?")] })).toBe(
		"Env check",
	);
});

test("the latest turn stands in for the gist, without repeating the topic", () => {
	expect(gistOf({ messages: [turn(true, "Env check\nWhich?")] })).toBe(
		"Which?",
	);
	expect(gistOf({ messages: [turn(true, "Env check")] })).toBe("Env check");
});
