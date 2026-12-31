import { describe, expect, test } from "bun:test";
import { aboutPrompt, parseAbout, writeAbout } from "./task-about";

const TASK = { title: "Export notes", source: "Slack", text: "Alex: who?" };

describe("parseAbout", () => {
	test("reads the parts, and an empty one is null", () => {
		expect(
			parseAbout(
				'```json\n{"about": "Notes for the export. ", "ask": "", "status": 3}\n```',
			),
		).toEqual({ about: "Notes for the export.", ask: null, status: null });
	});

	test("prose or a cut-off answer is no answer", () => {
		expect(parseAbout("I could not tell.")).toBeNull();
		expect(parseAbout('{"about": "Notes')).toBeNull();
	});
});

test("the prompt carries the task last, as data", () => {
	expect(aboutPrompt(TASK).endsWith("Export notes\n\nAlex: who?")).toBe(true);
});

test("an unreadable answer is an error, not an empty brief", async () => {
	expect(writeAbout(TASK, async () => "no")).rejects.toThrow();
});
