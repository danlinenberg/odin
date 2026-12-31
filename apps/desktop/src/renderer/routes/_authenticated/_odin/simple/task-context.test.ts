import { describe, expect, test } from "bun:test";
import { contextText, shownFacts, worthBrief } from "./task-context";

const item = {
	source: "Jira" as const,
	person: "Riley Jones",
	body: "The export drops the last row.",
	mention: null,
	details: [
		["Type", "Bug"],
		["Status", "In review"],
		["Priority", "High"],
		["Reporter", "Riley Jones"],
	] as [string, string][],
};

test("facts leave out what the panel already says, and name whose status it is", () => {
	expect(shownFacts(item)).toEqual([
		["Type", "Bug"],
		["Jira status", "In review"],
	]);
});

describe("contextText", () => {
	test("a conversation stands in for the message it holds", () => {
		const text = contextText(
			item,
			[
				{ who: "Alex", me: false, queued: false, text: "Who writes them?" },
				{ who: "Riley", me: true, queued: true, text: "I will" },
			],
			"by Friday",
		);
		expect(text).toContain("Alex: Who writes them?\nME [QUEUED]: I will");
		expect(text).toContain("My notes: by Friday");
		expect(text).not.toContain("drops the last row");
	});

	test("with none, the task's own text, held to what the brief takes", () => {
		expect(contextText(item, [])).toContain("drops the last row");
		const long = [
			{ who: "Alex", me: false, queued: true, text: "x".repeat(1500) },
		];
		expect(
			contextText(item, Array(16).fill(long[0])).length,
		).toBeLessThanOrEqual(12_000);
	});
});

test("one short message needs no brief; a conversation or a long text does", () => {
	expect(worthBrief("Buy milk", 1)).toBe(false);
	expect(worthBrief("I will", 2)).toBe(true);
	expect(worthBrief("x".repeat(500), 0)).toBe(true);
});
