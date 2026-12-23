import { describe, expect, it } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { emojify, rehypeEmoji } from "./emoji";

describe("emojify", () => {
	it("replaces known shortcodes, back to back", () => {
		expect(emojify("can you help? :point_up::pray:")).toBe("can you help? ☝️🙏");
	});

	it("leaves unknown shortcodes and clock times alone", () => {
		expect(emojify("ship :not_an_emoji: by 12:30:45")).toBe(
			"ship :not_an_emoji: by 12:30:45",
		);
	});
});

describe("rehypeEmoji", () => {
	const show = (text: string) =>
		renderToStaticMarkup(
			createElement(ReactMarkdown, { rehypePlugins: [rehypeEmoji] }, text),
		);

	it("draws shortcodes in prose, bold and back to back", () => {
		expect(show('"Cool, thanks @Alex :pray:"')).toContain("@Alex 🙏");
		expect(show("**done**:tada::pray:")).toBe(
			"<p><strong>done</strong>🎉🙏</p>",
		);
		expect(show("thanks:pray:")).toBe("<p>thanks🙏</p>");
	});

	it("marks an unknown name for the custom emoji, text kept", () => {
		expect(show("ship :party-parrot:")).toBe(
			'<p>ship <span data-slack-emoji="party-parrot">:party-parrot:</span></p>',
		);
	});

	it("leaves code, links, quoted drafts and colon-joined words as written", () => {
		for (const text of [
			"`:pray:`",
			"```\n:pray:\n```",
			"[a :key:](https://example.com)",
			"> thanks :pray:",
			"db:key:value at 12:30:45",
		])
			expect(show(text)).not.toMatch(/🙏|🔑|data-slack-emoji/u);
	});
});
