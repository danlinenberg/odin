import { describe, expect, it } from "bun:test";
import { readLaterLink } from "./read-later";

describe("readLaterLink", () => {
	it("lists a Slack message that shares an artifact as that artifact", () => {
		expect(
			readLaterLink(
				"@here created an insights hub (https://claude.ai/artifact/abc123?sk=x) :chart:",
				"https://acme.slack.com/archives/C0123/p1",
			),
		).toEqual({
			kind: "artifact",
			title: "@here created an insights hub :chart:",
			url: "https://claude.ai/artifact/abc123?sk=x",
		});
	});

	it("keeps a plain Slack message as Slack, opening the message", () => {
		const url = "https://acme.slack.com/archives/C0123/p1";
		expect(readLaterLink("Can you look at this?", url)).toEqual({
			kind: "slack",
			title: "Can you look at this?",
			url,
		});
	});
});
