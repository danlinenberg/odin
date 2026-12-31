import { expect, test } from "bun:test";
import {
	canCarryQuote,
	quoteOf,
	splitQuote,
	useReplyQuote,
	withQuote,
} from "./reply-quote";

test("a reply is quoted as one line of plain text", () => {
	expect(
		quoteOf("## Done\n\n- run **bun test** in `apps`\n```sh\nls\n```"),
	).toBe("Done run bun test in apps ls");
});

test("a long reply is quoted by its start", () => {
	const quote = quoteOf("word ".repeat(200));
	expect(quote.length).toBeLessThanOrEqual(200);
	expect(quote.endsWith("…")).toBe(true);
});

test("the message goes under the quote, and a slash command goes without one", () => {
	expect(withQuote("why?", "It worked")).toBe("> You wrote: It worked\n\nwhy?");
	expect(withQuote("", "It worked")).toBe("> You wrote: It worked");
	expect(canCarryQuote("why?")).toBe(true);
	expect(canCarryQuote("/compact")).toBe(false);
	expect(canCarryQuote("/review fix the tests")).toBe(false);
	expect(canCarryQuote("/Users/me/a.log what is this?")).toBe(true);
});

test("each session keeps its own quote", () => {
	const { quote, clear } = useReplyQuote.getState();
	quote("a", "first");
	quote("b", "second");
	clear("a");
	expect(useReplyQuote.getState().byPane).toEqual({ b: "second" });
});

test("a sent message shows its quote apart from the words", () => {
	expect(splitQuote(withQuote("why?\n\nand how", "It worked"))).toEqual({
		quote: "It worked",
		said: "why?\n\nand how",
	});
	expect(splitQuote(withQuote("", "It worked"))).toEqual({
		quote: "It worked",
		said: "",
	});
	expect(splitQuote("no quote here")).toEqual({
		quote: "",
		said: "no quote here",
	});
	expect(splitQuote("> two lines\n> of my own")).toEqual({
		quote: "",
		said: "> two lines\n> of my own",
	});
});

test("a file the reply names is quoted by its name, not attached by its path", () => {
	expect(quoteOf("Saved to `/Users/me/out/shot.png` and ~/a.md")).toBe(
		"Saved to shot.png and a.md",
	);
	expect(quoteOf("out=/tmp/x/shot.png")).toBe("out=shot.png");
	expect(quoteOf("Run /compact, then GET /api/users")).toBe(
		"Run /compact, then GET /api/users",
	);
	expect(quoteOf("See https://example.com/a/b and 1/2")).toBe(
		"See https://example.com/a/b and 1/2",
	);
});

test("a quote you typed yourself stays part of your message", () => {
	const typed = "> a long paragraph\n\nwhat about this?";
	expect(splitQuote(typed)).toEqual({ quote: "", said: typed });
});
