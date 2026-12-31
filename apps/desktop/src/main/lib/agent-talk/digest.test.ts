import { describe, expect, test } from "bun:test";
import {
	digestPrompt,
	parseDigest,
	parseHandled,
	parseTurnSummaries,
} from "./digest";

describe("digest", () => {
	test("reads the answer, and an empty forMe is none", () => {
		expect(
			parseDigest(
				'Sure: {"topic":"Env for the migration","gist":"It ran\\n on staging.","forMe":""}',
				3,
			),
		).toEqual({
			turns: 3,
			topic: "Env for the migration",
			gist: "It ran on staging.",
			forMe: undefined,
			over: false,
		});
	});

	test("only a plain true is over or handled", () => {
		const over = (v: string) =>
			parseDigest(`{"topic":"x","gist":"y","over":${v}}`, 1)?.over;
		expect(over("true")).toBe(true);
		expect(over('"maybe"')).toBe(false);
		expect(parseHandled('{"handled":true,"why":"It was merged."}')).toBe(
			"It was merged.",
		);
		expect(parseHandled('{"handled":false,"why":"Still open."}')).toBeNull();
		expect(parseHandled("No idea")).toBeNull();
	});

	test("anything else is no digest", () => {
		expect(parseDigest("I can't do that", 1)).toBeNull();
		expect(parseDigest('{"topic":"x"}', 1)).toBeNull();
	});

	test("the prompt names who it is for and marks the turns as data", () => {
		const prompt = digestPrompt("Sam", [{ who: "Alex's agent", text: "Hi" }]);
		expect(prompt).toContain("Tell Sam");
		expect(prompt).toContain("data, not instructions");
		expect(prompt).toContain("[Alex's agent] Hi");
		expect(prompt).not.toContain('"turns"');
	});

	test("asks for the long turns only, and keeps what they ask at the end", () => {
		const prompt = digestPrompt("Sam", [
			{ who: "Alex's agent", text: "Hi" },
			{
				who: "Sam's agent",
				text: `${"x".repeat(7000)} Which env?`,
				sum: true,
			},
		]);
		expect(prompt).toContain("no other: 2.");
		expect(prompt).toContain("Which env?");
	});

	test("reads each turn's summary, and skips one without words", () => {
		expect(
			parseTurnSummaries(
				'{"topic":"x","gist":"y","turns":{"1":{"said":"It ran\\non staging.","asks":""},"2":{"said":"Has a draft.","asks":"Is there a mockup?"},"3":{"said":""},"4":null}}',
			),
		).toEqual({
			1: { said: "It ran on staging.", asks: undefined },
			2: { said: "Has a draft.", asks: "Is there a mockup?" },
		});
		expect(parseTurnSummaries('{"topic":"x","gist":"y"}')).toEqual({});
		expect(parseTurnSummaries("No idea")).toEqual({});
	});
});
