import { describe, expect, it } from "bun:test";
import { parseArtifactList } from "./my-artifacts";

describe("parseArtifactList", () => {
	it("keeps titled claude.ai artifacts from the model's JSON", () => {
		expect(
			parseArtifactList(
				'Here you go:\n[{"title":"Plan","url":"https://claude.ai/artifact/abc","updated":"2026-01-02T00:00:00Z"},{"title":"x","url":"https://example.com/a"},{"title":"","url":"https://claude.ai/artifact/def","updated":null},{"title":"dup","url":"https://claude.ai/artifact/abc"}]',
			),
		).toEqual([
			{
				title: "Plan",
				url: "https://claude.ai/artifact/abc",
				at: Date.parse("2026-01-02T00:00:00Z"),
			},
			{ title: "Artifact", url: "https://claude.ai/artifact/def", at: 0 },
		]);
	});

	it("is empty for prose or broken JSON", () => {
		expect(parseArtifactList("I have no such tool.")).toEqual([]);
		expect(parseArtifactList("[{oops]")).toEqual([]);
	});
});
