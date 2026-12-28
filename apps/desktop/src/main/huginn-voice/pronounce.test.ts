import { describe, expect, test } from "bun:test";
import { pronouncer, sayable } from "./pronounce";

test("numbers, units, symbols and paths become words", () => {
	const cases: [string, string][] = [
		["400,000 orders", "four hundred thousand orders"],
		["2702", "two thousand seven hundred and two"],
		["1.5s", "one point five seconds"],
		["v1.1.13", "v one point one point thirteen"],
		["$1.25", "one point two five dollars"],
		["$20k", "twenty thousand dollars"],
		["96%", "ninety six percent"],
		["PR #12", "PR number twelve"],
		["the 21st and 30th", "the twenty first and thirtieth"],
		["5-10 minutes", "five to ten minutes"],
		["at 10:30", "at ten thirty"],
		[
			"12345678901234",
			"one two three four five six seven eight nine zero one two three four",
		],
		["src/index.ts", "src/index dot ts"],
		["OAuth in getUser", "O Auth in get User"],
		["PRs and IDs", "PRs and IDs"],
		["done \u2014 mostly (I think)", "done, mostly , I think,"],
	];
	for (const [text, words] of cases)
		expect(sayable(text).replace(/\s+/g, " ")).toBe(words);
});

describe("pronouncer", () => {
	const say = pronouncer(
		{
			A: "ˈA",
			I: "ˈI",
			P: "pˈiː",
			R: "ˈɑː",
			D: "dˈiː",
			the: "ðə",
			id: { DEFAULT: "ˈɪd" },
			web: "wˈɛb",
			row: "ɹˈQ",
			stream: "stɹˈiːm",
			Riley: "ɹˈIli",
			apple: "ˈapᵊl",
		},
		{ hook: "hˈʊk", retry: "ɹiːtɹˈI", merge: "mˈɜːʤ" },
	);

	test("listed words, their endings, and two words in one", () => {
		expect(say("Riley streams rows.")).toBe("ɹˈIli stɹˈiːmz ɹˈQz.");
		expect(say("retries merged webhook")).toBe("ɹiːtɹˈIz mˈɜːʤd wˈɛbhˌʊk");
	});

	test("capitals are spelled, with their plural", () => {
		expect(say("PRs")).toBe("pˈiː ˈɑːz");
		expect(say("PR's")).toBe("pˈiː ˈɑːz");
		expect(say("ID")).toBe("ˈI dˈiː");
	});

	test("the, before a vowel", () => {
		expect(say("the apple, the row")).toBe("ði ˈapᵊl, ðə ɹˈQ");
	});

	test("a name nobody lists is sounded out, not spelled", () => {
		expect(say("Brenka")).toBe("bɹˈɛnkə");
		expect(say("constructor")).toBe("kˈɒnstɹʌktɔː");
	});

	test("nothing to say in another alphabet", () => {
		expect(say("\u05e9\u05dc\u05d5\u05dd 5!")).not.toBe("");
		expect(say("\u05e9\u05dc\u05d5\u05dd!")).toBe("");
	});
});
