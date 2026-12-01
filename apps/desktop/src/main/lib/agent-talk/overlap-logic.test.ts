import { describe, expect, test } from "bun:test";
import {
	askNote,
	keyPost,
	parseKeyPost,
	parseMatches,
	revealNote,
} from "./overlap-logic";

const KEY = "A".repeat(43);

describe("overlap", () => {
	test("a key post reads back, also with Slack's <> around the relay", () => {
		const text = keyPost(KEY, "wss://relay.example.com");
		expect(parseKeyPost(text)).toEqual({
			key: KEY,
			relay: "wss://relay.example.com",
		});
		expect(
			parseKeyPost(
				text.replace("wss://relay.example.com", "<wss://relay.example.com>"),
			),
		).toEqual({
			key: KEY,
			relay: "wss://relay.example.com",
		});
		expect(
			parseKeyPost("My Odin session is working on https://example.com"),
		).toBeNull();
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

	test("the question names nobody; the reveal names the teammate", () => {
		expect(askNote("abc")).toContain("match=abc");
		expect(askNote("abc")).toContain("never answer it yourself");
		expect(revealNote("Alex", "fix login", true)).toContain("invite=Alex");
		expect(revealNote("Alex", "fix login", false)).not.toContain("invite=");
	});
});
