import { describe, expect, test } from "bun:test";
import {
	askNote,
	displayName,
	heldMatches,
	matchIdFor,
	overlapPrompt,
	parseMatches,
	parseRelated,
	plainLine,
	progressOf,
	recentSessions,
	relatedPrompt,
	revealNote,
} from "./overlap-logic";

describe("overlap", () => {
	test("one open question per session; a no or a day-old yes frees the next", () => {
		const day = 24 * 3600_000;
		const now = 10 * day;
		const next = { paneId: "p", at: now };
		const held = (first: object) => [
			...heldMatches(
				{ next, first: { paneId: "p", at: now - 2 * day, ...first } },
				now,
			),
		];
		expect(held({})).toEqual(["next"]);
		expect(held({ myYes: true, yesAt: now - 1 })).toEqual(["next"]);
		expect(held({ myYes: true })).toEqual([]);
		expect(held({ myYes: true, yesAt: now, theirNo: "busy" })).toEqual([]);
		expect(held({ myNo: true })).toEqual([]);
		expect(held({ told: true })).toEqual([]);
		expect(held({ paneId: "other" })).toEqual([]);
		const topic = { paneId: "topic:1", at: 1 };
		expect(heldMatches({ a: topic, b: topic }, now).size).toBe(0);
	});

	test("a thread asking each person for their own input is not shared work", () => {
		expect(overlapPrompt([], [])).toContain("each answers for themselves");
	});

	test("only pairs between ids that were sent count", () => {
		const theirs = [{ id: "t1", summary: "fix login" }];
		const mine = [{ id: "m1", summary: "login bug" }];
		const out = `sure {"matches":[{"a":"t1","b":"m1"},{"a":"t9","b":"m1"},{"a":"m1","b":"t1"}]}`;
		expect(parseMatches(out, theirs, mine)).toEqual([
			{ theirs: "t1", mine: "m1" },
		]);
		expect(parseMatches("no json", theirs, mine)).toEqual([]);
	});

	test("the question hides the teammate and the reveal names them", () => {
		expect(askNote()).toContain("someone on your team");
		expect(askNote()).not.toContain("action=overlap");
		expect(askNote()).toContain("You can't answer it");
		expect(revealNote("Alex", "fix login", true)).toContain("invite=Alex");
		expect(revealNote("Alex", "fix login", false)).not.toContain("invite=");
		// A session that already started a conversation adds them to it.
		const join = revealNote("Alex", "fix login", true, "abc123");
		expect(join).toContain("conversation=abc123");
		expect(join).toContain("invite=Alex");
		expect(revealNote("Alex", "fix login", false, "abc123")).not.toContain(
			"invite=",
		);
	});

	test("what a session did so far is its latest reply, on one line and clipped", () => {
		const messages = [
			{ role: "assistant", text: "first" },
			{ role: "assistant", text: "Opened the PR\n\nfor the  fix" },
			{ role: "user", text: "thanks" },
		];
		expect(progressOf(messages)).toBe("Opened the PR for the fix");
		expect(progressOf(messages, 8)).toBe("Opened …");
		expect(progressOf([])).toBe("");
	});

	test("past the cap, the most recently active sessions are sent, in a fixed order", () => {
		const s = Array.from({ length: 30 }, (_, i) => ({
			id: `pane-${1000 + i}-x`,
		}));
		const picked = recentSessions(s, 20).map((p) => p.id);
		expect(picked).toHaveLength(20);
		expect(picked).toContain("pane-1029-x");
		expect(picked).not.toContain("pane-1000-x");
		// An old session that just changed status is in; the order doesn't follow status.
		s[0] = { ...s[0], odinStatusAt: 5000 } as (typeof s)[0];
		expect(recentSessions(s, 20).map((p) => p.id)).toContain("pane-1000-x");
		expect(recentSessions(s, 20).map((p) => p.id)).toEqual(
			[...recentSessions(s, 20).map((p) => p.id)].sort(),
		);
	});

	test("a teammate's reply reads as one plain sentence", () => {
		expect(
			plainLine(
				"The touchpoint#828 merge is pushed (`3802cf6c`): no more conflicts, and CI is all green (unit tests, visual gate, build).\n\n**Conflicts** -\n- **`src/interfaces/action.ts`:** kept both.",
			),
		).toBe(
			"The touchpoint#828 merge is pushed (3802cf6c): no more conflicts, and CI is all green (unit tests, visual gate, build).",
		);
		expect(plainLine("x".repeat(200), 10)).toBe("xxxxxxxxx…");
	});

	test("an OS account name reads as a person's name", () => {
		expect(displayName("dan-linenberg")).toBe("Dan Linenberg");
		expect(displayName("alex")).toBe("Alex");
		expect(displayName("Mary van Dyke")).toBe("Mary van Dyke");
	});
});

describe("matchIdFor", () => {
	const at = 0;
	test("their id when I know it, from that teammate only", () => {
		const matches = { abc: { peer: "alex", at } };
		expect(matchIdFor(matches, "abc", "alex")).toBe("abc");
		expect(matchIdFor(matches, "abc", "riley")).toBeUndefined();
	});
	test("both Odins compared at once: their yes finds my one open match with them", () => {
		const matches = {
			mine: { peer: "alex", at },
			done: { peer: "alex", at, told: true },
			other: { peer: "riley", at },
		};
		expect(matchIdFor(matches, "theirs", "alex")).toBe("mine");
	});
	test("two open matches with them: no guess", () => {
		const matches = { one: { peer: "alex", at }, two: { peer: "alex", at } };
		expect(matchIdFor(matches, "theirs", "alex")).toBeUndefined();
	});
	test("several open matches with them: the one about the session they name", () => {
		const matches = {
			one: { peer: "alex", at, theirSession: "pane-a" },
			two: { peer: "alex", at, theirSession: "pane-b" },
			old: { peer: "alex", at },
		};
		expect(matchIdFor(matches, "theirs", "alex", "pane-b")).toBe("two");
		expect(matchIdFor(matches, "theirs", "alex", "pane-z")).toBeUndefined();
		expect(matchIdFor(matches, "theirs", "riley", "pane-b")).toBeUndefined();
	});
});

describe("a teammate's question", () => {
	const mine = [
		{ id: "a", summary: "fix login" },
		{ id: "b", summary: "billing export" },
		{ id: "c", summary: "c" },
		{ id: "d", summary: "d" },
	];

	test("picks only sessions that exist, once each, at most three", () => {
		expect(
			parseRelated('ok {"sessions":["b","zz","b","a","c","d"]}', mine),
		).toEqual(["b", "a", "c"]);
		expect(parseRelated("no json", mine)).toEqual([]);
	});

	test("the prompt carries the question and every session", () => {
		const prompt = relatedPrompt("Which env ran the migration?", mine);
		expect(prompt).toContain("Which env ran the migration?");
		expect(prompt).toContain("[b] billing export");
	});
});

test("a question for the person themselves picks no session", () => {
	expect(relatedPrompt("Can you open the console?", [])).toContain(
		"is for them, not their sessions: pick none",
	);
});
