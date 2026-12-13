import { describe, expect, it } from "bun:test";
import { accountArtifacts, parseArtifactList } from "./my-artifacts";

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

describe("accountArtifacts", () => {
	it("reads the file a refresh wrote, and is empty when there is none", async () => {
		const { mkdtemp, writeFile } = await import("node:fs/promises");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const dir = await mkdtemp(join(tmpdir(), "artifacts-"));
		const file = join(dir, "list.json");
		expect((await accountArtifacts(file)).artifacts).toEqual([]);
		await writeFile(
			file,
			'[{"title":"Plan","url":"https://claude.ai/artifact/abc"}]',
		);
		const read = await accountArtifacts(file);
		expect(read.artifacts.map((a) => a.title)).toEqual(["Plan"]);
		expect(read.at).toBeGreaterThan(0);
	});
});
