import { describe, expect, test } from "bun:test";
import { digestPrompt, parseDigest } from "./digest";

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
		});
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
	});
});
