import { describe, expect, it } from "bun:test";
import { libraryLinksIn } from "./library";

const session = { sessionId: "s1", project: "-Users-me-dev-app", updatedAt: 1 };

describe("libraryLinksIn", () => {
	it("keeps artifacts Claude published, named by their line", () => {
		const links = libraryLinksIn(
			[
				{
					role: "user",
					text: "see https://claude.ai/artifact/pasted-by-me",
					at: "2026-01-01T00:00:00Z",
				},
				{
					role: "assistant",
					text: "Published the plan: https://claude.ai/artifact/abc-123",
					at: "2026-01-02T00:00:00Z",
				},
			],
			session,
		);
		expect(links).toEqual([
			{
				kind: "artifact",
				url: "https://claude.ai/artifact/abc-123",
				title: "Published the plan",
				sessionId: "s1",
				project: "-Users-me-dev-app",
				at: Date.parse("2026-01-02T00:00:00Z"),
			},
		]);
	});

	it("names a Notion page from its url and skips bare row links", () => {
		const id = "0123456789abcdef0123456789abcdef";
		const links = libraryLinksIn(
			[
				{
					role: "user",
					text: `See https://www.notion.so/acme/Spot-Instances-${id}.\nhttps://www.notion.so/p/${"f".repeat(32)}`,
					at: null,
				},
			],
			session,
		);
		expect(links.map((l) => [l.kind, l.title, l.at])).toEqual([
			["notion", "Spot Instances", 1],
		]);
	});

	it("names an artifact by its first mention or its markdown label", () => {
		const [first] = libraryLinksIn(
			[
				{
					role: "assistant",
					text: "Built it: [Pricing plan](https://claude.ai/artifact/p1)",
					at: "2026-01-01T00:00:00Z",
				},
				{
					role: "assistant",
					text: "1. Share https://claude.ai/artifact/p1 with Alex",
					at: "2026-01-03T00:00:00Z",
				},
			],
			session,
		);
		expect([first?.title, first?.at]).toEqual([
			"Pricing plan",
			Date.parse("2026-01-03T00:00:00Z"),
		]);
	});
});
