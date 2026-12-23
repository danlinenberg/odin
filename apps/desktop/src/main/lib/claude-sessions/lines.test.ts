import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	sessionName,
	transcriptLinks,
	transcriptLinksOfFile,
} from "./claude-sessions";
import { feedFile, type LineReader } from "./lines";

function lineCollector(): LineReader & { lines: string[] } {
	const lines: string[] = [];
	return { lines, line: (raw) => lines.push(raw) };
}

describe("feedFile", () => {
	it("feeds every line once across 8MB chunk edges, a last unfinished line too", async () => {
		const dir = mkdtempSync(join(tmpdir(), "feed-file-"));
		const path = join(dir, "t.jsonl");
		// Lines of ~1MB with multi-byte text, so chunk edges fall mid-line.
		const lines = Array.from(
			{ length: 20 },
			(_, i) => `{"i":${i},"t":"${"é".repeat(500_000)}"}`,
		);
		writeFileSync(path, `${lines.join("\n")}\n{"last":true}`);
		const reader = lineCollector();
		let chunks = 0;
		await feedFile(path, [reader], () => {
			chunks += 1;
		});
		expect(reader.lines.filter(Boolean)).toEqual([...lines, '{"last":true}']);
		expect(chunks).toBeGreaterThan(1);
	});
});

describe("transcriptLinksOfFile", () => {
	it("reads the same links and name as the whole-file reads", async () => {
		const dir = mkdtempSync(join(tmpdir(), "links-of-file-"));
		const path = join(dir, "t.jsonl");
		const jsonl = [
			{
				type: "user",
				message: { role: "user", content: "Write up the plan" },
				timestamp: "2026-01-01T00:00:00Z",
			},
			{
				type: "assistant",
				message: {
					role: "assistant",
					content: [
						{
							type: "text",
							text: "Plan:\nhttps://claude.ai/artifact/abc-123\nno link here",
						},
					],
				},
				timestamp: "2026-01-01T00:01:00Z",
			},
			{ type: "ai-title", aiTitle: "Plan the launch" },
		]
			.map((entry) => JSON.stringify(entry))
			.join("\n");
		writeFileSync(path, `${jsonl}\n`);
		const read = await transcriptLinksOfFile(path);
		expect(read.links).toEqual(transcriptLinks(jsonl));
		expect(read.links.length).toBeGreaterThan(0);
		expect(read.name).toBe(sessionName(jsonl));
		expect(read.name).toBe("Plan the launch");
	});
});
