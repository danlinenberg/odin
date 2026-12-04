import { describe, expect, test } from "bun:test";
import { askNote, parseMatches, revealNote } from "./overlap-logic";

describe("overlap", () => {
	test("only pairs between ids that were sent count", () => {
		const theirs = [{ id: "t1", summary: "fix login" }];
		const mine = [{ id: "m1", summary: "login bug" }];
		const out = `sure {"matches":[{"a":"t1","b":"m1"},{"a":"t9","b":"m1"},{"a":"m1","b":"t1"}]}`;
		expect(parseMatches(out, theirs, mine)).toEqual([
			{ theirs: "t1", mine: "m1" },
		]);
		expect(parseMatches("no json", theirs, mine)).toEqual([]);
	});

	test("the question names nobody; the reveal names the teammate", () => {
		expect(askNote("abc")).toContain("match=abc");
		expect(askNote("abc")).toContain("Odin asks the user in its window");
		expect(revealNote("Alex", "fix login", true)).toContain("invite=Alex");
		expect(revealNote("Alex", "fix login", false)).not.toContain("invite=");
	});
});
