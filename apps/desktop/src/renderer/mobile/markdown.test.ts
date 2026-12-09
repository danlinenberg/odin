import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { draftText, savedLabel } from "./markdown";

const fence = (language: string | undefined, text: string) =>
	createElement(
		"code",
		language ? { className: `language-${language}` } : {},
		`${text}\n`,
	);

describe("draftText", () => {
	test("a text fence is a draft", () => {
		expect(draftText(fence("text", "Anyone running this?"))).toBe(
			"Anyone running this?",
		);
	});

	test("a labelled code fence is not", () => {
		expect(draftText(fence("bash", "ls -la"))).toBeNull();
	});

	test("an unlabelled fence is a draft only when it reads as prose", () => {
		expect(draftText(fence(undefined, "היי, מצאתי את זה"))).toBe(
			"היי, מצאתי את זה",
		);
		expect(draftText(fence(undefined, "git status -sb"))).toBeNull();
	});
});

describe("savedLabel", () => {
	test("a rule is saved as typed", () => {
		expect(savedLabel({ note: "shorter" }, ["shorter"])).toBe(
			"Saved to Your voice",
		);
	});

	test("a rewrite says how many rules Your voice learned from it", () => {
		const rewrite = { draft: "Hello there, team.", rewrite: "hey" };
		expect(savedLabel(rewrite, ["Open with hey"])).toBe(
			"Learned 1 rule from your version",
		);
		expect(savedLabel(rewrite, ["a", "b"])).toBe(
			"Learned 2 rules from your version",
		);
		expect(savedLabel(rewrite, [])).toBe(
			"No style change found in your version",
		);
		expect(savedLabel(rewrite, null)).toBe(
			"Turn on Your voice in Settings to learn from it",
		);
	});
});
